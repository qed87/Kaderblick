import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { SESSION_COOKIE } from '../src/plugins/authentication.ts';
import type { FileStore } from '../src/repositories/fileStore.ts';
import { buildTestApp, testConfig } from './helpers/app.ts';
import { FailingFileStore } from './helpers/failingFileStore.ts';
import { InMemoryFileStore } from './helpers/inMemoryFileStore.ts';
import { InMemoryTeamRepository } from './helpers/inMemoryTeamRepository.ts';
import { ScenarioTeamEvents } from './helpers/scenarioTeamEvents.ts';

const BOUNDARY = 'kaderblick-test';

let fastify: FastifyInstance | undefined;

afterEach(async () => {
  await fastify?.close();
  fastify = undefined;
});

/** App, deren Read-Models jedes gespeicherte Event sofort sehen, mit angemeldetem Trainer. */
async function loggedIn(fileStore: FileStore = new InMemoryFileStore()) {
  const events = new ScenarioTeamEvents();
  const teamRepository = new InMemoryTeamRepository((teamId, event) => {
    events.record(teamId, event);
  });
  const app = await buildTestApp({ subscribeToTeamEvents: events.subscribe, teamRepository, fileStore });
  fastify = app;
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/session',
    payload: { accessKey: testConfig.trainers[0]?.accessKey },
  });
  const cookies = { [SESSION_COOKIE]: login.cookies.find((cookie) => cookie.name === SESSION_COOKIE)?.value ?? '' };
  return { app, cookies };
}

function newTeamRequest(data: string) {
  return {
    method: 'POST' as const,
    url: '/api/v1/teams',
    headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
    payload: `--${BOUNDARY}\r\nContent-Disposition: form-data; name="data"\r\n\r\n${data}\r\n--${BOUNDARY}--\r\n`,
  };
}

describe('POST /teams', () => {
  it('legt das Team an und nennt die Teile, die nicht gespeichert werden konnten', async () => {
    const { app, cookies } = await loggedIn(new FailingFileStore('write'));

    const created = await app.inject({
      ...newTeamRequest(JSON.stringify({ name: 'U19', season: '2026_27', coaches: 'Max Muster' })),
      cookies,
    });

    assert.equal(created.statusCode, 201);
    assert.deepEqual(created.json(), { teamId: 1, warnings: ['coaches', 'activeTeam'] });
    assert.equal(created.headers.location, '/api/v1/teams/1');
    assert.equal(created.headers.etag, '"0"');
    const read = await app.inject({ method: 'GET', url: '/api/v1/teams/1', cookies });
    assert.equal(read.statusCode, 200);
    assert.equal(read.json<{ coaches: string | null }>().coaches, null);
  });

  it('lehnt einen Teil data ohne gültiges JSON mit 400 ab', async () => {
    const { app, cookies } = await loggedIn();

    const response = await app.inject({ ...newTeamRequest('{"name": "U19",'), cookies });

    assert.equal(response.statusCode, 400);
    assert.equal(response.json<{ type: string }>().type, 'ValidationError');
  });
});

describe('Teams über die API', () => {
  it('melden einen Fehler der Ablage als 500 ohne Details', async () => {
    const { app, cookies } = await loggedIn(new FailingFileStore('read'));
    const created = await app.inject({ ...newTeamRequest(JSON.stringify({ name: 'U19', season: '2026_27' })), cookies });
    assert.equal(created.statusCode, 201);

    const response = await app.inject({ method: 'GET', url: '/api/v1/teams/1', cookies });

    assert.equal(response.statusCode, 500);
    assert.equal(response.json<{ type: string }>().type, 'InternalError');
    assert.doesNotMatch(response.body, /EIO/);
  });
});
