import type { FastifyRequest, FastifyServerOptions } from 'fastify';
import type { Config } from './config.ts';

/**
 * Logger der App. Fastify protokolliert jede Anfrage mit ihrer URL; die Parameter bleiben weg, weil
 * die Spielersuche dort Namen enthält (5.4.1).
 */
export function loggerOptions(level: Config['logLevel']) {
  return {
    level,
    serializers: {
      req: (request: FastifyRequest) => ({
        method: request.method,
        url: request.url.split('?', 1)[0],
        host: request.host,
        remoteAddress: request.ip,
      }),
    },
  } satisfies FastifyServerOptions['logger'];
}
