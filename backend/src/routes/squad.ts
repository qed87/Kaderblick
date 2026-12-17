import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { problemDetailsSchema } from '../plugins/errorHandler.ts';
import type { Projection } from '../projections/projection.ts';
import { positionSchema } from '../schemas/fieldValues.ts';
import { playerIdSchema, teamIdSchema } from '../schemas/ids.ts';
import type { SquadService, SquadServiceError, SquadWritten } from '../services/squadService.ts';
import { replyNotModified, revisionTag, sendTeamError, setWritten } from './teamResponses.ts';

const teamParamsSchema = z.object({ teamId: z.coerce.number().pipe(teamIdSchema) });

const addPlayerBodySchema = z.strictObject({
  playerId: playerIdSchema,
  shirtNumber: z.number().int().min(1).max(99).nullable().optional(),
  position: positionSchema.nullable().optional(),
});

const squadPlayerSchema = z.object({
  playerId: playerIdSchema,
  shirtNumber: z.number().int().nullable(),
  position: positionSchema.nullable(),
  active: z.boolean(),
  firstName: z.string(),
  lastName: z.string(),
  birthDate: z.string().nullable(),
  strongFoot: z.enum(['left', 'right', 'both']).nullable(),
  hasPhoto: z.boolean(),
});

export type SquadRoutesOptions = {
  squad: SquadService;
  projection: Pick<Projection, 'position'>;
};

const errors = {
  400: problemDetailsSchema,
  401: problemDetailsSchema,
  404: problemDetailsSchema,
  409: problemDetailsSchema,
  422: problemDetailsSchema,
  500: problemDetailsSchema,
};

/** Kader lesen und bestehende Spieler hinzufügen (6.2.3). */
const squadRoutes: FastifyPluginAsyncZod<SquadRoutesOptions> = async (fastify, opts) => {
  fastify.get(
    '/teams/:teamId/squad',
    {
      schema: {
        summary: 'Kader mit Profildaten',
        params: teamParamsSchema,
        response: { 200: z.array(squadPlayerSchema), 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const read = await opts.squad.readSquad(request.params.teamId);
      if (read.isErr()) return sendTeamError(request, reply, read.error);
      if (replyNotModified(request, reply, revisionTag(read.value.revision))) return reply;
      return read.value.squad;
    },
  );

  fastify.post(
    '/teams/:teamId/squad',
    {
      schema: {
        summary: 'Bestehenden Spieler dem Kader hinzufügen',
        params: teamParamsSchema,
        body: addPlayerBodySchema,
        response: { 201: z.object({ playerId: playerIdSchema }), ...errors },
      },
    },
    async (request, reply) => {
      const { teamId } = request.params;
      const { playerId, shirtNumber, position } = request.body;

      const added = await opts.squad.addExistingPlayer(teamId, playerId, shirtNumber, position);
      if (added.isErr()) return sendTeamError(request, reply, added.error);

      setWritten(reply, added.value);
      void reply.code(201);
      return { playerId };
    },
  );
};

export default squadRoutes;
