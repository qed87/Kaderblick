import type { AppointmentDetail, MatchDetail, SquadEntry, TrainingDetail } from '../projections/teamReadModel.ts';
import type { Attendance, Competition, FocusArea, Participation, Venue } from '../schemas/fieldValues.ts';
import { isMatchDetail } from './appointmentDetail.ts';
import type { Performance } from './rating.ts';

const HEADERS = [
  'Art', 'Datum', 'Spieltag-Nr.', 'Gegner', 'Ort', 'Wettbewerb', 'Tore Team', 'Tore Gegner',
  'Dauer', 'Thema', 'Schwerpunkte', 'Rückennummer', 'Position', 'Vorname', 'Name', 'Teilnahme',
  'Leistungsnote', 'Fairness', 'Einsatz & Laufbereitschaft', 'Technik', 'Spielverständnis',
  'Zweikampf', 'Teamgeist', 'Tore', 'Vorlagen', 'Paraden', 'Gelb', 'Gelb-Rot', 'Rot', 'Kommentar',
];

// Die Datei liest ein Mensch in Excel; anders als in der API stehen die Feldwerte deshalb auf Deutsch.
const VENUES: Record<Venue, string> = { home: 'Heim', away: 'Auswärts', neutral: 'Neutral' };
const COMPETITIONS: Record<Competition, string> = { league: 'Liga', cup: 'Pokal', friendly: 'Test', tournament: 'Turnier' };
const PARTICIPATIONS: Record<Participation, string> = { starting: 'Startelf', substitute: 'Eingewechselt', absent: 'Nicht dabei' };
const ATTENDANCES: Record<Attendance, string> = {
  present: 'Anwesend',
  late: 'Verspätet',
  excused: 'Entschuldigt',
  unexcused: 'Unentschuldigt',
};
const FOCUS_AREAS: Record<FocusArea, string> = {
  technique: 'Technik',
  tactics: 'Taktik',
  fitness: 'Kondition',
  shooting: 'Torschuss',
  smallSidedGames: 'Spielform',
  athletics: 'Athletik',
  setPieces: 'Standards',
  goalkeeping: 'Torwart',
};

type Cell = string | number | null | undefined;

/** Kaderspieler mit Namen, aktueller Stand im Kader (4.5.3). */
export type ExportedPlayer = SquadEntry & { firstName: string; lastName: string };

export type ExportFilter = { types: readonly ('match' | 'training')[]; from?: string | undefined; to?: string | undefined };

/** Zahlen mit Dezimalkomma, Texte mit Formelschutz und Maskierung (4.5.3, Format). */
function formatCell(value: Cell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value).replace('.', ',');
  const text = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return /[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function formatRow(cells: readonly Cell[]): string {
  return cells.map(formatCell).join(';');
}

function formatDate(iso: string): string {
  return iso.split('-').reverse().join('.');
}

/** Schlüssel eines Kommentars: Eine Bewertung ist durch Termin und Spieler bestimmt (5.1). */
export function commentKey(appointmentId: string, playerId: string): string {
  return `${appointmentId}/${playerId}`;
}

/** Rückennummer aufsteigend, Spieler ohne Nummer am Ende, dann Name und Vorname. */
function byShirtNumberThenName(a: ExportedPlayer, b: ExportedPlayer): number {
  return (
    (a.shirtNumber ?? Infinity) - (b.shirtNumber ?? Infinity) ||
    a.lastName.localeCompare(b.lastName, 'de') ||
    a.firstName.localeCompare(b.firstName, 'de')
  );
}

function performanceCells({ grade, fairness, attributes }: Performance): Cell[] {
  const { effort, technique, gameIntelligence, duels, teamSpirit } = attributes;
  return [grade, fairness, effort, technique, gameIntelligence, duels, teamSpirit];
}

function playerCells(player: ExportedPlayer): Cell[] {
  return [player.shirtNumber, player.position, player.firstName, player.lastName];
}

const NO_PERFORMANCE_CELLS: Cell[] = Array<Cell>(7).fill(null);
const NO_MATCH_CELLS: Cell[] = Array<Cell>(6).fill(null);

/** `undefined`, wenn für den Spieler kein Einsatz erfasst ist. */
function matchRow({ appointment, ratings }: MatchDetail, player: ExportedPlayer, comment: Cell): Cell[] | undefined {
  const rating = ratings.find((candidate) => candidate.playerId === player.playerId);
  if (!rating?.participation) return undefined;
  const { date, matchday, opponent, venue, competition, goalsFor, goalsAgainst } = appointment;
  const { goals, assists, saves, cards } = rating;
  const shown = (card: (typeof cards)[number]) => cards.filter((candidate) => candidate === card).length;
  return [
    'Spieltag', formatDate(date), matchday, opponent,
    venue && VENUES[venue], competition && COMPETITIONS[competition], goalsFor, goalsAgainst,
    null, null, null,
    ...playerCells(player), PARTICIPATIONS[rating.participation],
    // Zählt die Leistung nicht, bleiben alle Leistungswerte leer.
    ...(rating.counts ? performanceCells(rating) : NO_PERFORMANCE_CELLS),
    ...(rating.counts ? [goals, assists, saves, shown('yellow'), shown('yellowRed'), shown('red')] : NO_MATCH_CELLS),
    comment,
  ];
}

/** `undefined`, wenn für den Spieler keine Anwesenheit erfasst ist. */
function trainingRow({ appointment, ratings }: TrainingDetail, player: ExportedPlayer, comment: Cell): Cell[] | undefined {
  const rating = ratings.find((candidate) => candidate.playerId === player.playerId);
  if (!rating?.attendance) return undefined;
  const { date, duration, topic, focus } = appointment;
  return [
    'Training', formatDate(date), ...NO_MATCH_CELLS,
    duration, topic, focus.map((area) => FOCUS_AREAS[area]).join(', '),
    ...playerCells(player), ATTENDANCES[rating.attendance],
    ...(rating.counts ? performanceCells(rating) : NO_PERFORMANCE_CELLS),
    ...NO_MATCH_CELLS,
    comment,
  ];
}

/**
 * CSV-Export der Bewertungen (4.5.3): eine Zeile je Termin und Spieler mit erfasstem Einsatz bzw.
 * erfasster Anwesenheit, sortiert nach Datum, Art, Rückennummer und Name. Kommentare stehen unter
 * ihrem `commentKey`.
 */
export function buildRatingsCsv(
  details: readonly AppointmentDetail[],
  players: readonly ExportedPlayer[],
  comments: ReadonlyMap<string, string>,
  { types, from, to }: ExportFilter,
): string {
  const relevant = details
    .filter(({ appointment: { type, date } }) => types.includes(type) && (!from || date >= from) && (!to || date <= to))
    // `match` steht auch alphabetisch vor `training`.
    .sort((a, b) => a.appointment.date.localeCompare(b.appointment.date) || a.appointment.type.localeCompare(b.appointment.type));
  const sorted = [...players].sort(byShirtNumberThenName);

  const rows = relevant.flatMap((detail) =>
    sorted.flatMap((player) => {
      const comment = comments.get(commentKey(detail.appointment.appointmentId, player.playerId));
      const row = isMatchDetail(detail) ? matchRow(detail, player, comment) : trainingRow(detail, player, comment);
      return row ? [formatRow(row)] : [];
    }),
  );
  return `\uFEFF${[formatRow(HEADERS), ...rows].join('\r\n')}\r\n`;
}

/** Dateiname des Exports; in Dateinamen nicht erlaubte Zeichen werden durch `_` ersetzt. */
export function csvFilename(teamName: string, season: string): string {
  // eslint-disable-next-line no-control-regex -- Steuerzeichen sind in Dateinamen nicht erlaubt.
  return `Bewertungen_${teamName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')}_${season}.csv`;
}
