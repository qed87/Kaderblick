import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { problemDetailsSchema } from '../plugins/errorHandler.ts';
import type { Projection } from '../projections/projection.ts';
import { focusSchema } from '../schemas/fieldValues.ts';
import { appointmentIdSchema, teamIdSchema } from '../schemas/ids.ts';
import type { TrainingFieldChange, TrainingRatingFieldChange, TrainingService, TrainingServiceError, TrainingWritten } from '../services/trainingService.ts';
import { replyNotModified, revisionTag, sendTeamError, setWritten } from './teamResponses.ts';

const teamParamsSchema = z.object({ teamId: z.coerce.number().pipe(teamIdSchema) });
const trainingParamsSchema = teamParamsSchema.extend({ trainingId: appointmentIdSchema });

const newTrainingSchema = z.strictObject({
  date: z.string().date(),
  duration: z.number().int().min(1).max(600),
  topic: z.string().trim().max(200).nullable().optional(),
  focus: focusSchema.optional(),
});

const trainingSummarySchema = z.object({
  type: z.literal('training'),
  appointmentId: appointmentIdSchema,
  date: z.string(),
  duration: z.number().int(),
  topic: z.string().nullable(),
  focus: focusSchema,
  ratedCount: z.number().int(),
  hasNotes: z.boolean(),
});

/** Wird von allen Antworten mit Trainingsbewertungen verwendet. */
const trainingRatingSchema = z.object({ playerId: z.string().uuid() });

const errors = {
  400: problemDetailsSchema,
  401: problemDetailsSchema,
  404: problemDetailsSchema,
  409: problemDetailsSchema,
  422: problemDetailsSchema,
  500: problemDetailsSchema,
};

export type TrainingRoutesOptions = {
  trainings: TrainingService;
  projection: Pick<Projection, 'position'>;
};

const trainingRoutes: FastifyPluginAsyncZod<TrainingRoutesOptions> = async (fastify, opts) => {
  fastify.get(
    '/teams/:teamId/trainings',
    {
      schema: {
        summary: 'Trainings eines Teams, nach Datum sortiert',
        params: teamParamsSchema,
        response: { 200: z.array(trainingSummarySchema), 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const result = await opts.trainings.listTrainings(request.params.teamId);
      if (result.isErr()) return sendTeamError(request, reply, result.error);
      if (replyNotModified(request, reply, revisionTag(result.value.revision))) return reply;
      return result.value.trainings;
    },
  );

  fastify.post(
    '/teams/:teamId/trainings',
    {
      schema: {
        summary: 'Training anlegen',
        params: teamParamsSchema,
        body: newTrainingSchema,
        response: {
          201: z.object({ trainingId: appointmentIdSchema }),
          ...errors,
        },
      },
    },
    async (request, reply) => {
      const result = await opts.trainings.scheduleTraining(request.params.teamId, request.body);
      if (result.isErr()) return sendTeamError(request, reply, result.error);

      const { trainingId, written } = result.value;
      setWritten(reply, written);
      void reply.code(201).header('location', `${fastify.prefix}/teams/${request.params.teamId}/trainings/${trainingId}`);
      return { trainingId };
    },
  );

  fastify.get(
    '/teams/:teamId/trainings/:trainingId',
    {
      schema: {
        summary: 'Training lesen',
        params: trainingParamsSchema,
        response: { 200: trainingSummarySchema, 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const result = await opts.trainings.readTraining(request.params.teamId, request.params.trainingId);
      if (result.isErr()) return sendTeamError(request, reply, result.error);
      if (replyNotModified(request, reply, revisionTag(result.value.revision))) return reply;
      return result.value.training;
    },
  );

  fastify.patch(
    '/teams/:teamId/trainings/:trainingId',
    {
      schema: {
        summary: 'Ein Feld des Trainings ändern',
        params: trainingParamsSchema,
        body: z.discriminatedUnion('field', [
          z.strictObject({ field: z.literal('date'), value: z.string().date(), previous: z.string() }),
          z.strictObject({ field: z.literal('duration'), value: z.number().int().min(1).max(600), previous: z.number().int() }),
          z.strictObject({ field: z.literal('topic'), value: z.string().nullable(), previous: z.string().nullable() }),
          z.strictObject({ field: z.literal('focus'), value: focusSchema, previous: focusSchema }),
        ]),
        response: { 200: trainingSummarySchema, ...errors },
      },
    },
    async (request, reply) => {
      const { teamId, trainingId } = request.params;
      const written = await opts.trainings.changeTrainingField(teamId, trainingId, request.body);
      if (written.isErr()) return sendTeamError(request, reply, written.error);

      const read = await opts.trainings.readTraining(teamId, trainingId);
      if (read.isErr()) return sendTeamError(request, reply, read.error);

      setWritten(reply, written.value);
      return read.value.training;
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
      const deleted = await opts.trainings.deleteTraining(request.params.teamId, request.params.trainingId);
      if (deleted.isErr()) return sendTeamError(request, reply, deleted.error);
      return reply.code(204).send(null);
    },
  );

  fastify.get(
    '/teams/:teamId/trainings/:trainingId/ratings',
    {
      schema: {
        summary: 'Bewertungen eines Trainings',
        params: trainingParamsSchema,
        response: { 200: z.array(trainingRatingSchema), 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const result = await opts.trainings.readTrainingDetail(request.params.teamId, request.params.trainingId);
      if (result.isErr()) return sendTeamError(request, reply, result.error);
      if (replyNotModified(request, reply, revisionTag(result.value.revision))) return reply;
      return result.value.ratings;
    },
  );

  fastify.delete(
    '/teams/:teamId/trainings/:trainingId/ratings/:playerId',
    {
      schema: {
        summary: 'Bewertung zurücksetzen, Kommentar bleibt',
        params: trainingParamsSchema.extend({ playerId: z.string().uuid() }),
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const deleted = await opts.trainings.resetRating(request.params.teamId, request.params.trainingId, request.params.playerId);
      if (deleted.isErr()) return sendTeamError(request, reply, deleted.error);
      return reply.code(204).send(null);
    },
  );

  fastify.patch(
    '/teams/:teamId/trainings/:trainingId/ratings/:playerId',
    {
      schema: {
        summary: 'Ein Feld einer Trainingsbewertung ändern',
        params: trainingParamsSchema.extend({ playerId: z.string().uuid() }),
        body: z.discriminatedUnion('field', [
          z.strictObject({ field: z.literal('attendance'), value: z.enum(['present', 'late', 'excused', 'unexcused']), previous: z.enum(['present', 'late', 'excused', 'unexcused']).nullable() }),
          z.strictObject({ field: z.literal('grade'), value: z.number().nullable(), previous: z.number().nullable() }),
          z.strictObject({ field: z.literal('fairness'), value: z.number().nullable(), previous: z.number().nullable() }),
        ]),
        response: { 200: trainingRatingSchema, ...errors },
      },
    },
    async (request, reply) => {
      const { teamId, trainingId, playerId } = request.params;
      const written = await opts.trainings.changeRatingField(teamId, trainingId, playerId, request.body);
      if (written.isErr()) return sendTeamError(request, reply, written.error);

      const detail = await opts.trainings.readTrainingDetail(teamId, trainingId);
      if (detail.isErr()) return sendTeamError(request, reply, detail.error);

      const rating = detail.value.ratings.find((r) => r.playerId === playerId);
      if (!rating) return sendTeamError(request, reply, { type: 'AppointmentNotFound', appointmentId: trainingId });

      setWritten(reply, written.value);
      return rating;
    },
  );

  fastify.post(
    '/teams/:teamId/trainings/:trainingId/mark-all-present',
    {
      schema: {
        summary: 'Alle aktiven Kaderspieler auf Anwesend setzen, für die noch nichts erfasst ist',
        params: trainingParamsSchema,
        response: { 200: z.object({ marked: z.number().int() }), ...errors },
      },
    },
    async (request, reply) => {
      const marked = await opts.trainings.markAllPresent(request.params.teamId, request.params.trainingId);
      if (marked.isErr()) return sendTeamError(request, reply, marked.error);
      setWritten(reply, marked.value.written);
      return { marked: marked.value.marked };
    },
  );

  fastify.put(
    '/teams/:teamId/trainings/:trainingId/notes',
    {
      schema: {
        summary: 'Notiz eines Trainings schreiben',
        params: trainingParamsSchema,
        body: z.object({ notes: z.string() }),
        response: { 200: trainingSummarySchema, ...errors },
      },
    },
    async (request, reply) => {
      const written = await opts.trainings.writeNotes(request.params.teamId, request.params.trainingId, request.body.notes);
      if (written.isErr()) return sendTeamError(request, reply, written.error);

      const read = await opts.trainings.readTraining(request.params.teamId, request.params.trainingId);
      if (read.isErr()) return sendTeamError(request, reply, read.error);

      setWritten(reply, written.value);
      return read.value.training;
    },
  );

  fastify.put(
    '/teams/:teamId/trainings/:trainingId/ratings/:playerId/comment',
    {
      schema: {
        summary: 'Kommentar einer Trainingsbewertung schreiben',
        params: trainingParamsSchema.extend({ playerId: z.string().uuid() }),
        body: z.object({ comment: z.string() }),
        response: { 200: trainingRatingSchema, ...errors },
      },
    },
    async (request, reply) => {
      const { teamId, trainingId, playerId } = request.params;
      const written = await opts.trainings.writeComment(teamId, trainingId, playerId, request.body.comment);
      if (written.isErr()) return sendTeamError(request, reply, written.error);

      const detail = await opts.trainings.readTrainingDetail(teamId, trainingId);
      if (detail.isErr()) return sendTeamError(request, reply, detail.error);
      const rating = detail.value.ratings.find((r) => r.playerId === playerId);
      if (!rating) return sendTeamError(request, reply, { type: 'PlayerNotInSquad', playerId });

      setWritten(reply, written.value);
      return rating;
    },
  );
};

export default trainingRoutes;
