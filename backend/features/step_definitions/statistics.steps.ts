import assert from 'node:assert/strict';
import { type DataTable, Then, When } from '@cucumber/cucumber';
import type { KaderblickWorld } from '../support/world.ts';

const STATISTICS = (teamId: number) => `/api/v1/teams/${teamId}/statistics`;

When('the trainer requests the statistics of team {int}', async function (this: KaderblickWorld, teamId: number) {
  await this.request('GET', STATISTICS(teamId));
});

When(
  /^the trainer requests the statistics of team (\d+) from (\S+) to (\S+)$/,
  async function (this: KaderblickWorld, teamId: string, from: string, to: string) {
    await this.request('GET', `${STATISTICS(Number(teamId))}?from=${from}&to=${to}`);
  },
);

type TeamBalance = Record<string, unknown> & { matches: number };

Then('the team balance is:', function (this: KaderblickWorld, table: DataTable) {
  const [row] = table.hashes();
  assert.ok(row);
  const { teamBalance } = this.response.json<{ teamBalance: TeamBalance }>();
  const columns = Object.keys(row);
  assert.deepEqual(
    Object.fromEntries(columns.map((column) => [column, teamBalance[column]])),
    Object.fromEntries(columns.map((column) => [column, Number(row[column])])),
  );
});

Then('the team balance matches is {int}', function (this: KaderblickWorld, matches: number) {
  assert.equal(this.response.json<{ teamBalance: TeamBalance }>().teamBalance.matches, matches);
});
