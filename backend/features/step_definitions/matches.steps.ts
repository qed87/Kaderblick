import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type DataTable, Given, Then, When } from '@cucumber/cucumber';
import type { Competition, Venue } from '../../src/schemas/fieldValues.ts';
import { Team } from '../../src/domain/team.ts';
import type { AppointmentId, TeamId } from '../../src/schemas/ids.ts';
import type { KaderblickWorld } from '../support/world.ts';

const MATCHES = (teamId: number) => `/api/v1/teams/${teamId}/matches`;

function cell(value: string | undefined): string | null {
  if (value === undefined || value === '') return null;
  return value;
}

// Vorbedingungen

Given('team {int} has the matches:', async function (this: KaderblickWorld, teamId: number, table: DataTable) {
  const loaded = await this.teamRepository.load(teamId);
  if (loaded.isErr()) throw new Error(`Team ${teamId} not found`);
  const { team, revision } = loaded.value;
  for (const row of table.hashes()) {
    const scheduled = team.scheduleMatch({
      matchId: row.matchId as AppointmentId,
      date: row.date ?? '',
      matchday: row.matchday ? Number(row.matchday) : null,
      opponent: cell(row.opponent),
      venue: cell(row.venue) as Venue | null,
      competition: cell(row.competition) as Competition | null,
    });
    if (scheduled.isErr()) throw new Error(JSON.stringify(scheduled.error));
  }
  (await this.teamRepository.save(teamId, team, revision))._unsafeUnwrap();
});

// Anfragen

When('the trainer lists the matches of team {int}', async function (this: KaderblickWorld, teamId: number) {
  await this.request('GET', MATCHES(teamId));
});

When('the visitor lists the matches of team {int}', async function (this: KaderblickWorld, teamId: number) {
  await this.request('GET', MATCHES(teamId));
});

When('the trainer creates a match for team {int}:', async function (this: KaderblickWorld, teamId: number, table: DataTable) {
  const [row] = table.hashes();
  assert.ok(row);
  await this.request('POST', MATCHES(teamId), {
    date: row.date,
    matchday: row.matchday ? Number(row.matchday) : null,
    opponent: cell(row.opponent),
    venue: cell(row.venue) as Venue | null,
    competition: cell(row.competition) as Competition | null,
  });
});

When(
  'the trainer reads the match {string} of team {int}',
  async function (this: KaderblickWorld, matchId: string, teamId: number) {
    await this.request('GET', `${MATCHES(teamId)}/${matchId}`);
  },
);

// Prüfen

Then('the matches are:', function (this: KaderblickWorld, table: DataTable) {
  const expected = table.hashes().map((row) => ({
    appointmentId: row.appointmentId,
    date: row.date,
    opponent: cell(row.opponent),
    venue: cell(row.venue),
    competition: cell(row.competition),
  }));
  const actual = (this.response.json() as Array<Record<string, unknown>>).map((match) => ({
    appointmentId: match.appointmentId,
    date: match.date,
    opponent: match.opponent,
    venue: match.venue,
    competition: match.competition,
  }));
  assert.deepEqual(actual, expected);
});

Then('the match is:', function (this: KaderblickWorld, table: DataTable) {
  const [row] = table.hashes();
  assert.ok(row);
  const expected = {
    appointmentId: row.appointmentId,
    date: row.date,
    opponent: cell(row.opponent),
    venue: cell(row.venue),
    competition: cell(row.competition),
  };
  const actual = this.response.json() as Record<string, unknown>;
  assert.deepEqual(
    {
      appointmentId: actual.appointmentId,
      date: actual.date,
      opponent: actual.opponent,
      venue: actual.venue,
      competition: actual.competition,
    },
    expected,
  );
});

Then('the response has a matchId and the location starts with {string}', function (this: KaderblickWorld, prefix: string) {
  const body = this.response.json() as { matchId: string };
  assert.ok(body.matchId);
  const location = this.response.headers.location;
  assert.ok(typeof location === 'string' && location.startsWith(prefix));
  assert.ok(location.endsWith(body.matchId));
});


When(
  'the trainer changes the field {string} of match {string} of team {int} from {string} to {string}',
  async function (this: KaderblickWorld, field: string, matchId: string, teamId: number, previous: string, value: string) {
    const body: Record<string, unknown> = { field, previous: previous === 'null' ? null : previous, value: value === 'null' ? null : value };
    if (field === 'matchday' || field === 'date') {
      // numbers and dates stay as-is for now; refine if needed
    }
    await this.request('PATCH', `${MATCHES(teamId)}/${matchId}`, body);
  },
);

When(
  'the trainer changes the field {string} of match {string} of team {int} from {int} to {int}',
  async function (this: KaderblickWorld, field: string, matchId: string, teamId: number, previous: number, value: number) {
    await this.request('PATCH', `${MATCHES(teamId)}/${matchId}`, { field, previous, value });
  },
);

When(
  'the trainer deletes the match {string} of team {int}',
  async function (this: KaderblickWorld, matchId: string, teamId: number) {
    await this.request('DELETE', `${MATCHES(teamId)}/${matchId}`);
  },
);


When(
  'the trainer lists the ratings of match {string} of team {int}',
  async function (this: KaderblickWorld, matchId: string, teamId: number) {
    await this.request('GET', `${MATCHES(teamId)}/${matchId}/ratings`);
  },
);

When(
  'the trainer changes the field {string} of player {string} in match {string} of team {int} from {string} to {string}',
  async function (
    this: KaderblickWorld,
    field: string,
    playerId: string,
    matchId: string,
    teamId: number,
    previous: string,
    value: string,
  ) {
    const body = {
      field,
      previous: previous === 'null' ? null : previous,
      value: value === 'null' ? null : value,
    };
    await this.request('PATCH', `${MATCHES(teamId)}/${matchId}/ratings/${playerId}`, body);
  },
);

Then('the ratings are an empty list', function (this: KaderblickWorld) {
  assert.deepEqual(this.response.json(), []);
});
