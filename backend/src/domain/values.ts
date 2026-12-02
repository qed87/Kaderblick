import { isDeepStrictEqual } from 'node:util';
import { err, ok, type Result } from 'neverthrow';
import type { DomainError } from './errors.ts';

/** Wert eines Feldes, wie ihn die API bei einer Einzelfeld-Änderung nennt (6.1.3). */
export type FieldValue =
  | string
  | number
  | boolean
  | null
  | readonly string[]
  | { readonly goalsFor: number; readonly goalsAgainst: number };

/** Regel 8: ganze Zahl im erlaubten Bereich, sonst `InvalidValue` für das Feld. */
export function wholeNumber(field: string, value: number, min: number, max = Infinity): Result<number, DomainError> {
  return Number.isInteger(value) && value >= min && value <= max ? ok(value) : err({ type: 'InvalidValue', field });
}

/** Eine Einzelfeld-Änderung: das Feld, sein aktueller Wert, der neue und der zuletzt gesehene Wert. */
export type FieldEdit<T extends FieldValue> = {
  /** Name des Feldes wie in der API, z. B. `grade` oder `attributes.duels`. */
  field: string;
  current: T;
  value: T;
  /** Der Wert, den der Trainer zuletzt gesehen hat; `undefined` heißt: nicht vergleichen. */
  previous: T | undefined;
};

/**
 * Bearbeitungskonflikt (Entscheidung „Bearbeitungskonflikt“, 6.1.3): Hat ein anderer Trainer das
 * Feld geändert, seit der Trainer es zuletzt gesehen hat, wird die Änderung mit dem aktuellen Wert
 * abgelehnt. Steht dort schon der neue Wert, geht nichts verloren: Dann ist nichts zu tun. Sonst
 * folgt `change` mit den übrigen Regeln. Ohne `previous` (Anlegen, „Alle …“, Import) wird nicht
 * verglichen.
 */
export function unlessEditConflict<T extends FieldValue>(
  edit: FieldEdit<T>,
  change: () => Result<void, DomainError>,
  same: (a: T, b: T) => boolean = isDeepStrictEqual,
): Result<void, DomainError> {
  const { field, current, value, previous } = edit;
  if (previous === undefined || same(previous, current)) return change();
  if (same(value, current)) return ok(undefined);
  return err({ type: 'EditConflict', field, currentValue: current });
}
