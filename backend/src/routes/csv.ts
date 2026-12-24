import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { problemDetailsSchema } from '../plugins/errorHandler.ts';
import { teamIdSchema } from '../schemas/ids.ts';
import type { CsvService } from '../services/csvService.ts';
import { sendTeamError } from './teamResponses.ts';

const teamParamsSchema = z.object({ teamId: z.coerce.number().pipe(teamIdSchema) });

const errors = {
  400: problemDetailsSchema,
  401: problemDetailsSchema,
  404: problemDetailsSchema,
  500: problemDetailsSchema,
};

export type CsvRoutesOptions = {
  csv: CsvService;
};

const csvRoutes: FastifyPluginAsyncZod<CsvRoutesOptions> = async (fastify, opts) => {
  fastify.get(
    '/teams/:teamId/ratings.csv',
    {
      schema: {
        summary: 'Bewertungen als CSV exportieren (Schritt 14)',
        params: teamParamsSchema,
        querystring: z.object({
          types: z.string().optional(),
          from: z.string().date().optional(),
          to: z.string().date().optional(),
        }),
        response: { 200: z.string(), ...errors },
      },
    },
    async (request, reply) => {
      const types = request.query.types?.split(',').filter((t): t is 'match' | 'training' => t === 'match' || t === 'training') ?? ['match', 'training'];
      const result = await opts.csv.exportRatings(request.params.teamId, types, request.query.from, request.query.to);
      if (result.isErr()) return sendTeamError(request, reply, result.error);

      const { csv, filename } = result.value;
      void reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="${filename}"`)
        .send(csv);
    },
  );
};

export default csvRoutes;
