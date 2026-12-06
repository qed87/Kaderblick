import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { problemDetailsSchema, sendProblem } from '../plugins/errorHandler.ts';
import { NOT_READY } from '../plugins/readModels.ts';

export type SystemRoutesOptions = { version: string };

const systemRoutes: FastifyPluginAsyncZod<SystemRoutesOptions> = async (fastify, opts) => {
  fastify.get(
    '/version',
    {
      config: { beforeReady: true, public: true },
      schema: {
        summary: 'Version des Backends (ohne Anmeldung)',
        response: { 200: z.object({ version: z.string() }) },
      },
    },
    () => ({ version: opts.version }),
  );

  fastify.get(
    '/health',
    {
      config: { beforeReady: true, public: true },
      schema: {
        summary: 'Bereitschaft: 503, solange die Read-Models aufgebaut werden (ohne Anmeldung)',
        response: { 200: z.object({ status: z.literal('ready') }), 503: problemDetailsSchema },
      },
    },
    (_request, reply) => {
      if (fastify.projection.ready) return { status: 'ready' as const };
      sendProblem(reply, NOT_READY);
    },
  );
};

export default systemRoutes;
