import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { Projection } from '../projections/projection.ts';
import { ReadModels } from '../projections/readModels.ts';
import {
  kurrentTeamEventSubscriber,
  type SubscribeToTeamEvents,
  type TeamEventSubscription,
} from '../repositories/kurrentTeamEventSubscriber.ts';
import { type ProblemDetails, sendProblem } from './errorHandler.ts';

declare module 'fastify' {
  interface FastifyInstance {
    readModels: ReadModels;
    projection: Projection;
  }
  interface FastifyContextConfig {
    /** Die Route antwortet auch, solange die Read-Models aufgebaut werden (Health, Version). */
    beforeReady?: boolean;
  }
}

export const NOT_READY: ProblemDetails = {
  type: 'NotReady',
  title: 'Das Backend ist noch nicht bereit.',
  status: 503,
  detail: 'Die Read-Models werden aufgebaut.',
};

/** Pause vor einer neuen Subscription nach einem Abbruch. */
export const RESUBSCRIBE_DELAY_MS = 1000;

export type ReadModelsPluginOptions = {
  /** Quelle der Team-Events; ohne Angabe die Subscription auf KurrentDB. */
  subscribe?: SubscribeToTeamEvents;
};

/**
 * Baut die Read-Models beim Start über eine Subscription auf und hält sie danach aktuell (5.5.1).
 * Bricht die Subscription ab, setzt eine neue an der zuletzt verarbeiteten Position fort. Bis der
 * Aufbau abgeschlossen ist, antworten fachliche Routen mit `503`.
 */
async function readModelsPlugin(fastify: FastifyInstance, opts: ReadModelsPluginOptions) {
  const readModels = new ReadModels();
  const projection = new Projection(readModels, fastify.log);
  const subscribe = opts.subscribe ?? kurrentTeamEventSubscriber(fastify.kurrentDb);
  fastify.decorate('readModels', readModels);
  fastify.decorate('projection', projection);

  let subscription: TeamEventSubscription | undefined;
  let retry: NodeJS.Timeout | undefined;
  let closing = false;

  const start = () => {
    subscription = subscribe(projection.position, {
      onEvent: (record) => {
        projection.handle(record);
      },
      onCaughtUp: () => {
        projection.markCaughtUp();
      },
      onError: (error) => {
        if (closing) return;
        fastify.log.error({ err: error }, 'Subscription der Read-Models abgebrochen, neuer Versuch folgt');
        retry = setTimeout(start, RESUBSCRIBE_DELAY_MS);
      },
    });
  };

  // Erst wenn die App bereit ist, damit beim Aufbau kein Plugin mehr fehlt.
  fastify.addHook('onReady', async () => {
    start();
  });

  fastify.addHook('onClose', async () => {
    closing = true;
    clearTimeout(retry);
    await subscription?.stop();
  });

  fastify.addHook('onRequest', async (request, reply) => {
    if (!projection.ready && !request.routeOptions.config.beforeReady) {
      return sendProblem(reply, NOT_READY);
    }
  });
}

export default fp(readModelsPlugin, { name: 'kaderblick-read-models', dependencies: ['kaderblick-kurrentdb'] });
