import assert from 'node:assert/strict';
import { type DataTable, Then, When } from '@cucumber/cucumber';
import type { KaderblickWorld } from '../support/world.ts';

const STATISTICS = (teamId: number) => `/api/v1/teams/${teamId}/statistics`;

When('the trainer requests the statistics of team {int}', async function (this: KaderblickWorld, teamId: number) {
  await this.request('GET', STATISTICS(teamId));
});

When(
  'the trainer requests the statistics of team {int} from {string} to {string}',
  async function (this: KaderblickWorld, teamId: number, from: string, to: string) {
    await this.request('GET', `${STATISTICS(teamId)}?from=${from}&to=${to}`);
  },
);

Then('the team balance is:', function (this: KaderblickWorld, table: DataTable) {
  const [row] = table.hashes();
  assert.ok(row);
  const expected = {
    matches: Number(row.matches),
    wins: Number(row.wins),
    draws: Number(row.draws),
    losses: Number(row.losses),
    goalsFor: Number(row.goalsFor),
    goalsAgainst: Number(row.goalsAgainst),
    goalDifference: Number(row.goalDifference),
  };
  const actual = (this.response.json() as { teamBalance: Record<string, unknown> }).teamBalance;
  assert.deepEqual(
    {
      matches: actual.matches,
      wins: actual.wins,
      draws: actual.draws,
      losses: actual.losses,
      goalsFor: actual.goalsFor,
      goalsAgainst: actual.goalsAgainst,
      goalDifference: actual.goalDifference,
    },
    expected,
  );
});

Then('the team balance matches is {int}', function (this: KaderblickWorld, matches: number) {
  const actual = (this.response.json() as { teamBalance: { matches: number } }).teamBalance.matches;
  assert.equal(actual, matches);
});
