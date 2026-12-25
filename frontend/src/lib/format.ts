import type { Average } from '../api/types.ts';

const oneDecimal = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const upToOneDecimal = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
const weekdayFormat = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
const shortDateFormat = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });

/** Termine haben nur ein Datum: als lokaler Tag gelesen, sonst verschiebt die Zeitzone es. */
function localDay(date: string): Date {
  return new Date(`${date}T00:00:00`);
}

export const formatDate = (date: string): string => dateFormat.format(localDay(date));
export const formatDay = (date: string): string => weekdayFormat.format(localDay(date));
export const formatShortDate = (date: string): string => shortDateFormat.format(localDay(date));

/** Heutiges Datum am Ort des Trainers als `JJJJ-MM-TT`. */
export function today(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Note in der Eingabe, z. B. `2,5` oder `3`. */
export const formatGrade = (grade: number | null): string => (grade === null ? '–' : upToOneDecimal.format(grade));

/** Durchschnitt oder andere Kennzahl mit einer Nachkommastelle; `–` ohne Grundlage (4.4.1). */
export const formatDecimal = (value: number | null): string => (value === null ? '–' : oneDecimal.format(value));

/** Durchschnitt mit der Anzahl der Werte, z. B. `2,3 (7)`. */
export const formatAverage = ({ value, count }: Average): string =>
  value === null ? '–' : `${oneDecimal.format(value)} (${count})`;

export const formatPercent = (value: number | null): string => (value === null ? '–' : `${value} %`);

/** `2026_27` → `2026/27` */
export const formatSeason = (season: string): string => season.replace('_', '/');

/** Aktuelle Saison im Format `JJJJ_JJ`; sie wechselt am 1. Juli (4.5.1). */
export function currentSeason(now = new Date()): string {
  const start = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
  return `${start}_${String((start + 1) % 100).padStart(2, '0')}`;
}

export function fullName({ firstName, lastName }: { firstName: string; lastName: string }): string {
  return `${firstName} ${lastName}`.trim();
}

/** Teil eines Dateinamens; Zeichen, die dort nicht erlaubt sind, werden zu `_` (4.5.4). */
export function toFilename(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\\/:*?"<>|\u0000-\u001f\s]/g, '_');
}
