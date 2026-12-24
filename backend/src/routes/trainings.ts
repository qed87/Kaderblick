import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { problemDetailsSchema } from '../plugins/errorHandler.ts';
import {
  trainingChangeSchema,
  trainingDetailSchema,
  trainingRatingChangeSchema,
  trainingRatingSchema,
  trainingSummarySchema,
  newTrainingSchema,
} from '../schemas/appointments.ts';
import { appointmentIdSchema, playerIdSchema, teamIdSchema } from '../schemas/ids.ts';
import type { TrainingService } from '../services/trainingService.ts';
import { replyNotModified, revisionTag, sendTeamError, setWritten } from './teamResponses.ts';

const teamParamsSchema = z.object({ teamId: z.coerce.number().pipe(teamIdSchema) });
const trainingParamsSchema = teamParamsSchema.extend({ trainingId: appointmentIdSchema });
const ratingParamsSchema = trainingParamsSchema.extend({ playerId: playerIdSchema });

const errors = {
  400: problemDetailsSchema,
  401: problemDetailsSchema,
  404: problemDetailsSchema,
  409: problemDetailsSchema,
  422: problemDetailsSchema,
  500: problemDetailsSchema,
};

export type TrainingRoutesOptions = { trainings: TrainingService };

/** Trainings und ihre Bewertungen (6.2.5). */
const trainingRoutes: FastifyPluginAsyncZod<TrainingRoutesOptions> = async (fastify, opts) => {
  fastify.get(
    '/teams/:teamId/trainings',
    {
      schema: {
        summary: 'Trainings eines Teams, neueste zuerst',
        params: teamParamsSchema,
        response: { 200: z.array(trainingSummarySchema), 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const listed = opts.trainings.list(request.params.teamId);
      if (listed.isErr()) return sendTeamError(request, reply, listed.error);
      if (replyNotModified(request, reply, revisionTag(listed.value.revision))) return reply;
      return listed.value.trainings;
    },
  );

  fastify.post(
    '/teams/:teamId/trainings',
    {
      schema: {
        summary: 'Training anlegen',
        params: teamParamsSchema,
        body: newTrainingSchema,
        response: { 201: z.object({ trainingId: appointmentIdSchema }), ...errors },
      },
    },
    async (request, reply) => {
      const { teamId } = request.params;
      const scheduled = await opts.trainings.schedule(teamId, request.body);
      if (scheduled.isErr()) return sendTeamError(request, reply, scheduled.error);

      const { appointmentId, written } = scheduled.value;
      setWritten(reply, written);
      void reply.code(201).header('location', `${fastify.prefix}/teams/${teamId}/trainings/${appointmentId}`);
      return { trainingId: appointmentId };
    },
  );

  fastify.get(
    '/teams/:teamId/trainings/:trainingId',
    {
      schema: {
        summary: 'Bewertungsansicht: Training, Notiz und Bewertungen mit Namen und Kommentaren',
        params: trainingParamsSchema,
        response: { 200: trainingDetailSchema, 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const read = await opts.trainings.read(request.params.teamId, request.params.trainingId);
      if (read.isErr()) return sendTeamError(request, reply, read.error);
      if (replyNotModified(request, reply, revisionTag(read.value.revision))) return reply;
      return read.value.appointment;
    },
  );

  fastify.patch(
    '/teams/:teamId/trainings/:trainingId',
    {
      schema: {
        summary: 'Ein Feld ändern: Training oder Notiz',
        params: trainingParamsSchema,
        body: trainingChangeSchema,
        response: { 200: trainingDetailSchema, ...errors },
      },
    },
    async (request, reply) => {
      const { teamId, trainingId } = request.params;
      const written = await opts.trainings.change(teamId, trainingId, request.body);
      if (written.isErr()) return sendTeamError(request, reply, written.error);

      const read = await opts.trainings.read(teamId, trainingId);
      if (read.isErr()) return sendTeamError(request, reply, read.error);

      setWritten(reply, written.value);
      return read.value.appointment;
    },
  );

  fastify.delete(
    '/teams/:teamId/trainings/:trainingId',
    {
      schema: {
        summary: 'Training löschen',
        params: trainingParamsSchema,
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const deleted = await opts.trainings.delete(request.params.teamId, request.params.trainingId);
      if (deleted.isErr()) return sendTeamError(request, reply, deleted.error);
      setWritten(reply, deleted.value);
      return reply.code(204).send(null);
    },
  );

  fastify.patch(
    '/teams/:teamId/trainings/:trainingId/ratings/:playerId',
    {
      schema: {
        summary: 'Ein Feld einer Bewertung ändern',
        params: ratingParamsSchema,
        body: trainingRatingChangeSchema,
        response: { 200: trainingRatingSchema, ...errors },
      },
    },
    async (request, reply) => {
      const { teamId, trainingId, playerId } = request.params;
      const written = await opts.trainings.changeRating(teamId, trainingId, playerId, request.body);
      if (written.isErr()) return sendTeamError(request, reply, written.error);

      const rating = await opts.trainings.readRating(teamId, trainingId, playerId);
      if (rating.isErr()) return sendTeamError(request, reply, rating.error);

      setWritten(reply, written.value);
      return rating.value;
    },
  );

  fastify.delete(
    '/teams/:teamId/trainings/:trainingId/ratings/:playerId',
    {
      schema: {
        summary: 'Bewertung zurücksetzen, Kommentar bleibt',
        params: ratingParamsSchema,
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const { teamId, trainingId, playerId } = request.params;
      const reset = await opts.trainings.resetRating(teamId, trainingId, playerId);
      if (reset.isErr()) return sendTeamError(request, reply, reset.error);
      setWritten(reply, reset.value);
      return reply.code(204).send(null);
    },
  );

  fastify.post(
    '/teams/:teamId/trainings/:trainingId/mark-all-present',
    {
      schema: {
        summary: '„Alle anwesend“: alle aktiven Kaderspieler, für die noch nichts erfasst ist',
        params: trainingParamsSchema,
        response: { 200: z.object({ marked: z.number().int() }), ...errors },
      },
    },
    async (request, reply) => {
      const result = await opts.trainings.markAllPresent(request.params.teamId, request.params.trainingId);
      if (result.isErr()) return sendTeamError(request, reply, result.error);
      setWritten(reply, result.value.written);
      return { marked: result.value.marked };
    },
  );
};

export default trainingRoutes;
