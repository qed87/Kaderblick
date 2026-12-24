import { z } from 'zod';
import { strongFootSchema } from './fieldValues.ts';

const nameSchema = z.string().trim().min(1).max(50);

/**
 * Spielerprofil aus `profile.json` (4.2.1). Dass das Geburtsdatum nicht in der Zukunft liegt,
 * prüft die Eingabe gegen die Uhr, nicht die gespeicherte Datei.
 */
export const playerProfileSchema = z.object({
  firstName: nameSchema,
  lastName: nameSchema,
  birthDate: z.iso.date(),
  strongFoot: strongFootSchema.nullable(),
});
export type PlayerProfile = z.infer<typeof playerProfileSchema>;

/** Ob `profile.json` lesbar ist, fehlt (Spieler gelöscht) oder beschädigt ist (5.4.6). */
export const profileStatusSchema = z.enum(['ok', 'deleted', 'unreadable']);
export type ProfileStatus = z.infer<typeof profileStatusSchema>;
