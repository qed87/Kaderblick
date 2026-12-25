import assert from 'node:assert/strict';
import { it } from 'node:test';
import Fastify from 'fastify';
import { loggerOptions } from '../src/logging.ts';

it('protokolliert Anfragen ohne ihre Parameter, denn die Spielersuche enthält Namen', async () => {
  const lines: string[] = [];
  const stream = { write: (line: string) => lines.push(line) };
  const fastify = Fastify({ logger: { ...loggerOptions('info'), stream } });
  fastify.get('/players', async () => []);

  await fastify.inject('/players?search=Brandt');
  await fastify.close();

  const log = lines.join('');
  assert.match(log, /"url":"\/players"/);
  assert.doesNotMatch(log, /Brandt/);
});
