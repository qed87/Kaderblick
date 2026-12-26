import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { KurrentDBClient } from '@kurrent/kurrentdb-client';
import { Team } from '../../src/domain/team.ts';
import { Projection, type ProjectionLog } from '../../src/projections/projection.ts';
import { ReadModels } from '../../src/projections/readModels.ts';
import { kurrentTeamEventSubscriber, type TeamEventSubscription } from '../../src/repositories/kurrentTeamEventSubscriber.ts';
import { KurrentTeamRepository } from '../../src/repositories/kurrentTeamRepository.ts';
import { teamStreamName } from '../../src/repositories/teamRepository.ts';

// Läuft gegen eine echte KurrentDB, lokal aus compose.dev.yaml: `npm run test:integration`.
const url = process.env.KADERBLICK_KURRENTDB_URL ?? 'kurrentdb://localhost:2113?tls=false';

/** Eigene Nummern, damit Läufe gegen dieselbe KurrentDB sich nicht stören. */
const teamId = 1_000_000_000 + (Date.now() % 1_000_000_000);

describe('Subscription auf Team-Events', () => {
  const client = KurrentDBClient.connectionString(url);
  const repository = new KurrentTeamRepository(client);
  const readModels = new ReadModels();
  const errors: { streamId?: string }[] = [];
  const log: ProjectionLog = { info: () => {}, error: (context: { streamId?: string }) => errors.push(context) };
  const projection = new Projection(readModels, log);
  let subscription: TeamEventSubscription;

  before(async () => {
    const team = Team.create({ teamId, name: 'U19', season: '2026_27', tier: null })._unsafeUnwrap();
    (await repository.save(teamId, team, null))._unsafeUnwrap();

    const caughtUp = new Promise<void>((resolve, reject) => {
      subscription = kurrentTeamEventSubscriber(client)(undefined, {
        onEvent: (record) => {
          projection.handle(record);
        },
        onCaughtUp: () => {
          projection.markCaughtUp();
          resolve();
        },
        onError: reject,
      });
    });
    await caughtUp;
  });

  after(async () => {
    await subscription.stop();
    await client.dispose();
  });

  it('baut beim Start auf, was schon gespeichert ist', () => {
    assert.equal(projection.ready, true);
    assert.equal(readModels.teamSummary(teamId)?.name, 'U19');
    assert.equal(readModels.revision(teamId), 0n);
  });

  it('übernimmt danach neue Events; der Schreibvorgang kann auf seine Revision warten', async () => {
    const { team, revision } = (await repository.load(teamId))._unsafeUnwrap();
    team.rename('U19 II')._unsafeUnwrap();
    const saved = (await repository.save(teamId, team, revision))._unsafeUnwrap();

    assert.equal(await projection.waitForRevision(teamId, saved), true);
    assert.equal(readModels.teamSummary(teamId)?.name, 'U19 II');
  });

  it('übergeht den Tombstone eines Team-Streams ohne Fehler', async () => {
    const otherId = teamId + 1;
    const team = Team.create({ teamId: otherId, name: 'U17', season: '2026_27', tier: null })._unsafeUnwrap();
    (await repository.save(otherId, team, null))._unsafeUnwrap();
    assert.equal(await projection.waitForRevision(otherId, 0n), true);
    await client.tombstoneStream(teamStreamName(otherId));

    // Ein späteres Event eines anderen Teams zeigt, dass der Tombstone schon verarbeitet ist.
    const { team: first, revision } = (await repository.load(teamId))._unsafeUnwrap();
    first.changeTier('Kreisliga')._unsafeUnwrap();
    const saved = (await repository.save(teamId, first, revision))._unsafeUnwrap();
    assert.equal(await projection.waitForRevision(teamId, saved), true);

    // Frühere Testläufe hinterlassen absichtlich ungültige Events; hier zählen nur die eigenen Streams.
    const ownStreams = [teamStreamName(teamId), teamStreamName(otherId)];
    assert.deepEqual(
      errors.filter((context) => ownStreams.includes(context.streamId ?? '')),
      [],
    );
  });
});
