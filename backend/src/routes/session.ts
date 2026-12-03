import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { type ProblemDetails, problemDetailsSchema, sendProblem } from '../plugins/errorHandler.ts';
import { UNAUTHENTICATED } from '../plugins/authentication.ts';
import type { TrainerDirectory } from '../services/trainerDirectory.ts';

/** Höchstens 5 fehlgeschlagene Anmeldungen pro IP-Adresse in 15 Minuten (4.1.1). */
export const MAX_FAILED_LOGINS = 5;
export const FAILED_LOGIN_WINDOW_MS = 15 * 60 * 1000;

const INVALID_ACCESS_KEY: ProblemDetails = {
  ...UNAUTHENTICATED,
  title: 'Der Zugangsschlüssel ist ungültig.',
  detail: 'Zu diesem Zugangsschlüssel gibt es keinen Trainer.',
};

const TOO_MANY_REQUESTS: ProblemDetails = {
  type: 'TooManyRequests',
  title: 'Zu viele fehlgeschlagene Anmeldungen.',
  status: 429,
  detail: 'Bitte in einigen Minuten erneut versuchen.',
};

export type SessionRoutesOptions = { trainers: TrainerDirectory };

const sessionRoutes: FastifyPluginAsyncZod<SessionRoutesOptions> = async (fastify, opts) => {
  const failedLogins = fastify.createRateLimit({ max: MAX_FAILED_LOGINS, timeWindow: FAILED_LOGIN_WINDOW_MS });

  fastify.post(
    '/session',
    {
      config: { public: true },
      schema: {
        summary: 'Anmelden mit dem Zugangsschlüssel (ohne Anmeldung)',
        body: z.object({ accessKey: z.string() }),
        response: { 204: z.null(), 401: problemDetailsSchema, 429: problemDetailsSchema },
      },
    },
    async (request, reply) => {
      // Jeder Versuch belegt einen Platz; nur eine erfolgreiche Anmeldung gibt ihn zurück. So
      // können auch gleichzeitige Versuche das Limit nicht umgehen.
      const limit = await failedLogins(request);
      if (!limit.isAllowed && limit.isExceeded) return sendProblem(reply, TOO_MANY_REQUESTS);

      const trainer = opts.trainers.byAccessKey(request.body.accessKey);
      if (!trainer) return sendProblem(reply, INVALID_ACCESS_KEY);

      await failedLogins(request, { refund: true });
      request.session.regenerate();
      request.session.set('trainerId', trainer.trainerId);
      return reply.code(204).send(null);
    },
  );

  fastify.delete(
    '/session',
    {
      config: { public: true },
      schema: { summary: 'Abmelden', response: { 204: z.null() } },
    },
    async (request, reply) => {
      request.session.delete();
      return reply.code(204).send(null);
    },
  );

  fastify.get(
    '/me',
    {
      schema: {
        summary: 'Name und E-Mail des angemeldeten Trainers',
        response: { 200: z.object({ name: z.string(), email: z.string() }), 401: problemDetailsSchema },
      },
    },
    (request) => ({ name: request.trainer.name, email: request.trainer.trainerId }),
  );
};

export default sessionRoutes;
