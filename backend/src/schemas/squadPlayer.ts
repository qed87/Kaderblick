import { z } from 'zod';
import { positionSchema, strongFootSchema } from './fieldValues.ts';
import { playerIdSchema } from './ids.ts';
import { profileStatusSchema } from './playerProfile.ts';

/** Kaderspieler mit Profildaten, wie ihn Kader, Bewertungsansicht und Auswertung ausliefern (5.5.5). */
export const squadPlayerSchema = z.object({
  playerId: playerIdSchema,
  shirtNumber: z.number().int().nullable(),
  position: positionSchema.nullable(),
  active: z.boolean(),
  profileStatus: profileStatusSchema,
  firstName: z.string(),
  lastName: z.string(),
  birthDate: z.string().nullable(),
  strongFoot: strongFootSchema.nullable(),
  hasPhoto: z.boolean(),
});
