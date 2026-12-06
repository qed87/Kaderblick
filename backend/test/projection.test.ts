import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { type TeamEvent, teamEventMetadata } from '../src/domain/events.ts';
import { Projection, type ProjectionLog, type TeamEventRecord } from '../src/projections/projection.ts';
import { ReadModels } from '../src/projections/readModels.ts';

type LogEntry = { level: 'info' | 'error'; context: unknown; message: unknown };

let logs: LogEntry[];
let readModels: ReadModels;
let projection: Projection;
let commit: bigint;

function capture(level: LogEntry['level']) {
  return (context: unknown, message?: unknown) => {
    logs.push({ level, context, message });
  };
}

function record(
  streamId: string,
  revision: bigint,
  event: { type: string; data: unknown },
  metadata: unknown = teamEventMetadata,
): TeamEventRecord {
  commit += 1n;
  return {
    streamId,
    type: event.type,
    data: event.data,
    metadata,
    revision,
    recordedAt: new Date('2026-09-07T10:00:00Z'),
    position: { commit, prepare: commit },
  };
}

const created = (teamId: number): TeamEvent => ({
  type: 'TeamCreated',
  data: { teamId, name: 'U19', season: '2026_27', tier: null },
});
const renamed = (name: string): TeamEvent => ({ type: 'TeamRenamed', data: { name } });

beforeEach(() => {
  logs = [];
  commit = 0n;
  readModels = new ReadModels();
  const log: ProjectionLog = { info: capture('info'), error: capture('error') };
  projection = new Projection(readModels, log);
});

describe('Projection', () => {
  it('übernimmt gültige Events und merkt sich Revision und Position', () => {
    projection.handle(record('team-7', 0n, created(7)));
    projection.handle(record('team-7', 1n, renamed('U19 II')));

    assert.equal(readModels.teamSummary(7)?.name, 'U19 II');
    assert.equal(readModels.revision(7), 1n);
    assert.deepEqual(projection.position, { commit: 2n, prepare: 2n });
  });

  it('überspringt ein Event, das nicht zu seinem Schema passt, und protokolliert es ohne seine Daten', () => {
    projection.handle(record('team-7', 0n, created(7)));
    projection.handle(record('team-7', 1n, { type: 'TeamRenamed', data: { name: 42, secret: 'Max Muster' } }));
    projection.handle(record('team-7', 2n, { type: 'TeamPainted', data: { color: 'Max Muster' } }));

    assert.equal(readModels.teamSummary(7)?.name, 'U19');
    assert.equal(readModels.revision(7), 0n);
    assert.deepEqual(projection.position, { commit: 3n, prepare: 3n }, 'die Position geht trotzdem weiter');
    assert.deepEqual(
      logs.filter((entry) => entry.level === 'error').map((entry) => entry.context),
      [
        { streamId: 'team-7', revision: '1', eventType: 'TeamRenamed' },
        { streamId: 'team-7', revision: '2', eventType: 'TeamPainted' },
      ],
    );
    assert.doesNotMatch(JSON.stringify(logs), /Max Muster|42/);
  });

  it('überspringt ein Event mit unbekannter Version', () => {
    projection.handle(record('team-7', 0n, created(7)));
    projection.handle(record('team-7', 1n, renamed('U19 II'), { version: 2 }));

    assert.equal(readModels.teamSummary(7)?.name, 'U19');
    assert.deepEqual(
      logs.filter((entry) => entry.level === 'error').map((entry) => entry.context),
      [{ streamId: 'team-7', revision: '1', eventType: 'TeamRenamed' }],
    );
  });

  it('überspringt Streams, die nur dem Präfix nach Team-Streams sind', () => {
    projection.handle(record('team-abc', 0n, created(7)));
    projection.handle(record('team-0', 0n, created(0)));

    assert.equal(readModels.activeTeams().length, 0);
    assert.equal(logs.filter((entry) => entry.level === 'error').length, 2);
  });

  it('übergeht Systemevents wie nach einem Tombstone ohne Fehler', () => {
    projection.handle(record('team-7', 0n, created(7)));
    projection.handle(record('team-7', 1n, { type: '$streamDeleted', data: {} }));

    assert.equal(readModels.revision(7), 0n);
    assert.deepEqual(logs, []);
  });

  it('ist erst bereit, wenn die Subscription aufgeholt hat, und bleibt es', () => {
    assert.equal(projection.ready, false);
    projection.markCaughtUp();
    projection.markCaughtUp();

    assert.equal(projection.ready, true);
    assert.equal(logs.filter((entry) => entry.level === 'info').length, 1);
  });
});

describe('waitForRevision', () => {
  it('meldet sofort, wenn die Revision schon verarbeitet ist', async () => {
    projection.handle(record('team-7', 0n, created(7)));
    projection.handle(record('team-7', 1n, renamed('U19 II')));

    assert.equal(await projection.waitForRevision(7, 0n), true);
  });

  it('meldet, sobald die Revision verarbeitet ist; andere Teams lösen nichts aus', async () => {
    projection.handle(record('team-7', 0n, created(7)));
    const waiting = projection.waitForRevision(7, 1n);
    let settled = false;
    void waiting.then(() => (settled = true));

    projection.handle(record('team-8', 0n, created(8)));
    projection.handle(record('team-8', 1n, renamed('U17')));
    await Promise.resolve();
    assert.equal(settled, false);

    projection.handle(record('team-7', 1n, renamed('U19 II')));
    assert.equal(await waiting, true);
  });

  it('wartet auch auf das erste Event eines neuen Teams', async () => {
    const waiting = projection.waitForRevision(9, 0n);
    projection.handle(record('team-9', 0n, created(9)));

    assert.equal(await waiting, true);
  });

  it('gibt nach der Höchstdauer auf', async () => {
    projection.handle(record('team-7', 0n, created(7)));

    assert.equal(await projection.waitForRevision(7, 1n, 20), false);
  });
});
