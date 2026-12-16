import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { INTERNAL_ERROR, problemDetailsSchema, sendProblem } from '../plugins/errorHandler.ts';
import { trainerSettingsSchema } from '../repositories/trainerSettings.ts';
import type { SettingsError, SettingsService } from '../services/settingsService.ts';
import { teamProblem } from './teamResponses.ts';

/** Ein Feld je Anfrage, ohne `previous`: Einstellungen kennen keinen Bearbeitungskonflikt (6.1.3). */
const settingsChangeSchema = z.discriminatedUnion('field', [
  z.strictObject({ field: z.literal('activeTeamId'), value: trainerSettingsSchema.shape.activeTeamId.unwrap() }),
  z.strictObject({ field: z.literal('trainingDuration'), value: trainerSettingsSchema.shape.trainingDuration }),
  z.strictObject({ field: z.literal('theme'), value: trainerSettingsSchema.shape.theme }),
]);

function sendSettingsError(request: FastifyRequest, reply: FastifyReply, error: SettingsError): FastifyReply {
  const problem = teamProblem(error);
  if (problem) return sendProblem(reply, problem);
  request.log.error({ error }, 'Fehler beim Zugriff auf die Einstellungen');
  return sendProblem(reply, { ...INTERNAL_ERROR, status: 500, detail: 'Die Anfrage konnte nicht verarbeitet werden.' });
}

export type SettingsRoutesOptions = { settings: SettingsService };

const settingsRoutes: FastifyPluginAsyncZod<SettingsRoutesOptions> = async (fastify, opts) => {
  fastify.get(
    '/me/settings',
    {
      schema: {
        summary: 'Einstellungen des Trainers; bestimmt dabei das aktive Team',
        response: { 200: trainerSettingsSchema, 401: problemDetailsSchema, 500: problemDetailsSchema },
      },
    },
    async (request, reply) => {
      const settings = await opts.settings.read(request.trainer.trainerId);
      if (settings.isErr()) return sendSettingsError(request, reply, settings.error);
      return settings.value;
    },
  );

  fastify.patch(
    '/me/settings',
    {
      schema: {
        summary: 'Ein Feld der Einstellungen ändern',
        body: settingsChangeSchema,
        response: {
          200: trainerSettingsSchema,
          400: problemDetailsSchema,
          401: problemDetailsSchema,
          404: problemDetailsSchema,
          500: problemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      const settings = await opts.settings.change(request.trainer.trainerId, request.body);
      if (settings.isErr()) return sendSettingsError(request, reply, settings.error);
      return settings.value;
    },
  );
};

export default settingsRoutes;
