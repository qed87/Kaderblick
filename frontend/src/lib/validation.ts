import { today } from './format.ts';

// Prüfungen am Feld, bevor etwas geschickt wird. Maßgeblich bleibt das Backend (4.5.1).
// Jede Prüfung liefert die Meldung zum Fehler oder `null`.

export type Check<T> = (value: T) => string | null;

export const text =
  (label: string, max: number, required = false): Check<string> =>
  (value) => {
    const length = value.trim().length;
    if (required && length === 0) return `${label} darf nicht leer sein.`;
    return length > max ? `Höchstens ${max} Zeichen.` : null;
  };

export const firstNameCheck = text('Vorname', 50, true);
export const lastNameCheck = text('Name', 50);
export const teamNameCheck = text('Name', 100, true);

export const seasonCheck: Check<string> = (value) => {
  const match = /^(\d{4})[_/](\d{2})$/.exec(value.trim());
  if (!match) return 'Format JJJJ_JJ, z. B. 2026_27.';
  return Number(match[2]) === (Number(match[1]) + 1) % 100 ? null : 'Der zweite Teil muss das Folgejahr sein, z. B. 2026_27.';
};
/** Nimmt auch die angezeigte Schreibweise `2026/27` an. */
export const toSeason = (value: string): string => value.trim().replace('/', '_');

/** Leer ist erlaubt. */
export const birthDateCheck: Check<string> = (value) => (value > today() ? 'Das Geburtsdatum liegt in der Zukunft.' : null);
export const INCOMPLETE_DATE = 'Bitte ein vollständiges Datum angeben.';
export const dateCheck: Check<string> = (value) => (value === '' ? 'Bitte ein gültiges Datum angeben.' : null);

/** Ganze Zahl in einem Textfeld; leer ist erlaubt, wenn das Feld nicht Pflicht ist. */
export const integer =
  (min: number, max: number, required = false): Check<string> =>
  (value) => {
    if (value.trim() === '') return required ? 'Bitte eine Zahl angeben.' : null;
    const number = Number(value);
    if (Number.isInteger(number) && number >= min && number <= max) return null;
    return max === Number.MAX_SAFE_INTEGER ? `Ganze Zahl ab ${min}.` : `Ganze Zahl von ${min} bis ${max}.`;
  };

export const shirtNumberCheck = integer(1, 99);
export const matchdayCheck = integer(1, Number.MAX_SAFE_INTEGER);
export const goalsCheck = integer(0, Number.MAX_SAFE_INTEGER);
export const durationCheck = integer(1, 600, true);

export const toNumber = (value: string): number | null => (value.trim() === '' ? null : Number(value));
export const toText = (value: string): string | null => (value.trim() === '' ? null : value.trim());
