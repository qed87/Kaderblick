import { z } from 'zod';
import { strongFootSchema } from './fieldValues.ts';

const nameSchema = z.string().trim().min(1).max(50);

export const birthDateSchema = z.iso.date();

/**
 * Spielerprofil aus `profile.json` (4.2.1). Ohne Geburtsdatum sind nur importierte Spieler (8.3.2);
 * dass es bei neuen Spielern angegeben ist und nicht in der Zukunft liegt, prüft die Eingabe.
 */
export const playerProfileSchema = z.object({
  firstName: nameSchema,
  lastName: nameSchema,
  birthDate: birthDateSchema.nullable(),
  strongFoot: strongFootSchema.nullable(),
});
export type PlayerProfile = z.infer<typeof playerProfileSchema>;

/** Ob `profile.json` lesbar ist, fehlt (Spieler gelöscht) oder beschädigt ist (5.4.6). */
export const profileStatusSchema = z.enum(['ok', 'deleted', 'unreadable']);
export type ProfileStatus = z.infer<typeof profileStatusSchema>;
