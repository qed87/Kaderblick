import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { teamEventMetadata } from '../src/domain/events.ts';
import type { GlobalPosition } from '../src/projections/projection.ts';
import { RESUBSCRIBE_DELAY_MS } from '../src/plugins/readModels.ts';
import type { SubscribeToTeamEvents, TeamEventHandlers } from '../src/repositories/kurrentTeamEventSubscriber.ts';
import { buildTestApp } from './helpers/app.ts';

/** Quelle von Team-Events, die der Test von außen steuert. */
class ControlledEvents {
  readonly subscriptions: { from: GlobalPosition | undefined; handlers: TeamEventHandlers; stopped: boolean }[] = [];

  readonly subscribe: SubscribeToTeamEvents = (from, handlers) => {
    const subscription = { from, handlers, stopped: false };
    this.subscriptions.push(subscription);
    return {
      stop: async () => {
        subscription.stopped = true;
      },
    };
  };

  get current(): TeamEventHandlers {
    const last = this.subscriptions.at(-1);
    assert.ok(last, 'keine Subscription gestartet');
    return last.handlers;
  }
}

let fastify: FastifyInstance | undefined;

afterEach(async () => {
  await fastify?.close();
  fastify = undefined;
});

describe('Bereitschaft', () => {
  it('meldet 503 über /health und für fachliche Anfragen, bis die Read-Models aufgebaut sind', async () => {
    const events = new ControlledEvents();
    fastify = await buildTestApp({ subscribeToTeamEvents: events.subscribe });

    const health = await fastify.inject({ method: 'GET', url: '/api/v1/health' });
    assert.equal(health.statusCode, 503);
    assert.equal(health.headers['content-type'], 'application/problem+json; charset=utf-8');
    assert.equal(health.json<{ type: string }>().type, 'NotReady');
    assert.equal((await fastify.inject({ method: 'GET', url: '/api/v1/teams' })).statusCode, 503);
    assert.equal((await fastify.inject({ method: 'GET', url: '/api/v1/version' })).statusCode, 200);

    events.current.onCaughtUp();

    const ready = await fastify.inject({ method: 'GET', url: '/api/v1/health' });
    assert.equal(ready.statusCode, 200);
    assert.deepEqual(ready.json(), { status: 'ready' });
    // Danach antwortet die Route selbst: ohne Sitzung mit 401.
    assert.equal((await fastify.inject({ method: 'GET', url: '/api/v1/teams' })).statusCode, 401);
  });

  it('setzt nach einem Abbruch an der zuletzt verarbeiteten Position fort und bleibt bereit', async (t) => {
    const events = new ControlledEvents();
    fastify = await buildTestApp({ subscribeToTeamEvents: events.subscribe });
    t.mock.timers.enable({ apis: ['setTimeout'] });

    assert.equal(events.subscriptions[0]?.from, undefined, 'beim Start von Anfang an');
    events.current.onEvent({
      streamId: 'team-7',
      type: 'TeamCreated',
      data: { teamId: 7, name: 'U19', season: '2026_27', tier: null },
      metadata: teamEventMetadata,
      revision: 0n,
      recordedAt: new Date(),
      position: { commit: 42n, prepare: 42n },
    });
    events.current.onCaughtUp();
    events.current.onError(new Error('Verbindung verloren'));

    assert.equal(events.subscriptions.length, 1, 'nicht sofort');
    t.mock.timers.tick(RESUBSCRIBE_DELAY_MS);
    assert.equal(events.subscriptions.length, 2);
    assert.deepEqual(events.subscriptions[1]?.from, { commit: 42n, prepare: 42n });
    assert.equal(fastify.projection.ready, true);
    assert.equal(fastify.readModels.teamSummary(7)?.name, 'U19');
  });

  it('beendet die Subscription beim Schließen und startet danach keine neue', async (t) => {
    const events = new ControlledEvents();
    const app = await buildTestApp({ subscribeToTeamEvents: events.subscribe });
    t.mock.timers.enable({ apis: ['setTimeout'] });

    await app.close();
    events.current.onError(new Error('beim Schließen'));
    t.mock.timers.tick(RESUBSCRIBE_DELAY_MS);

    assert.equal(events.subscriptions.length, 1);
    assert.equal(events.subscriptions[0]?.stopped, true);
  });
});
