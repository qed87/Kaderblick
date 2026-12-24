import type { FastifyBaseLogger } from 'fastify';

/** Nur, was Services protokollieren: Fehler, die den Vorgang nicht scheitern lassen, mit IDs statt Personendaten. */
export type ServiceLog = Pick<FastifyBaseLogger, 'error'>;
