import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import Fastify, { type FastifyInstance } from 'fastify';
import errorHandler from '../src/plugins/errorHandler.ts';
import { replyNotModified, revisionTag, sendTeamError, setWritten, teamProblem } from '../src/routes/teamResponses.ts';
import type { TeamWriteError } from '../src/services/teamService.ts';

describe('ETag und 304 für lesende Team-Endpunkte', () => {
  let fastify: FastifyInstance;

  before(async () => {
    fastify = Fastify({ logger: false });
    fastify.get('/team', (request, reply) => {
      if (replyNotModified(request, reply, revisionTag(42n))) return reply;
      return { name: 'U19' };
    });
    await fastify.ready();
  });

  after(() => fastify.close());

  it('liefert die Revision als ETag in Anführungszeichen', async () => {
    const response = await fastify.inject({ method: 'GET', url: '/team' });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers.etag, '"42"');
    assert.deepEqual(response.json(), { name: 'U19' });
  });

  for (const ifNoneMatch of ['"42"', 'W/"42"', '"41", "42"', '*']) {
    it(`antwortet bei unverändertem Stand mit 304 ohne Body (If-None-Match: ${ifNoneMatch})`, async () => {
      const response = await fastify.inject({ method: 'GET', url: '/team', headers: { 'if-none-match': ifNoneMatch } });
      assert.equal(response.statusCode, 304);
      assert.equal(response.headers.etag, '"42"');
      assert.equal(response.body, '');
    });
  }

  it('liefert bei neuerem Stand die Daten', async () => {
    const response = await fastify.inject({ method: 'GET', url: '/team', headers: { 'if-none-match': '"41"' } });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { name: 'U19' });
  });
});

describe('Antwort auf Schreibvorgänge', () => {
  let fastify: FastifyInstance;

  before(async () => {
    fastify = Fastify({ logger: false });
    fastify.post<{ Querystring: { pending?: string } }>('/write', (request, reply) => {
      setWritten(reply, { revision: 43n, projectionPending: request.query.pending === 'yes' });
      return { ok: true };
    });
    await fastify.ready();
  });

  after(() => fastify.close());

  it('liefert die neue Revision als ETag', async () => {
    const response = await fastify.inject({ method: 'POST', url: '/write' });
    assert.equal(response.headers.etag, '"43"');
    assert.equal(response.headers['x-projection-pending'], undefined);
  });

  it('kennzeichnet eine noch nicht verarbeitete Revision', async () => {
    const response = await fastify.inject({ method: 'POST', url: '/write?pending=yes' });
    assert.equal(response.headers.etag, '"43"');
    assert.equal(response.headers['x-projection-pending'], 'true');
  });
});

describe('Fehler von Team-Vorgängen', () => {
  it('bildet die fachlichen Fehler auf die Statuscodes aus 5.3.9 ab', () => {
    const cases: [TeamWriteError, number][] = [
      [{ type: 'TeamDeleted' }, 404],
      [{ type: 'TeamNotFound', teamId: 7 }, 404],
      [{ type: 'StreamDeleted', teamId: 7 }, 404],
      [{ type: 'InvalidName' }, 422],
      [{ type: 'InvalidSeason' }, 422],
      [{ type: 'PlayerAlreadyInSquad', playerId: 'p' }, 409],
      [{ type: 'PlayerNotInSquad', playerId: 'p' }, 404],
      [{ type: 'PlayerInactive', playerId: 'p' }, 422],
      [{ type: 'IdAlreadyUsed', appointmentId: 'a' }, 409],
      [{ type: 'AppointmentNotFound', appointmentId: 'a' }, 404],
      [{ type: 'NotParticipating', appointmentId: 'a', playerId: 'p' }, 422],
      [{ type: 'InvalidValue', field: 'grade' }, 422],
      [{ type: 'CardAlreadyShown', appointmentId: 'a', playerId: 'p', card: 'red' }, 422],
      [{ type: 'CardNotShown', appointmentId: 'a', playerId: 'p', card: 'red' }, 422],
      [{ type: 'EditConflict', field: 'grade', currentValue: 2 }, 409],
      [{ type: 'ConcurrencyConflict', teamId: 7 }, 409],
    ];
    for (const [error, status] of cases) {
      assert.equal(teamProblem(error)?.status, status, error.type);
    }
  });

  it('nennt beim Bearbeitungskonflikt Feld und aktuellen Wert', () => {
    assert.deepEqual(teamProblem({ type: 'EditConflict', field: 'grade', currentValue: 2 }), {
      type: 'EditConflict',
      status: 409,
      title: 'Der Wert wurde inzwischen geändert.',
      detail: 'Feld grade wurde von einem anderen Trainer geändert.',
      currentValue: 2,
    });
  });

  it('meldet Fehler des Event Stores als 500 ohne Details', async () => {
    const fastify = Fastify({ logger: false });
    await fastify.register(errorHandler);
    fastify.get('/fail', (request, reply) =>
      sendTeamError(request, reply, { type: 'EventStoreError', message: 'Verbindung zu kurrentdb:2113 verloren' }),
    );
    await fastify.ready();

    const response = await fastify.inject({ method: 'GET', url: '/fail' });
    await fastify.close();

    assert.equal(response.statusCode, 500);
    assert.equal(response.json<{ type: string }>().type, 'InternalError');
    assert.doesNotMatch(response.body, /kurrentdb/);
  });
});
