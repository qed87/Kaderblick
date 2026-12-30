import assert from 'node:assert/strict';
import { type DataTable, Given, Then, When } from '@cucumber/cucumber';
import type { Result } from 'neverthrow';
import { currentReadModels } from '../../src/projections/currentReadModels.ts';
import { AppointmentFiles } from '../../src/repositories/appointmentFiles.ts';
import { PlayerFiles } from '../../src/repositories/playerFiles.ts';
import { TeamFiles } from '../../src/repositories/teamFiles.ts';
import { parseExportFile } from '../../src/schemas/exportFile.ts';
import { type ImportedTeam, type ImportIncomplete, type ImportRejected, ImportService } from '../../src/services/importService.ts';
import { exportFile } from '../../test/helpers/exportFile.ts';
import type { KaderblickWorld } from '../support/world.ts';

type ImportResult = Result<ImportedTeam[], ImportRejected | ImportIncomplete>;
const results = new WeakMap<KaderblickWorld, ImportResult>();

function resultOf(world: KaderblickWorld): ImportResult {
  const result = results.get(world);
  if (!result) throw new Error('Es wurde noch nichts importiert.');
  return result;
}

/** Wie `cli/import.ts`, aber mit Teams und Dateien des Szenarios. */
async function importFile(world: KaderblickWorld): Promise<ImportResult> {
  const silent = { info: () => undefined, error: () => undefined };
  const overview = (await currentReadModels(world.teamEvents.subscribe, silent))._unsafeUnwrap();
  const service = new ImportService({
    repository: world.teamRepository,
    overview,
    teamFiles: new TeamFiles(world.files),
    playerFiles: new PlayerFiles(world.files),
    appointmentFiles: new AppointmentFiles(world.files),
  });
  const result = await service.importTeams(parseExportFile(exportFile())._unsafeUnwrap().teams);
  results.set(world, result);
  return result;
}

Given('the operator has imported the export file', async function (this: KaderblickWorld) {
  assert.ok((await importFile(this)).isOk());
});

When('the operator imports the export file', async function (this: KaderblickWorld) {
  await importFile(this);
});

When('the trainer opens the imported match against {string}', async function (this: KaderblickWorld, opponent: string) {
  const list = await this.request('GET', '/api/v1/teams/1/matches');
  const matches = list.json<{ appointmentId: string; opponent: string }[]>();
  const match = matches.find((entry) => entry.opponent === opponent);
  assert.ok(match);
  await this.request('GET', `/api/v1/teams/1/matches/${match.appointmentId}`);
});

Then('the import is rejected because the team already exists', function (this: KaderblickWorld) {
  assert.deepEqual(resultOf(this)._unsafeUnwrapErr(), { type: 'DuplicateTeam', oldTeamId: 't1' });
});

Then('the import has created team {int}', function (this: KaderblickWorld, teamId: number) {
  assert.deepEqual(resultOf(this)._unsafeUnwrap().map((team) => team.teamId), [teamId]);
});

Then(
  'the imported team is {string} in season {string} with the coaches {string}',
  function (this: KaderblickWorld, name: string, season: string, coaches: string) {
    const team = this.response.json<Record<string, unknown>>();
    assert.deepEqual([team.name, team.season, team.coaches, team.hasCrest], [name, season, coaches, true]);
  },
);

Then('the imported crest is stored as original and cropped image', async function (this: KaderblickWorld) {
  const files = new TeamFiles(this.files);
  const original = (await files.readCrest(1, 'original'))._unsafeUnwrap();
  assert.ok(original);
  assert.deepEqual((await files.readCrest(1, 'cropped'))._unsafeUnwrap(), original);
});

Then(
  'the imported match ended {int} to {int} with the notes {string}',
  function (this: KaderblickWorld, goalsFor: number, goalsAgainst: number, notes: string) {
    const match = this.response.json<Record<string, unknown>>();
    assert.deepEqual([match.goalsFor, match.goalsAgainst, match.notes], [goalsFor, goalsAgainst, notes]);
  },
);

Then('the imported ratings are:', function (this: KaderblickWorld, table: DataTable) {
  const { ratings } = this.response.json<{ ratings: Record<string, string | number | null>[] }>();
  const columns = table.raw()[0] ?? [];
  const actual = ratings.map((rating) => columns.map((column) => String(rating[column] ?? '')));
  assert.deepEqual(actual.sort(), table.rows());
});
