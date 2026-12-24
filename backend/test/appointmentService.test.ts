import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ResultAsync } from 'neverthrow';
import { Team } from '../src/domain/team.ts';
import { ReadModels } from '../src/projections/readModels.ts';
import { AppointmentFiles } from '../src/repositories/appointmentFiles.ts';
import type { FileStore } from '../src/repositories/fileStore.ts';
import { PlayerFiles } from '../src/repositories/playerFiles.ts';
import type { Revision, TeamRepositoryError } from '../src/repositories/teamRepository.ts';
import type { TeamId } from '../src/schemas/ids.ts';
import { MatchService } from '../src/services/matchService.ts';
import { SquadService } from '../src/services/squadService.ts';
import { FailingFileStore } from './helpers/failingFileStore.ts';
import { InMemoryFileStore } from './helpers/inMemoryFileStore.ts';
import { InMemoryTeamRepository } from './helpers/inMemoryTeamRepository.ts';

const MATCH = '11111111-1111-4111-8111-111111111111';
const PLAYER = '22222222-2222-4222-8222-222222222222';

/** Lässt vor dem nächsten Speichern einmal einen anderen Trainer dazwischenschreiben. */
class InterruptibleRepository extends InMemoryTeamRepository {
  interrupt = false;

  override save(teamId: TeamId, team: Team, expectedRevision: Revision | null): ResultAsync<Revision, TeamRepositoryError> {
    if (this.interrupt) {
      this.interrupt = false;
      this.appendRaw(teamId, 'TierChanged', { tier: 'Kreisliga' });
    }
    return super.save(teamId, team, expectedRevision);
  }
}

async function fixture(store: FileStore = new InMemoryFileStore()) {
  const readModels = new ReadModels();
  const repository = new InterruptibleRepository((teamId, event, revision) => {
    readModels.apply({ teamId, revision, recordedAt: new Date(), event });
  });
  const team = Team.create({ teamId: 1, name: 'U19', season: '2026_27', tier: null })._unsafeUnwrap();
  team.addPlayer({ playerId: PLAYER })._unsafeUnwrap();
  team.scheduleMatch({ matchId: MATCH, date: '2026-09-01' })._unsafeUnwrap();
  (await repository.save(1, team, null))._unsafeUnwrap();

  const logged: unknown[] = [];
  const dependencies = {
    repository,
    readModels,
    waitForRevision: async () => true,
    appointmentFiles: new AppointmentFiles(store),
    playerFiles: new PlayerFiles(store),
    log: { error: (details: unknown) => logged.push(details) },
  };
  return { repository, readModels, logged, matches: new MatchService(dependencies), squad: new SquadService(dependencies) };
}

describe('Texte zu Terminen', () => {
  it('speichert die Notiz auch, wenn ein anderer Trainer dazwischen gespeichert hat', async () => {
    const { repository, matches } = await fixture();
    repository.interrupt = true;
    (await matches.change(1, MATCH, { field: 'notes', value: 'Regen', previous: null }))._unsafeUnwrap();

    const { team } = (await repository.load(1))._unsafeUnwrap();
    team.removeAppointmentNotes(MATCH)._unsafeUnwrap();
    assert.equal(team.pendingEvents.length, 1, 'das Event AppointmentNotesWritten ist gespeichert');
  });

  it('erzeugt kein Event, wenn der Text gleich bleibt', async () => {
    const { matches } = await fixture();
    const first = (await matches.change(1, MATCH, { field: 'notes', value: 'Regen', previous: null }))._unsafeUnwrap();
    const second = (await matches.change(1, MATCH, { field: 'notes', value: 'Regen', previous: 'Regen' }))._unsafeUnwrap();
    assert.equal(second.revision, first.revision);
  });
});

describe('Dateien lassen sich nach dem Event nicht löschen', () => {
  it('meldet den gelöschten Termin trotzdem als Erfolg und protokolliert nur IDs', async () => {
    const { matches, logged } = await fixture(new FailingFileStore('remove'));
    assert.ok((await matches.delete(1, MATCH)).isOk());
    assert.deepEqual(logged, [
      { error: { type: 'FileStoreError', operation: 'remove', code: 'EACCES' }, teamId: 1, appointmentId: MATCH },
    ]);
  });

  it('meldet den entfernten Spieler trotzdem als Erfolg', async () => {
    const { squad, logged } = await fixture(new FailingFileStore('remove'));
    assert.ok((await squad.removeFromSquad(1, PLAYER)).isOk());
    assert.equal(logged.length, 1);
  });
});
