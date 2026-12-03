import secureSession from '@fastify/secure-session';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import type { Trainer } from '../config.ts';
import type { TrainerId } from '../schemas/ids.ts';
import type { TrainerDirectory } from '../services/trainerDirectory.ts';
import { type ProblemDetails, sendProblem } from './errorHandler.ts';

declare module '@fastify/secure-session' {
  interface SessionData {
    trainerId: TrainerId;
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Der angemeldete Trainer; gesetzt für alle Routen außer den öffentlichen. */
    trainer: Trainer;
  }
  interface FastifyContextConfig {
    /** Die Route ist ohne Sitzung erreichbar (Anmeldung, Health, Version; 6.1.2). */
    public?: boolean;
  }
}

export const SESSION_COOKIE = 'kaderblick-session';
/** Nach 30 Tagen ist eine Sitzung abgelaufen (4.1.3). */
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export const UNAUTHENTICATED: ProblemDetails = {
  type: 'Unauthenticated',
  title: 'Keine gültige Sitzung.',
  status: 401,
  detail: 'Die Anfrage setzt eine Anmeldung voraus.',
};

export type AuthenticationOptions = { sessionKey: string; trainers: TrainerDirectory };

/**
 * Sitzung über ein signiertes, verschlüsseltes Cookie (`@fastify/secure-session`), das nur die
 * `trainerId` enthält. Jede Anfrage an eine nicht öffentliche Route braucht eine Sitzung, deren
 * Trainer noch in der Trainer-Konfiguration steht (4.1.3, 6.1.2); sonst `401`.
 */
async function authentication(fastify: FastifyInstance, opts: AuthenticationOptions) {
  await fastify.register(secureSession, {
    key: Buffer.from(opts.sessionKey, 'hex'),
    cookieName: SESSION_COOKIE,
    expiry: SESSION_MAX_AGE_SECONDS,
    cookie: {
      path: '/api',
      httpOnly: true,
      secure: true,
      // Schutz vor Cross-Site-Requests; CORS ist nicht freigegeben (6.1.2).
      sameSite: 'strict',
      maxAge: SESSION_MAX_AGE_SECONDS,
    },
  });

  fastify.decorateRequest('trainer', null as unknown as Trainer);

  fastify.addHook('onRequest', async (request, reply) => {
    // Unbekannte Endpunkte antworten auch ohne Sitzung mit `404` (6.1.5).
    if (request.routeOptions.config.public || request.routeOptions.url === undefined) return;
    const trainerId = request.session.get('trainerId');
    const trainer = trainerId === undefined ? undefined : opts.trainers.byId(trainerId);
    if (!trainer) return sendProblem(reply, UNAUTHENTICATED);
    request.trainer = trainer;
  });
}

export default fp(authentication, { name: 'kaderblick-authentication' });
