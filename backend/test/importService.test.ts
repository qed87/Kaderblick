import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TeamEvent } from '../src/domain/events.ts';
import { currentReadModels } from '../src/projections/currentReadModels.ts';
import { AppointmentFiles } from '../src/repositories/appointmentFiles.ts';
import type { FileStore } from '../src/repositories/fileStore.ts';
import { PlayerFiles } from '../src/repositories/playerFiles.ts';
import { TeamFiles } from '../src/repositories/teamFiles.ts';
import { parseExportFile } from '../src/schemas/exportFile.ts';
import { ImportService } from '../src/services/importService.ts';
import { exportFile, type RawExportFile } from './helpers/exportFile.ts';
import { FailingFileStore } from './helpers/failingFileStore.ts';
import { InMemoryFileStore } from './helpers/inMemoryFileStore.ts';
import { InMemoryTeamRepository } from './helpers/inMemoryTeamRepository.ts';

function setup(options: { files?: FileStore; lastTeamId?: number } = {}) {
  const events: TeamEvent[] = [];
  const files = options.files ?? new InMemoryFileStore();
  const repository = new InMemoryTeamRepository((_teamId, event) => events.push(event));
  const service = new ImportService({
    repository,
    overview: { hasActiveTeamNamed: () => false, lastTeamId: () => options.lastTeamId ?? 0 },
    teamFiles: new TeamFiles(files),
    playerFiles: new PlayerFiles(files),
    appointmentFiles: new AppointmentFiles(files),
  });
  const run = (file: RawExportFile = exportFile()) => service.importTeams(parseExportFile(file)._unsafeUnwrap().teams);
  return { events, repository, run };
}

function withTwoTeams(name = 'U17'): RawExportFile {
  const file = exportFile();
  const [team] = file.db.teams;
  assert.ok(team);
  file.db.teams.push({ ...team, id: 't2', name });
  return file;
}

describe('ImportService', () => {
  it('erzeugt genau die Events der Werte, die zählen', async () => {
    const { events, run } = setup();
    assert.deepEqual((await run())._unsafeUnwrap(), [{ teamId: 1, players: 3, matches: 2, trainings: 1, ratings: 5 }]);
    assert.deepEqual(events.map((event) => event.type), [
      'TeamCreated', 'CrestUploaded', 'CoachesChanged',
      'PlayerAddedToSquad', 'PlayerAddedToSquad', 'PlayerAddedToSquad',
      'MatchScheduled', 'MatchResultRecorded', 'AppointmentNotesWritten',
      'ParticipationRecorded', 'PerformanceGraded', 'FairnessGraded', 'AttributeRated', 'AttributeRated',
      'GoalsRecorded', 'AssistsRecorded', 'CardShown', 'RatingCommentWritten',
      'ParticipationRecorded', 'PerformanceGraded', 'SavesRecorded',
      'ParticipationRecorded', 'RatingCommentWritten',
      'MatchScheduled',
      'TrainingScheduled', 'AttendanceRecorded', 'PerformanceGraded', 'AttributeRated', 'AttendanceRecorded',
      'PlayerDeactivated',
    ]);
  });

  it('schreibt keine Namen und Texte in Events', async () => {
    const { events, run } = setup();
    await run();
    assert.doesNotMatch(JSON.stringify(events), /Brandt|Lena|2008-03-01|Max Muster|Starkes Spiel|Zwei Tore/);
  });

  it('nummeriert mehrere Teams fortlaufend und überspringt gesperrte Nummern', async () => {
    const { repository, run } = setup({ lastTeamId: 4 });
    repository.tombstone(5);
    assert.deepEqual((await run(withTwoTeams()))._unsafeUnwrap().map((team) => team.teamId), [6, 7]);
  });

  it('lehnt zwei gleichnamige Teams in der Datei ab', async () => {
    const { events, run } = setup();
    assert.deepEqual((await run(withTwoTeams('U19')))._unsafeUnwrapErr(), { type: 'DuplicateTeam', oldTeamId: 't2' });
    assert.equal(events.length, 0);
  });

  it('nennt bei einem Regelverstoß die alten IDs und speichert nichts', async () => {
    const { events, run } = setup();
    const file = withTwoTeams();
    Object.assign(file.db.ratings.m1?.p2 ?? {}, { grade: 7 });
    assert.deepEqual((await run(file))._unsafeUnwrapErr(), {
      type: 'RuleViolation', oldTeamId: 't1', oldAppointmentId: 'm1', oldPlayerId: 'p2',
      error: { type: 'InvalidValue', field: 'grade' },
    });
    assert.equal(events.length, 0);
  });

  it('nennt das unvollständige Team, wenn das Schreiben scheitert', async () => {
    const { run } = setup({ files: new FailingFileStore('write') });
    assert.deepEqual((await run())._unsafeUnwrapErr(), {
      type: 'ImportIncomplete', oldTeamId: 't1', teamId: 1, imported: [],
      error: { type: 'FileStoreError', operation: 'write', code: 'ENOSPC' },
    });
  });
});

describe('currentReadModels', () => {
  it('meldet eine abgebrochene Subscription', async () => {
    const result = await currentReadModels(
      (_from, handlers) => {
        handlers.onError(new Error('nicht erreichbar'));
        return { stop: async () => {} };
      },
      { info: () => undefined, error: () => undefined },
    );
    assert.deepEqual(result._unsafeUnwrapErr(), { type: 'EventStoreError', message: 'nicht erreichbar' });
  });
});
