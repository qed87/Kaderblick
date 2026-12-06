import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS } from '../src/plugins/authentication.ts';
import { FAILED_LOGIN_WINDOW_MS, MAX_FAILED_LOGINS } from '../src/routes/session.ts';
import { TrainerDirectory } from '../src/services/trainerDirectory.ts';
import { buildTestApp, testConfig } from './helpers/app.ts';

const trainer = testConfig.trainers[0];
assert.ok(trainer);

let fastify: FastifyInstance | undefined;

afterEach(async () => {
  await fastify?.close();
  fastify = undefined;
});

async function logIn(app: FastifyInstance, accessKey = trainer?.accessKey) {
  return app.inject({ method: 'POST', url: '/api/v1/session', payload: { accessKey } });
}

function sessionCookieOf(response: Awaited<ReturnType<typeof logIn>>) {
  const cookie = response.cookies.find((candidate) => candidate.name === SESSION_COOKIE);
  assert.ok(cookie, 'kein Session-Cookie');
  return cookie;
}

async function me(app: FastifyInstance, session: string) {
  return app.inject({ method: 'GET', url: '/api/v1/me', cookies: { [SESSION_COOKIE]: session } });
}

describe('Session-Cookie', () => {
  it('ist nur für die API, nicht per Skript lesbar, nur über HTTPS und nie bei Cross-Site-Anfragen', async () => {
    fastify = await buildTestApp();
    const cookie = sessionCookieOf(await logIn(fastify));

    assert.equal(cookie.path, '/api');
    assert.equal(cookie.httpOnly, true);
    assert.equal(cookie.secure, true);
    assert.equal(cookie.sameSite, 'Strict');
    assert.equal(cookie.maxAge, SESSION_MAX_AGE_SECONDS);
  });

  it('enthält weder Trainer-ID noch Zugangsschlüssel im Klartext', async () => {
    fastify = await buildTestApp();
    const { value } = sessionCookieOf(await logIn(fastify));

    assert.doesNotMatch(decodeURIComponent(value), /max\.muster|aaaa/);
  });

  it('wird nach einer Veränderung abgelehnt', async () => {
    fastify = await buildTestApp();
    const { value } = sessionCookieOf(await logIn(fastify));
    const tampered = `${value.slice(0, 10)}${value[10] === 'A' ? 'B' : 'A'}${value.slice(11)}`;

    assert.equal((await me(fastify, tampered)).statusCode, 401);
  });

  it('läuft nach 30 Tagen ab', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-01T00:00:00Z') });
    fastify = await buildTestApp();
    const { value } = sessionCookieOf(await logIn(fastify));

    t.mock.timers.tick((SESSION_MAX_AGE_SECONDS - 60) * 1000);
    assert.equal((await me(fastify, value)).statusCode, 200, 'kurz vor Ablauf noch gültig');

    t.mock.timers.tick(120 * 1000);
    assert.equal((await me(fastify, value)).statusCode, 401);
  });

  it('gilt nur mit dem Schlüssel, mit dem es ausgestellt wurde', async () => {
    fastify = await buildTestApp();
    const { value } = sessionCookieOf(await logIn(fastify));
    await fastify.close();

    fastify = await buildTestApp({ config: { sessionKey: '1'.repeat(64) } });
    assert.equal((await me(fastify, value)).statusCode, 401);
  });
});

describe('Anmeldung', () => {
  it('ist nach Ablauf des Zeitfensters wieder möglich', async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: Date.parse('2026-12-01T00:00:00Z') });
    fastify = await buildTestApp();
    for (let attempt = 0; attempt < MAX_FAILED_LOGINS; attempt += 1) {
      assert.equal((await logIn(fastify, 'x'.repeat(40))).statusCode, 401);
    }
    assert.equal((await logIn(fastify)).statusCode, 429);

    t.mock.timers.tick(FAILED_LOGIN_WINDOW_MS + 1000);

    assert.equal((await logIn(fastify)).statusCode, 204);
  });

  it('verlangt einen Zugangsschlüssel im Body', async () => {
    fastify = await buildTestApp();
    const response = await fastify.inject({ method: 'POST', url: '/api/v1/session', payload: {} });
    assert.equal(response.statusCode, 400);
  });
});

describe('TrainerDirectory', () => {
  const trainers = new TrainerDirectory([
    { trainerId: 'max.muster@example.org', name: 'Max Muster', accessKey: 'max-muster-access-key-0123456789ab' },
    { trainerId: 'erika.muster@example.org', name: 'Erika Muster', accessKey: 'erika-muster-access-key-0123456789' },
  ]);

  it('findet den Trainer zu seinem Zugangsschlüssel', () => {
    assert.equal(trainers.byAccessKey('erika-muster-access-key-0123456789')?.name, 'Erika Muster');
  });

  for (const accessKey of ['', 'max-muster-access-key-0123456789a', 'max-muster-access-key-0123456789abc', 'MAX-MUSTER-ACCESS-KEY-0123456789AB']) {
    it(`findet keinen Trainer zu einem abweichenden Schlüssel (${JSON.stringify(accessKey)})`, () => {
      assert.equal(trainers.byAccessKey(accessKey), undefined);
    });
  }

  it('findet einen Trainer nur, solange er in der Konfiguration steht', () => {
    assert.equal(trainers.byId('max.muster@example.org')?.name, 'Max Muster');
    assert.equal(trainers.byId('removed@example.org'), undefined);
  });
});
