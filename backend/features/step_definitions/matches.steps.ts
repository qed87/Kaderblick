import assert from 'node:assert/strict';
import { type DataTable, Given, Then, When } from '@cucumber/cucumber';
import { competitionSchema, venueSchema } from '../../src/schemas/fieldValues.ts';
import type { KaderblickWorld } from '../support/world.ts';

const MATCHES = (teamId: number | string) => `/api/v1/teams/${teamId}/matches`;

const NUMBER_COLUMNS = new Set(['matchday', 'goalsFor', 'goalsAgainst']);

function cell(column: string, value: string): string | number | null {
  if (value === '') return null;
  return NUMBER_COLUMNS.has(column) ? Number(value) : value;
}

/** Wandelt eine Tabellenzeile in Werte um und liefert dazu dieselben Felder aus der Antwort. */
function compare(row: Record<string, string>, actual: Record<string, unknown>) {
  const columns = Object.keys(row);
  return {
    expected: Object.fromEntries(columns.map((column) => [column, cell(column, row[column] ?? '')])),
    actual: Object.fromEntries(columns.map((column) => [column, actual[column]])),
  };
}

// Vorbedingungen

Given('team {int} has the matches:', async function (this: KaderblickWorld, teamId: number, table: DataTable) {
  const { team, revision } = (await this.teamRepository.load(teamId))._unsafeUnwrap();
  for (const row of table.hashes()) {
    const { matchId = '', date = '' } = row;
    team
      .scheduleMatch({
        matchId,
        date,
        matchday: row.matchday ? Number(row.matchday) : null,
        opponent: row.opponent || null,
        venue: row.venue ? venueSchema.parse(row.venue) : null,
        competition: row.competition ? competitionSchema.parse(row.competition) : null,
      })
      ._unsafeUnwrap();
    if (row.goalsFor && row.goalsAgainst) {
      team.recordResult(matchId, Number(row.goalsFor), Number(row.goalsAgainst))._unsafeUnwrap();
    }
  }
  (await this.teamRepository.save(teamId, team, revision))._unsafeUnwrap();
});

// Anfragen

When(/^the (?:trainer|visitor) lists the matches of team (\d+)$/, async function (this: KaderblickWorld, teamId: string) {
  await this.request('GET', MATCHES(teamId));
});

When('the trainer creates a match for team {int}:', async function (this: KaderblickWorld, teamId: number, table: DataTable) {
  const [row] = table.hashes();
  assert.ok(row);
  const body = Object.fromEntries(Object.entries(row).map(([column, value]) => [column, cell(column, value)]));
  await this.request('POST', MATCHES(teamId), body);
});

When(
  /^the trainer reads the match (\S+) of team (\d+)$/,
  async function (this: KaderblickWorld, matchId: string, teamId: string) {
    await this.request('GET', `${MATCHES(teamId)}/${matchId}`);
  },
);

When(
  /^the trainer changes the field "([^"]+)" of match (\S+) of team (\d+) from (.+?) to (.+)$/,
  async function (this: KaderblickWorld, field: string, matchId: string, teamId: string, previous: string, value: string) {
    await this.request('PATCH', `${MATCHES(teamId)}/${matchId}`, {
      field,
      previous: JSON.parse(previous) as unknown,
      value: JSON.parse(value) as unknown,
    });
  },
);

When(
  /^the trainer deletes the match (\S+) of team (\d+)$/,
  async function (this: KaderblickWorld, matchId: string, teamId: string) {
    await this.request('DELETE', `${MATCHES(teamId)}/${matchId}`);
  },
);

// Erwartungen

Then('the matches are:', function (this: KaderblickWorld, table: DataTable) {
  const matches = this.response.json<Record<string, unknown>[]>();
  const rows = table.hashes();
  assert.equal(matches.length, rows.length);
  rows.forEach((row, index) => {
    const { actual, expected } = compare(row, matches[index] ?? {});
    assert.deepEqual(actual, expected);
  });
});

Then('the match is:', function (this: KaderblickWorld, table: DataTable) {
  const [row] = table.hashes();
  assert.ok(row);
  const { actual, expected } = compare(row, this.response.json());
  assert.deepEqual(actual, expected);
});

Then('the response has a matchId and the location starts with {string}', function (this: KaderblickWorld, prefix: string) {
  const { matchId } = this.response.json<{ matchId: string }>();
  assert.equal(this.response.headers.location, `${prefix}${matchId}`);
});
