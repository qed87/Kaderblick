import assert from 'node:assert/strict';
import { type DataTable, Then, When } from '@cucumber/cucumber';
import type { KaderblickWorld } from '../support/world.ts';

const playerInTeam = (teamId: string, playerId: string) => `/api/v1/teams/${teamId}/squad/${playerId}`;

function cell(column: string, value: string): unknown {
  if (value === '') return null;
  if (column === 'shirtNumber') return Number(value);
  if (column === 'active' || column === 'hasPhoto') return value === 'true';
  return value;
}

When(
  /^(?:the trainer|the visitor) changes the field "([^"]+)" of player "([^"]+)" in team (\d+) from (.+?) to (.+)$/,
  async function (this: KaderblickWorld, field: string, playerId: string, teamId: string, previous: string, value: string) {
    await this.request('PATCH', playerInTeam(teamId, playerId), {
      field,
      value: JSON.parse(value) as unknown,
      previous: JSON.parse(previous) as unknown,
    });
  },
);

When(
  /^the trainer sends the squad change (.+) for player "([^"]+)" in team (\d+)$/,
  async function (this: KaderblickWorld, body: string, playerId: string, teamId: string) {
    await this.request('PATCH', playerInTeam(teamId, playerId), JSON.parse(body) as unknown);
  },
);

Then('the squad player is:', function (this: KaderblickWorld, table: DataTable) {
  assert.equal(this.response.statusCode, 200);
  const [row] = table.hashes();
  assert.ok(row);
  const expected = Object.fromEntries(Object.entries(row).map(([column, value]) => [column, cell(column, value)]));
  const actual = this.response.json<Record<string, unknown>>();
  assert.deepEqual(
    Object.fromEntries(Object.keys(row).map((column) => [column, actual[column]])),
    expected,
  );
});
