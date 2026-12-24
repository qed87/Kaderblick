import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { problemDetailsSchema } from '../plugins/errorHandler.ts';
import type { Projection } from '../projections/projection.ts';
import { competitionSchema, venueSchema } from '../schemas/fieldValues.ts';
import { appointmentIdSchema, teamIdSchema } from '../schemas/ids.ts';
import type { MatchFieldChange, MatchRatingFieldChange, MatchService, MatchServiceError, MatchWritten } from '../services/matchService.ts';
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

const ratingChangeSchema = z.discriminatedUnion('field', [
  z.strictObject({ field: z.literal('participation'), value: z.enum(['starting', 'substitute', 'absent']), previous: z.enum(['starting', 'substitute', 'absent']).nullable() }),
  z.strictObject({ field: z.literal('grade'), value: z.number().min(1).max(6).nullable(), previous: z.number().nullable() }),
  z.strictObject({ field: z.literal('fairness'), value: z.number().min(1).max(6).nullable(), previous: z.number().nullable() }),
  z.strictObject({ field: z.literal('goals'), value: z.number().int().min(0), previous: z.number().int().min(0) }),
  z.strictObject({ field: z.literal('assists'), value: z.number().int().min(0), previous: z.number().int().min(0) }),
  z.strictObject({ field: z.literal('saves'), value: z.number().int().min(0), previous: z.number().int().min(0) }),
  z.strictObject({ field: z.literal('card'), value: z.enum(['yellow', 'yellowRed', 'red']).nullable(), previous: z.enum(['yellow', 'yellowRed', 'red']).nullable() }),
  z.strictObject({
    field: z.literal('attribute'),
    attribute: z.enum(['effort', 'technique', 'gameIntelligence', 'duels', 'teamSpirit']),
    value: z.number().int().min(0).max(5).nullable(),
    previous: z.number().int().min(0).max(5).nullable(),
  }),
]);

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

const matchRatingSchema = z.object({
  playerId: z.string().uuid(),
  participation: z.enum(['starting', 'substitute', 'absent']).nullable(),
  grade: z.number().nullable(),
  fairness: z.number().nullable(),
  counts: z.boolean(),
  hasComment: z.boolean(),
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

  fastify.get(
    '/teams/:teamId/matches/:matchId/ratings',
    {
      schema: {
        summary: 'Bewertungen eines Spieltags',
        params: matchParamsSchema,
        response: { 200: z.array(matchRatingSchema), 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const result = await opts.matches.readMatchDetail(request.params.teamId, request.params.matchId);
      if (result.isErr()) return sendTeamError(request, reply, result.error);
      if (replyNotModified(request, reply, revisionTag(result.value.revision))) return reply;
      return result.value.ratings;
    },
  );

  fastify.put(
    '/teams/:teamId/matches/:matchId/notes',
    {
      schema: {
        summary: 'Notiz eines Spieltags schreiben',
        params: matchParamsSchema,
        body: z.object({ notes: z.string() }),
        response: { 200: matchSummarySchema, ...errors },
      },
    },
    async (request, reply) => {
      const written = await opts.matches.writeNotes(request.params.teamId, request.params.matchId, request.body.notes);
      if (written.isErr()) return sendTeamError(request, reply, written.error);

      const read = await opts.matches.readMatch(request.params.teamId, request.params.matchId);
      if (read.isErr()) return sendTeamError(request, reply, read.error);

      setWritten(reply, written.value);
      return read.value.match;
    },
  );

  fastify.put(
    '/teams/:teamId/matches/:matchId/ratings/:playerId/comment',
    {
      schema: {
        summary: 'Kommentar einer Bewertung schreiben',
        params: matchParamsSchema.extend({ playerId: z.string().uuid() }),
        body: z.object({ comment: z.string() }),
        response: { 200: matchRatingSchema, ...errors },
      },
    },
    async (request, reply) => {
      const { teamId, matchId, playerId } = request.params;
      const written = await opts.matches.writeComment(teamId, matchId, playerId, request.body.comment);
      if (written.isErr()) return sendTeamError(request, reply, written.error);

      const detail = await opts.matches.readMatchDetail(teamId, matchId);
      if (detail.isErr()) return sendTeamError(request, reply, detail.error);
      const rating = detail.value.ratings.find((r) => r.playerId === playerId);
      if (!rating) return sendTeamError(request, reply, { type: 'PlayerNotInSquad', playerId });

      setWritten(reply, written.value);
      return rating;
    },
  );

  fastify.post(
    '/teams/:teamId/matches/:matchId/mark-all-starting',
    {
      schema: {
        summary: 'Alle aktiven Kaderspieler auf Startelf setzen, für die noch nichts erfasst ist',
        params: matchParamsSchema,
        response: { 200: z.object({ marked: z.number().int() }), ...errors },
      },
    },
    async (request, reply) => {
      const marked = await opts.matches.markAllStarting(request.params.teamId, request.params.matchId);
      if (marked.isErr()) return sendTeamError(request, reply, marked.error);
      setWritten(reply, marked.value.written);
      return { marked: marked.value.marked };
    },
  );

  fastify.delete(
    '/teams/:teamId/matches/:matchId/ratings/:playerId',
    {
      schema: {
        summary: 'Bewertung zurücksetzen, Kommentar bleibt',
        params: matchParamsSchema.extend({ playerId: z.string().uuid() }),
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const deleted = await opts.matches.resetRating(request.params.teamId, request.params.matchId, request.params.playerId);
      if (deleted.isErr()) return sendTeamError(request, reply, deleted.error);
      return reply.code(204).send(null);
    },
  );

  fastify.patch(
    '/teams/:teamId/matches/:matchId/ratings/:playerId',
    {
      schema: {
        summary: 'Ein Feld einer Spielbewertung ändern',
        params: matchParamsSchema.extend({ playerId: z.string().uuid() }),
        body: ratingChangeSchema,
        response: { 200: matchRatingSchema, ...errors },
      },
    },
    async (request, reply) => {
      const { teamId, matchId, playerId } = request.params;
      const written = await opts.matches.changeRatingField(teamId, matchId, playerId, request.body);
      if (written.isErr()) return sendTeamError(request, reply, written.error);

      const detail = await opts.matches.readMatchDetail(teamId, matchId);
      if (detail.isErr()) return sendTeamError(request, reply, detail.error);

      const rating = detail.value.ratings.find((r) => r.playerId === playerId);
      if (!rating) return sendTeamError(request, reply, { type: 'AppointmentNotFound', appointmentId: matchId });

      setWritten(reply, written.value);
      return rating;
    },
  );
};

export default matchRoutes;
