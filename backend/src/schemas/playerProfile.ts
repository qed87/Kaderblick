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
