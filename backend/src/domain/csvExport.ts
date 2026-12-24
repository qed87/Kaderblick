import type { AppointmentSummary, MatchRatingView, TrainingRatingView } from '../projections/teamReadModel.ts';
import type { SquadEntry } from '../projections/teamReadModel.ts';

const HEADERS = [
  'Art', 'Datum', 'Spieltag-Nr.', 'Gegner', 'Ort', 'Wettbewerb', 'Tore Team', 'Tore Gegner',
  'Dauer', 'Thema', 'Schwerpunkte', 'Rückennummer', 'Position', 'Vorname', 'Name', 'Teilnahme',
  'Leistungsnote', 'Fairness', 'Einsatz & Laufbereitschaft', 'Technik', 'Spielverständnis',
  'Zweikampf', 'Teamgeist', 'Tore', 'Vorlagen', 'Paraden', 'Gelb', 'Gelb-Rot', 'Rot', 'Kommentar',
];

function escapeCsv(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  const protectedText = /^[=+\-@]/.test(text) ? "'" + text : text;
  if (/[;"\r\n]/.test(protectedText)) {
    return '"' + protectedText.replace(/"/g, '""') + '"';
  }
  return protectedText;
}

function formatDate(iso: string): string {
  const [year, month, day] = iso.split('-');
  return `${day}.${month}.${year}`;
}

/** Schlüssel eines Kommentars: Eine Bewertung ist durch Termin und Spieler bestimmt (5.1). */
export function commentKey(appointmentId: string, playerId: string): string {
  return `${appointmentId}/${playerId}`;
}

/**
 * Erzeugt den CSV-Export nach 4.5.3 (Schritt 14).
 * Eine Zeile je Termin und Spieler mit erfasstem Einsatz/Anwesenheit.
 */
export function buildRatingsCsv(
  appointments: AppointmentSummary[],
  details: Map<string, { ratings: (MatchRatingView | TrainingRatingView)[] }>,
  squad: SquadEntry[],
  profiles: Map<string, { firstName: string; lastName: string }>,
  /** Kommentare unter ihrem `commentKey`. */
  comments: Map<string, string>,
  types: ('match' | 'training')[] = ['match', 'training'],
  from?: string,
  to?: string,
): string {
  const lines: string[] = [HEADERS.map(escapeCsv).join(';')];

  const relevant = appointments
    .filter((a) => types.includes(a.type))
    .filter((a) => (!from || a.date >= from) && (!to || a.date <= to))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.type === 'match' ? -1 : 1));

  for (const appointment of relevant) {
    const detail = details.get(appointment.appointmentId);
    if (!detail) continue;

    for (const rating of detail.ratings) {
      if (!rating.counts && !('participation' in rating && rating.participation) && !('attendance' in rating && rating.attendance)) continue;

      const player = squad.find((p) => p.playerId === rating.playerId);
      const profile = profiles.get(rating.playerId) ?? { firstName: '', lastName: 'Gelöschter Spieler' };

      const row = [
        appointment.type === 'match' ? 'Spieltag' : 'Training',
        formatDate(appointment.date),
        appointment.type === 'match' ? appointment.matchday : '',
        appointment.type === 'match' ? appointment.opponent : '',
        appointment.type === 'match' ? appointment.venue : '',
        appointment.type === 'match' ? appointment.competition : '',
        appointment.type === 'match' ? appointment.goalsFor : '',
        appointment.type === 'match' ? appointment.goalsAgainst : '',
        appointment.type === 'training' ? appointment.duration : '',
        appointment.type === 'training' ? appointment.topic : '',
        appointment.type === 'training' ? appointment.focus.join(', ') : '',
        player?.shirtNumber ?? '',
        player?.position ?? '',
        profile.firstName,
        profile.lastName,
        'participation' in rating ? rating.participation : 'attendance' in rating ? rating.attendance : '',
        rating.counts ? rating.grade : '',
        rating.counts ? rating.fairness : '',
        rating.counts ? rating.attributes?.effort ?? '' : '',
        rating.counts ? rating.attributes?.technique ?? '' : '',
        rating.counts ? rating.attributes?.gameIntelligence ?? '' : '',
        rating.counts ? rating.attributes?.duels ?? '' : '',
        rating.counts ? rating.attributes?.teamSpirit ?? '' : '',
        'goals' in rating ? rating.goals : '',
        'assists' in rating ? rating.assists : '',
        'saves' in rating ? rating.saves : '',
        'cards' in rating ? (rating.cards?.filter(c => c === 'yellow').length || '') : '',
        'cards' in rating ? (rating.cards?.filter(c => c === 'yellowRed').length || '') : '',
        'cards' in rating ? (rating.cards?.filter(c => c === 'red').length || '') : '',
        rating.hasComment ? (comments.get(commentKey(appointment.appointmentId, rating.playerId)) ?? '') : '',
      ];

      lines.push(row.map(escapeCsv).join(';'));
    }
  }

  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
