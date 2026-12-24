import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { problemDetailsSchema } from '../plugins/errorHandler.ts';
import { teamIdSchema } from '../schemas/ids.ts';
import type { CsvService } from '../services/csvService.ts';
import { replyNotModified, revisionTag, sendTeamError } from './teamResponses.ts';

const teamParamsSchema = z.object({ teamId: z.coerce.number().pipe(teamIdSchema) });

const exportQuerySchema = z
  .object({
    /** Kommagetrennt, z. B. `match,training`. */
    types: z
      .string()
      .default('match,training')
      .transform((types) => types.split(','))
      .pipe(z.array(z.enum(['match', 'training']))),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine(({ from, to }) => from === undefined || to === undefined || from <= to, {
    message: 'Von darf nicht später als Bis sein.',
    path: ['from'],
  });

const errors = {
  400: problemDetailsSchema,
  401: problemDetailsSchema,
  404: problemDetailsSchema,
  500: problemDetailsSchema,
};

/** Header für einen Download; `filename*` trägt Umlaute, `filename` ist der Ersatz für alte Programme (RFC 6266). */
function attachment(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_');
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export type CsvRoutesOptions = { csv: CsvService };

/** Bewertungen als CSV-Datei (4.5.3, 6.2.2). */
const csvRoutes: FastifyPluginAsyncZod<CsvRoutesOptions> = async (fastify, opts) => {
  fastify.get(
    '/teams/:teamId/ratings.csv',
    {
      schema: {
        summary: 'Bewertungen als CSV exportieren',
        params: teamParamsSchema,
        querystring: exportQuerySchema,
        produces: ['text/csv'],
        response: { 200: z.string(), 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const { teamId } = request.params;
      const exported = await opts.csv.exportRatings(teamId, request.query);
      if (exported.isErr()) return sendTeamError(request, reply, exported.error);

      const { csv, filename, revision } = exported.value;
      if (replyNotModified(request, reply, revisionTag(revision))) return reply;
      // Protokolliert werden nur Team und Parameter, nie Inhalte der Datei (4.5.3).
      request.log.info({ teamId, ...request.query }, 'Bewertungen exportiert');
      return reply.type('text/csv; charset=utf-8').header('content-disposition', attachment(filename)).send(csv);
    },
  );
};

export default csvRoutes;
