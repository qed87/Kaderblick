import Fastify from 'fastify';
import app from './app.ts';
import { describeConfigError, loadConfig } from './config.ts';
import { loggerOptions } from './logging.ts';
import configPlugin from './plugins/config.ts';
import { loadVersion } from './version.ts';

const loadedConfig = await loadConfig(process.env);
// Ohne gültige Konfiguration gibt es noch keinen Logger; der Start bricht hier ab.
if (loadedConfig.isErr()) throw new Error(describeConfigError(loadedConfig.error));
const config = loadedConfig.value;

const version = await loadVersion().match(
  (loaded) => loaded,
  (error) => {
    throw new Error(`Version kann nicht gelesen werden: ${error.message}`);
  },
);

const fastify = Fastify({
  logger: loggerOptions(config.logLevel),
  trustProxy: config.trustProxy,
});

await fastify.register(configPlugin, { config });
await fastify.register(app, { version });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    fastify.log.info({ signal }, 'Backend wird beendet');
    fastify.close().then(
      () => process.exit(0),
      (error: unknown) => {
        fastify.log.error({ err: error }, 'Fehler beim Beenden');
        process.exit(1);
      },
    );
  });
}

await fastify.listen({ port: config.port, host: '0.0.0.0' });
