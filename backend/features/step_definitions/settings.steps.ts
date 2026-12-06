import assert from 'node:assert/strict';
import { type DataTable, Given, Then, When } from '@cucumber/cucumber';
import { type TrainerSettings, TrainerSettingsFiles } from '../../src/repositories/trainerSettings.ts';
import { teamEventSchema } from '../../src/domain/events.ts';
import type { KaderblickWorld } from '../support/world.ts';

function settingsFiles(world: KaderblickWorld): TrainerSettingsFiles {
  return new TrainerSettingsFiles(world.files);
}

function teamIdOrNull(value: string): number | null {
  return value === 'null' ? null : Number(value);
}

function settingsFrom(table: DataTable): TrainerSettings {
  const [row] = table.hashes();
  assert.ok(row);
  return {
    activeTeamId: teamIdOrNull(row.activeTeamId ?? ''),
    trainingDuration: Number(row.trainingDuration),
    theme: row.theme as TrainerSettings['theme'],
  };
}

async function storedSettings(world: KaderblickWorld, trainerId: string): Promise<TrainerSettings> {
  return (await settingsFiles(world).read(trainerId))._unsafeUnwrap();
}

Given('the teams:', function (this: KaderblickWorld, table: DataTable) {
  for (const row of table.hashes()) {
    const teamId = Number(row.teamId);
    this.teamEvents.record(
      teamId,
      teamEventSchema.parse({ type: 'TeamCreated', data: { teamId, name: row.name, season: row.season, tier: null } }),
    );
  }
});

Given('team {int} has been deleted', function (this: KaderblickWorld, teamId: number) {
  this.teamEvents.record(teamId, teamEventSchema.parse({ type: 'TeamDeleted', data: {} }));
});

Given(
  'the stored settings of {string} are:',
  async function (this: KaderblickWorld, trainerId: string, table: DataTable) {
    (await settingsFiles(this).write(trainerId, settingsFrom(table)))._unsafeUnwrap();
  },
);

When('the trainer reads their settings', async function (this: KaderblickWorld) {
  await this.request('GET', '/api/v1/me/settings');
});

When('the visitor reads the settings', async function (this: KaderblickWorld) {
  await this.request('GET', '/api/v1/me/settings');
});

When(/^the trainer changes the setting "([^"]+)" to (.+)$/, async function (this: KaderblickWorld, field: string, value: string) {
  await this.request('PATCH', '/api/v1/me/settings', { field, value: JSON.parse(value) as unknown });
});

When(/^the trainer sends the settings change (.+)$/, async function (this: KaderblickWorld, body: string) {
  await this.request('PATCH', '/api/v1/me/settings', JSON.parse(body) as unknown);
});

Then('the settings are:', function (this: KaderblickWorld, table: DataTable) {
  assert.equal(this.response.statusCode, 200);
  assert.deepEqual(this.response.json(), settingsFrom(table));
});

Then('the active team is {int}', function (this: KaderblickWorld, teamId: number) {
  assert.equal(this.response.json<TrainerSettings>().activeTeamId, teamId);
});

Then('the active team is null', function (this: KaderblickWorld) {
  assert.equal(this.response.json<TrainerSettings>().activeTeamId, null);
});

Then(
  'the stored active team of {string} is {int}',
  async function (this: KaderblickWorld, trainerId: string, teamId: number) {
    assert.equal((await storedSettings(this, trainerId)).activeTeamId, teamId);
  },
);

Then(
  'the stored settings of {string} are the same',
  async function (this: KaderblickWorld, trainerId: string) {
    assert.deepEqual(await storedSettings(this, trainerId), this.response.json());
  },
);

Then(
  'the stored settings of {string} remain:',
  async function (this: KaderblickWorld, trainerId: string, table: DataTable) {
    assert.deepEqual(await storedSettings(this, trainerId), settingsFrom(table));
  },
);
