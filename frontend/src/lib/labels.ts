import type {
  Attendance,
  Attribute,
  Card,
  Competition,
  FocusArea,
  Participation,
  Position,
  StrongFoot,
  Theme,
  Venue,
} from '../api/types.ts';

// Deutsche Anzeige der Feldwerte (6.2.6). Die Reihenfolge ist zugleich die Reihenfolge in der Auswahl.

export const POSITIONS: Record<Position, string> = {
  TW: 'Torwart',
  AB: 'Abwehr',
  MF: 'Mittelfeld',
  ST: 'Sturm',
  AR: 'Allrounder',
};
export const STRONG_FEET: Record<StrongFoot, string> = { right: 'Rechts', left: 'Links', both: 'Beide' };
export const VENUES: Record<Venue, string> = { home: 'Heim', away: 'Auswärts', neutral: 'Neutral' };
export const COMPETITIONS: Record<Competition, string> = {
  league: 'Liga',
  cup: 'Pokal',
  friendly: 'Test',
  tournament: 'Turnier',
};
export const PARTICIPATIONS: Record<Participation, string> = {
  starting: 'Startelf',
  substitute: 'Eingewechselt',
  absent: 'Nicht dabei',
};
export const ATTENDANCES: Record<Attendance, string> = {
  present: 'Anwesend',
  late: 'Verspätet',
  excused: 'Entschuldigt',
  unexcused: 'Unentschuldigt',
};
export const FOCUS_AREAS: Record<FocusArea, string> = {
  technique: 'Technik',
  tactics: 'Taktik',
  fitness: 'Kondition',
  shooting: 'Torschuss',
  smallSidedGames: 'Spielform',
  athletics: 'Athletik',
  setPieces: 'Standards',
  goalkeeping: 'Torwart',
};
export const ATTRIBUTES: Record<Attribute, string> = {
  effort: 'Einsatz & Laufbereitschaft',
  technique: 'Technik',
  gameIntelligence: 'Spielverständnis',
  duels: 'Zweikampf',
  teamSpirit: 'Teamgeist',
};
/** Kurzform für Tabellenköpfe und das Netzdiagramm. */
export const ATTRIBUTES_SHORT: Record<Attribute, string> = {
  effort: 'Einsatz',
  technique: 'Technik',
  gameIntelligence: 'Spielverst.',
  duels: 'Zweikampf',
  teamSpirit: 'Teamgeist',
};
export const CARDS: Record<Card, string> = { yellow: 'Gelb', yellowRed: 'Gelb-Rot', red: 'Rot' };
export const THEMES: Record<Theme, string> = { light: 'Hell', dark: 'Dunkel', system: 'Wie System' };

/** Schlüssel einer Beschriftungstabelle mit ihrem genauen Typ. */
export function keysOf<K extends string>(labels: Record<K, unknown>): K[] {
  return Object.keys(labels) as K[];
}
