import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { problemDetailsSchema } from '../plugins/errorHandler.ts';
import type { Projection } from '../projections/projection.ts';
import { focusSchema } from '../schemas/fieldValues.ts';
import { appointmentIdSchema, teamIdSchema } from '../schemas/ids.ts';
import type { TrainingService, TrainingServiceError, TrainingWritten } from '../services/trainingService.ts';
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
};

export default trainingRoutes;
