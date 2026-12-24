import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { problemDetailsSchema } from '../plugins/errorHandler.ts';
import {
  matchChangeSchema,
  matchDetailSchema,
  matchRatingChangeSchema,
  matchRatingSchema,
  matchSummarySchema,
  newMatchSchema,
} from '../schemas/appointments.ts';
import { appointmentIdSchema, playerIdSchema, teamIdSchema } from '../schemas/ids.ts';
import type { MatchService } from '../services/matchService.ts';
import { replyNotModified, revisionTag, sendTeamError, setWritten } from './teamResponses.ts';

const teamParamsSchema = z.object({ teamId: z.coerce.number().pipe(teamIdSchema) });
const matchParamsSchema = teamParamsSchema.extend({ matchId: appointmentIdSchema });
const ratingParamsSchema = matchParamsSchema.extend({ playerId: playerIdSchema });

const errors = {
  400: problemDetailsSchema,
  401: problemDetailsSchema,
  404: problemDetailsSchema,
  409: problemDetailsSchema,
  422: problemDetailsSchema,
  500: problemDetailsSchema,
};

export type MatchRoutesOptions = { matches: MatchService };

/** Spieltage und ihre Bewertungen (6.2.4). */
const matchRoutes: FastifyPluginAsyncZod<MatchRoutesOptions> = async (fastify, opts) => {
  fastify.get(
    '/teams/:teamId/matches',
    {
      schema: {
        summary: 'Spieltage eines Teams, neueste zuerst',
        params: teamParamsSchema,
        response: { 200: z.array(matchSummarySchema), 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const listed = opts.matches.list(request.params.teamId);
      if (listed.isErr()) return sendTeamError(request, reply, listed.error);
      if (replyNotModified(request, reply, revisionTag(listed.value.revision))) return reply;
      return listed.value.matches;
    },
  );

  fastify.post(
    '/teams/:teamId/matches',
    {
      schema: {
        summary: 'Spieltag anlegen',
        params: teamParamsSchema,
        body: newMatchSchema,
        response: { 201: z.object({ matchId: appointmentIdSchema }), ...errors },
      },
    },
    async (request, reply) => {
      const { teamId } = request.params;
      const scheduled = await opts.matches.schedule(teamId, request.body);
      if (scheduled.isErr()) return sendTeamError(request, reply, scheduled.error);

      const { appointmentId, written } = scheduled.value;
      setWritten(reply, written);
      void reply.code(201).header('location', `${fastify.prefix}/teams/${teamId}/matches/${appointmentId}`);
      return { matchId: appointmentId };
    },
  );

  fastify.get(
    '/teams/:teamId/matches/:matchId',
    {
      schema: {
        summary: 'Bewertungsansicht: Spieltag, Notiz und Bewertungen mit Namen und Kommentaren',
        params: matchParamsSchema,
        response: { 200: matchDetailSchema, 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const read = await opts.matches.read(request.params.teamId, request.params.matchId);
      if (read.isErr()) return sendTeamError(request, reply, read.error);
      if (replyNotModified(request, reply, revisionTag(read.value.revision))) return reply;
      return read.value.appointment;
    },
  );

  fastify.patch(
    '/teams/:teamId/matches/:matchId',
    {
      schema: {
        summary: 'Ein Feld ändern: Spieltag oder Notiz',
        params: matchParamsSchema,
        body: matchChangeSchema,
        response: { 200: matchDetailSchema, ...errors },
      },
    },
    async (request, reply) => {
      const { teamId, matchId } = request.params;
      const written = await opts.matches.change(teamId, matchId, request.body);
      if (written.isErr()) return sendTeamError(request, reply, written.error);

      const read = await opts.matches.read(teamId, matchId);
      if (read.isErr()) return sendTeamError(request, reply, read.error);

      setWritten(reply, written.value);
      return read.value.appointment;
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
      const deleted = await opts.matches.delete(request.params.teamId, request.params.matchId);
      if (deleted.isErr()) return sendTeamError(request, reply, deleted.error);
      setWritten(reply, deleted.value);
      return reply.code(204).send(null);
    },
  );

  fastify.patch(
    '/teams/:teamId/matches/:matchId/ratings/:playerId',
    {
      schema: {
        summary: 'Ein Feld einer Bewertung ändern',
        params: ratingParamsSchema,
        body: matchRatingChangeSchema,
        response: { 200: matchRatingSchema, ...errors },
      },
    },
    async (request, reply) => {
      const { teamId, matchId, playerId } = request.params;
      const written = await opts.matches.changeRating(teamId, matchId, playerId, request.body);
      if (written.isErr()) return sendTeamError(request, reply, written.error);

      const rating = await opts.matches.readRating(teamId, matchId, playerId);
      if (rating.isErr()) return sendTeamError(request, reply, rating.error);

      setWritten(reply, written.value);
      return rating.value;
    },
  );

  fastify.delete(
    '/teams/:teamId/matches/:matchId/ratings/:playerId',
    {
      schema: {
        summary: 'Bewertung zurücksetzen, Kommentar bleibt',
        params: ratingParamsSchema,
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const { teamId, matchId, playerId } = request.params;
      const reset = await opts.matches.resetRating(teamId, matchId, playerId);
      if (reset.isErr()) return sendTeamError(request, reply, reset.error);
      setWritten(reply, reset.value);
      return reply.code(204).send(null);
    },
  );

  fastify.post(
    '/teams/:teamId/matches/:matchId/mark-all-starting',
    {
      schema: {
        summary: '„Alle Startelf“: alle aktiven Kaderspieler, für die noch nichts erfasst ist',
        params: matchParamsSchema,
        response: { 200: z.object({ marked: z.number().int() }), ...errors },
      },
    },
    async (request, reply) => {
      const result = await opts.matches.markAllStarting(request.params.teamId, request.params.matchId);
      if (result.isErr()) return sendTeamError(request, reply, result.error);
      setWritten(reply, result.value.written);
      return { marked: result.value.marked };
    },
  );
};

export default matchRoutes;
