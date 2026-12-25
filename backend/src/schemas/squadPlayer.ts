import { z } from 'zod';
import { positionSchema, strongFootSchema } from './fieldValues.ts';
import { playerIdSchema } from './ids.ts';
import { profileStatusSchema } from './playerProfile.ts';

/** Spieler mit Profildaten, unabhängig von einem Team. */
export const playerSchema = z.object({
  playerId: playerIdSchema,
  profileStatus: profileStatusSchema,
  firstName: z.string(),
  lastName: z.string(),
  birthDate: z.string().nullable(),
  strongFoot: strongFootSchema.nullable(),
  hasPhoto: z.boolean(),
});

/** Kaderspieler mit Profildaten, wie ihn Kader, Bewertungsansicht und Auswertung ausliefern (5.5.5). */
export const squadPlayerSchema = playerSchema.extend({
  shirtNumber: z.number().int().nullable(),
  position: positionSchema.nullable(),
  active: z.boolean(),
});
