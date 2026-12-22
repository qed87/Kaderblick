import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { problemDetailsSchema } from '../plugins/errorHandler.ts';
import type { Projection } from '../projections/projection.ts';
import { competitionSchema, venueSchema } from '../schemas/fieldValues.ts';
import { appointmentIdSchema, teamIdSchema } from '../schemas/ids.ts';
import type { MatchFieldChange, MatchService, MatchServiceError, MatchWritten } from '../services/matchService.ts';
import { replyNotModified, revisionTag, sendTeamError, setWritten } from './teamResponses.ts';

const teamParamsSchema = z.object({ teamId: z.coerce.number().pipe(teamIdSchema) });
const matchParamsSchema = teamParamsSchema.extend({ matchId: appointmentIdSchema });

const newMatchSchema = z.strictObject({
  date: z.string().date(),
  matchday: z.number().int().min(1).nullable().optional(),
  opponent: z.string().trim().min(1).max(100).nullable().optional(),
  venue: venueSchema.nullable().optional(),
  competition: competitionSchema.nullable().optional(),
});

const matchChangeSchema = z.discriminatedUnion('field', [
  z.strictObject({ field: z.literal('date'), value: z.string().date(), previous: z.string() }),
  z.strictObject({ field: z.literal('matchday'), value: z.number().int().min(1).nullable(), previous: z.number().int().nullable() }),
  z.strictObject({ field: z.literal('opponent'), value: z.string().trim().min(1).max(100).nullable(), previous: z.string().nullable() }),
  z.strictObject({ field: z.literal('venue'), value: venueSchema.nullable(), previous: venueSchema.nullable() }),
  z.strictObject({ field: z.literal('competition'), value: competitionSchema.nullable(), previous: competitionSchema.nullable() }),
  z.strictObject({
    field: z.literal('result'),
    value: z.object({ goalsFor: z.number().int().min(0), goalsAgainst: z.number().int().min(0) }).nullable(),
    previous: z.object({ goalsFor: z.number().int().min(0), goalsAgainst: z.number().int().min(0) }).nullable(),
  }),
]);

const matchSummarySchema = z.object({
  type: z.literal('match'),
  appointmentId: appointmentIdSchema,
  date: z.string(),
  matchday: z.number().int().nullable(),
  opponent: z.string().nullable(),
  venue: venueSchema.nullable(),
  competition: competitionSchema.nullable(),
  goalsFor: z.number().int().nullable(),
  goalsAgainst: z.number().int().nullable(),
  outcome: z.enum(['win', 'draw', 'loss']).nullable(),
  ratedCount: z.number().int(),
  hasNotes: z.boolean(),
});

const errors = {
  400: problemDetailsSchema,
  401: problemDetailsSchema,
  404: problemDetailsSchema,
  409: problemDetailsSchema,
  422: problemDetailsSchema,
  500: problemDetailsSchema,
};

export type MatchRoutesOptions = {
  matches: MatchService;
  projection: Pick<Projection, 'position'>;
};

const matchRoutes: FastifyPluginAsyncZod<MatchRoutesOptions> = async (fastify, opts) => {
  fastify.get(
    '/teams/:teamId/matches',
    {
      schema: {
        summary: 'Spieltage eines Teams, nach Datum sortiert',
        params: teamParamsSchema,
        response: { 200: z.array(matchSummarySchema), 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const result = await opts.matches.listMatches(request.params.teamId);
      if (result.isErr()) return sendTeamError(request, reply, result.error);
      if (replyNotModified(request, reply, revisionTag(result.value.revision))) return reply;
      return result.value.matches;
    },
  );

  fastify.post(
    '/teams/:teamId/matches',
    {
      schema: {
        summary: 'Spieltag anlegen',
        params: teamParamsSchema,
        body: newMatchSchema,
        response: {
          201: z.object({ matchId: appointmentIdSchema }),
          ...errors,
        },
      },
    },
    async (request, reply) => {
      const result = await opts.matches.scheduleMatch(request.params.teamId, request.body);
      if (result.isErr()) return sendTeamError(request, reply, result.error);

      const { matchId, written } = result.value;
      setWritten(reply, written);
      void reply.code(201).header('location', `${fastify.prefix}/teams/${request.params.teamId}/matches/${matchId}`);
      return { matchId };
    },
  );

  fastify.get(
    '/teams/:teamId/matches/:matchId',
    {
      schema: {
        summary: 'Spieltag lesen',
        params: matchParamsSchema,
        response: { 200: matchSummarySchema, 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const result = await opts.matches.readMatch(request.params.teamId, request.params.matchId);
      if (result.isErr()) return sendTeamError(request, reply, result.error);
      if (replyNotModified(request, reply, revisionTag(result.value.revision))) return reply;
      return result.value.match;
    },
  );

  fastify.patch(
    '/teams/:teamId/matches/:matchId',
    {
      schema: {
        summary: 'Ein Feld des Spieltags ändern',
        params: matchParamsSchema,
        body: matchChangeSchema,
        response: { 200: matchSummarySchema, ...errors },
      },
    },
    async (request, reply) => {
      const { teamId, matchId } = request.params;
      const written = await opts.matches.changeMatchField(teamId, matchId, request.body);
      if (written.isErr()) return sendTeamError(request, reply, written.error);

      const read = await opts.matches.readMatch(teamId, matchId);
      if (read.isErr()) return sendTeamError(request, reply, read.error);

      setWritten(reply, written.value);
      return read.value.match;
    },
  );

  fastify.delete(
    '/teams/:teamId/matches/:matchId',
    {
      schema: {
        summary: 'Spieltag löschen',
        params: matchParamsSchema,
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const deleted = await opts.matches.deleteMatch(request.params.teamId, request.params.matchId);
      if (deleted.isErr()) return sendTeamError(request, reply, deleted.error);
      return reply.code(204).send(null);
    },
  );
};

export default matchRoutes;
