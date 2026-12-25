import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { errAsync, type ResultAsync } from 'neverthrow';
import { Team } from '../src/domain/team.ts';
import { ReadModels } from '../src/projections/readModels.ts';
import type { FileStore } from '../src/repositories/fileStore.ts';
import { parseImagePair } from '../src/repositories/jpeg.ts';
import { PlayerFiles } from '../src/repositories/playerFiles.ts';
import type { Revision, TeamRepositoryError } from '../src/repositories/teamRepository.ts';
import type { TeamId } from '../src/schemas/ids.ts';
import { PlayerService } from '../src/services/playerService.ts';
import { FailingFileStore } from './helpers/failingFileStore.ts';
import { InMemoryFileStore } from './helpers/inMemoryFileStore.ts';
import { InMemoryTeamRepository } from './helpers/inMemoryTeamRepository.ts';

const PLAYER = '22222222-2222-4222-8222-222222222222';
const PROFILE = { firstName: 'Lena', lastName: 'Brandt', birthDate: '2012-01-01', strongFoot: null };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const PHOTO = parseImagePair(JPEG, JPEG)._unsafeUnwrap();

/** Speichern scheitert dauerhaft (`brokenTeam`) oder die nächsten Male mit einem Konflikt. */
class UnreliableRepository extends InMemoryTeamRepository {
  brokenTeam: TeamId | undefined;
  conflicts = 0;

  override save(teamId: TeamId, team: Team, expectedRevision: Revision | null): ResultAsync<Revision, TeamRepositoryError> {
    if (teamId === this.brokenTeam) return errAsync({ type: 'ConcurrencyConflict', teamId });
    if (this.conflicts > 0) {
      this.conflicts -= 1;
      return errAsync({ type: 'ConcurrencyConflict', teamId });
    }
    return super.save(teamId, team, expectedRevision);
  }
}

/** Der Spieler ist im Kader der Teams 1, 2 und 3; `noted` sammelt die Teams mit `PlayerProfileChanged`. */
async function fixture(store: FileStore = new InMemoryFileStore()) {
  const readModels = new ReadModels();
  const noted: TeamId[] = [];
  const repository = new UnreliableRepository((teamId, event, revision) => {
    readModels.apply({ teamId, revision, recordedAt: new Date(), event });
    if (event.type === 'PlayerProfileChanged') noted.push(teamId);
  });
  for (const teamId of [1, 2, 3]) {
    const team = Team.create({ teamId, name: `U${teamId}`, season: '2026_27', tier: null })._unsafeUnwrap();
    team.addPlayer({ playerId: PLAYER })._unsafeUnwrap();
    (await repository.save(teamId, team, null))._unsafeUnwrap();
  }
  const files = new PlayerFiles(store);
  const logged: unknown[] = [];
  const service = new PlayerService({
    repository,
    readModels,
    waitForRevision: async (teamId) => teamId !== 2,
    playerFiles: files,
    log: { error: (details: unknown) => logged.push(details) },
  });
  return { repository, noted, files, logged, service };
}

describe('Profiländerung in mehreren Teams', () => {
  it('vermerkt die Änderung in den übrigen Teams, wenn ein Team nicht gespeichert werden kann', async () => {
    const { repository, noted, files, logged, service } = await fixture();
    (await files.writeProfile(PLAYER, PROFILE))._unsafeUnwrap();
    repository.brokenTeam = 2;

    const changed = await service.changeProfile(PLAYER, { field: 'firstName', value: 'Helena', previous: 'Lena' });

    assert.equal(changed._unsafeUnwrap().player.firstName, 'Helena');
    assert.deepEqual(noted, [1, 3]);
    assert.deepEqual(logged, [{ error: { type: 'ConcurrencyConflict', teamId: 2 }, teamId: 2, playerId: PLAYER }]);
  });

  it('wiederholt das Speichern nach einem Konflikt einmal', async () => {
    const { repository, noted, files, logged, service } = await fixture();
    (await files.writeProfile(PLAYER, PROFILE))._unsafeUnwrap();
    repository.conflicts = 1;

    (await service.changeProfile(PLAYER, { field: 'strongFoot', value: 'left', previous: null }))._unsafeUnwrap();

    assert.deepEqual(noted, [1, 2, 3]);
    assert.deepEqual(logged, []);
  });

  it('meldet, wenn die Read-Models eines Teams noch nachlaufen', async () => {
    const { files, service } = await fixture();
    (await files.writeProfile(PLAYER, PROFILE))._unsafeUnwrap();
    const changed = await service.changeProfile(PLAYER, { field: 'firstName', value: 'Helena', previous: 'Lena' });
    assert.equal(changed._unsafeUnwrap().projectionPending, true);
  });

  it('verliert keine von zwei gleichzeitigen Änderungen verschiedener Felder', async () => {
    const { files, service } = await fixture();
    (await files.writeProfile(PLAYER, PROFILE))._unsafeUnwrap();

    const results = await Promise.all([
      service.changeProfile(PLAYER, { field: 'firstName', value: 'Helena', previous: 'Lena' }),
      service.changeProfile(PLAYER, { field: 'strongFoot', value: 'left', previous: null }),
    ]);

    for (const result of results) result._unsafeUnwrap();
    const saved = (await files.readProfile(PLAYER))._unsafeUnwrap();
    assert.deepEqual(saved, { ...PROFILE, firstName: 'Helena', strongFoot: 'left' });
  });
});

describe('Dateifehler', () => {
  it('schreibt kein Event, wenn das Foto nicht gelöscht werden kann', async () => {
    const { noted, files, service } = await fixture(new FailingFileStore('remove'));
    (await files.writePhoto(PLAYER, PHOTO))._unsafeUnwrap();
    assert.equal((await service.removePhoto(PLAYER))._unsafeUnwrapErr().type, 'FileStoreError');
    assert.deepEqual(noted, []);
  });
});
