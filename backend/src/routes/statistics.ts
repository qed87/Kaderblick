import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { problemDetailsSchema } from '../plugins/errorHandler.ts';
import { teamIdSchema } from '../schemas/ids.ts';
import type { StatisticsService } from '../services/statisticsService.ts';
import { replyNotModified, revisionTag, sendTeamError } from './teamResponses.ts';

const teamParamsSchema = z.object({ teamId: z.coerce.number().pipe(teamIdSchema) });

const errors = {
  400: problemDetailsSchema,
  401: problemDetailsSchema,
  404: problemDetailsSchema,
  500: problemDetailsSchema,
};

export type StatisticsRoutesOptions = {
  statistics: StatisticsService;
};

const statisticsRoutes: FastifyPluginAsyncZod<StatisticsRoutesOptions> = async (fastify, opts) => {
  fastify.get(
    '/teams/:teamId/statistics',
    {
      schema: {
        summary: 'Auswertung eines Teams (Schritt 13)',
        params: teamParamsSchema,
        querystring: z.object({
          from: z.string().date().optional(),
          to: z.string().date().optional(),
        }),
        response: { 200: z.object({ teamBalance: z.any(), trainingBalance: z.any(), players: z.any() }), 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const result = await opts.statistics.getStatistics(request.params.teamId, request.query);
      if (result.isErr()) return sendTeamError(request, reply, result.error);
      if (replyNotModified(request, reply, revisionTag(result.value.revision))) return reply;
      return result.value.statistics;
    },
  );
};

export default statisticsRoutes;
