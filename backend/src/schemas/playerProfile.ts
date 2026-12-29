import { z } from 'zod';
import { strongFootSchema } from './fieldValues.ts';

const nameSchema = z.string().trim().max(50);

const birthDateSchema = z.iso.date();

/**
 * Spielerprofil aus `profile.json` (4.2.1). Pflicht ist nur der Vorname; ein fehlender Nachname ist
 * leer, ein fehlendes Geburtsdatum `null`. Dass es nicht in der Zukunft liegt, prüft die Eingabe.
 */
export const playerProfileSchema = z.object({
  firstName: nameSchema.min(1),
  lastName: nameSchema,
  birthDate: birthDateSchema.nullable(),
  strongFoot: strongFootSchema.nullable(),
});
export type PlayerProfile = z.infer<typeof playerProfileSchema>;

/** Sortiert nach Name, dann Vorname; ein Spieler ohne Nachnamen steht unter seinem Vornamen. */
export function byName(a: Pick<PlayerProfile, 'firstName' | 'lastName'>, b: Pick<PlayerProfile, 'firstName' | 'lastName'>): number {
  return (a.lastName || a.firstName).localeCompare(b.lastName || b.firstName, 'de') || a.firstName.localeCompare(b.firstName, 'de');
}

/**
 * Profil, wie Trainer es eingeben. Sonst gelten dieselben Regeln wie für `profile.json`, damit sich
 * jedes gespeicherte Profil lesen lässt.
 */
export const enteredProfileSchema = z.strictObject({
  ...playerProfileSchema.shape,
  birthDate: birthDateSchema
    .refine((birthDate) => birthDate <= new Date().toISOString().slice(0, 10), 'Das Geburtsdatum liegt in der Zukunft')
    .nullable(),
});

/** Ob `profile.json` lesbar ist, fehlt (Spieler gelöscht) oder beschädigt ist (5.4.6). */
export const profileStatusSchema = z.enum(['ok', 'deleted', 'unreadable']);
export type ProfileStatus = z.infer<typeof profileStatusSchema>;
