import assert from 'node:assert/strict';
import { type DataTable, Given, Then, When } from '@cucumber/cucumber';
import type { Result } from 'neverthrow';
import type { DomainError } from '../../src/domain/errors.ts';
import type { Team } from '../../src/domain/team.ts';
import { AppointmentFiles } from '../../src/repositories/appointmentFiles.ts';
import { PlayerFiles } from '../../src/repositories/playerFiles.ts';
import type { FormPart, KaderblickWorld } from '../support/world.ts';

// Alle Szenarien hier spielen im Team 1. Spieler und Termine tragen Namen; `world.team` vergibt die IDs.
const TEAM = 1;
const TEAM_URL = `/api/v1/teams/${TEAM}`;

type Kind = 'match' | 'training';

function appointmentUrl(world: KaderblickWorld, kind: string, name: string): string {
  return `${TEAM_URL}/${kind === 'match' ? 'matches' : 'trainings'}/${world.team.appointmentId(name)}`;
}

function ratingUrl(world: KaderblickWorld, kind: string, name: string, player: string): string {
  return `${appointmentUrl(world, kind, name)}/ratings/${world.team.playerId(player)}`;
}

function names(list: string): string[] {
  return list.split(',').map((name) => name.trim());
}

async function changeTeam(world: KaderblickWorld, change: (team: Team) => Result<void, DomainError>): Promise<void> {
  const { team, revision } = (await world.teamRepository.load(TEAM))._unsafeUnwrap();
  change(team)._unsafeUnwrap();
  (await world.teamRepository.save(TEAM, team, revision))._unsafeUnwrap();
}

// Vorbedingungen

Given('team 1 has the squad {string}', async function (this: KaderblickWorld, players: string) {
  for (const name of names(players)) {
    const playerId = this.team.playerId(name);
    const profile = { firstName: 'Test', lastName: name, birthDate: '2012-01-01', strongFoot: null };
    (await new PlayerFiles(this.files).writeProfile(playerId, profile))._unsafeUnwrap();
    await changeTeam(this, (team) => team.addPlayer({ playerId }));
  }
});

Given('the profile of {string} was imported without a date of birth', async function (this: KaderblickWorld, name: string) {
  const profile = { firstName: 'Test', lastName: name, birthDate: null, strongFoot: null };
  (await new PlayerFiles(this.files).writeProfile(this.team.playerId(name), profile))._unsafeUnwrap();
});

Given('the profile of {string} is damaged', async function (this: KaderblickWorld, name: string) {
  (await this.files.write(['player', this.team.playerId(name), 'profile.json'], '{ damaged'))._unsafeUnwrap();
});

Given(/^team 1 has the match "([^"]+)" on (\S+)$/, async function (this: KaderblickWorld, name: string, date: string) {
  await changeTeam(this, (team) => team.scheduleMatch({ matchId: this.team.appointmentId(name), date }));
});

Given(/^team 1 has the training "([^"]+)" on (\S+)$/, async function (this: KaderblickWorld, name: string, date: string) {
  await changeTeam(this, (team) =>
    team.scheduleTraining({ trainingId: this.team.appointmentId(name), date, duration: 90 }),
  );
});

Given(
  'the trainer has recorded the attendance of {string} in the training {string} as {string}',
  async function (this: KaderblickWorld, player: string, name: string, attendance: string) {
    const change = { field: 'attendance', value: attendance, previous: null };
    const response = await this.request('PATCH', ratingUrl(this, 'training', name, player), change);
    assert.equal(response.statusCode, 200);
  },
);

// Anfragen, als Vorbedingung („has …“) mit erwartetem Erfolg

async function markAll(world: KaderblickWorld, kind: Kind, name: string): Promise<void> {
  const action = kind === 'match' ? 'mark-all-starting' : 'mark-all-present';
  await world.request('POST', `${appointmentUrl(world, kind, name)}/${action}`);
}

Given('the trainer has marked all players as starting in the match {string}', async function (this: KaderblickWorld, name: string) {
  await markAll(this, 'match', name);
  assert.equal(this.response.statusCode, 200);
});

When('the trainer marks all players as starting in the match {string}', async function (this: KaderblickWorld, name: string) {
  await markAll(this, 'match', name);
});

When('the trainer marks all players as present in the training {string}', async function (this: KaderblickWorld, name: string) {
  await markAll(this, 'training', name);
});

When(
  /^the trainer writes the notes "([^"]+)" for the (match|training) "([^"]+)"$/,
  async function (this: KaderblickWorld, notes: string, kind: string, name: string) {
    await this.request('PATCH', appointmentUrl(this, kind, name), { field: 'notes', value: notes, previous: null });
  },
);

Given(
  'the trainer has written the comment {string} about {string} in the match {string}',
  async function (this: KaderblickWorld, comment: string, player: string, name: string) {
    const change = { field: 'comment', value: comment, previous: null };
    const response = await this.request('PATCH', ratingUrl(this, 'match', name, player), change);
    assert.equal(response.statusCode, 200);
  },
);

When(
  /^the trainer writes the comment "([^"]+)" about "([^"]+)" in the (match|training) "([^"]+)"$/,
  async function (this: KaderblickWorld, comment: string, player: string, kind: string, name: string) {
    await this.request('PATCH', ratingUrl(this, kind, name, player), { field: 'comment', value: comment, previous: null });
  },
);

Given(/^the player "([^"]+)" is inactive$/, async function (this: KaderblickWorld, player: string) {
  await changeTeam(this, (team) => team.deactivatePlayer(this.team.playerId(player)));
});

/** Ein Feld der Bewertung mit JSON-Werten; als Vorbedingung („has …“) mit erwartetem Erfolg. */
const CHANGE_RATING =
  /^the trainer (changes|has changed) the rating field "([^"]+)" of "([^"]+)" in the (match|training) "([^"]+)" from (.+?) to (.+)$/;
When(
  CHANGE_RATING,
  async function (
    this: KaderblickWorld,
    tense: string,
    field: string,
    player: string,
    kind: string,
    name: string,
    previous: string,
    value: string,
  ) {
    const change = { field, previous: JSON.parse(previous) as unknown, value: JSON.parse(value) as unknown };
    const response = await this.request('PATCH', ratingUrl(this, kind, name, player), change);
    if (tense === 'has changed') assert.equal(response.statusCode, 200);
  },
);

When(
  /^the trainer (changes|has changed) the notes of the (match|training) "([^"]+)" from (.+?) to (.+)$/,
  async function (this: KaderblickWorld, tense: string, kind: string, name: string, previous: string, value: string) {
    const change = { field: 'notes', previous: JSON.parse(previous) as unknown, value: JSON.parse(value) as unknown };
    const response = await this.request('PATCH', appointmentUrl(this, kind, name), change);
    if (tense === 'has changed') assert.equal(response.statusCode, 200);
  },
);

When(/^the trainer opens the (match|training) "([^"]+)"$/, async function (this: KaderblickWorld, kind: string, name: string) {
  await this.request('GET', appointmentUrl(this, kind, name));
});

When(/^the trainer sends the new (match|training) (.+)$/, async function (this: KaderblickWorld, kind: string, body: string) {
  await this.request('POST', `${TEAM_URL}/${kind === 'match' ? 'matches' : 'trainings'}`, JSON.parse(body) as unknown);
});

When('the trainer opens the new appointment', async function (this: KaderblickWorld) {
  const { location } = this.response.headers;
  assert.ok(typeof location === 'string');
  await this.request('GET', location);
});

When('the trainer lists the trainings', async function (this: KaderblickWorld) {
  await this.request('GET', `${TEAM_URL}/trainings`);
});

Then('the training dates are {string}', function (this: KaderblickWorld, dates: string) {
  assert.deepEqual(this.response.json<{ date: string }[]>().map((training) => training.date), names(dates));
});

/** Der Termin wird bewusst unter der Adresse der anderen Art (`requested`) angesprochen. */
When(
  /^the trainer tries to (delete|reschedule|write notes for|comment on "Anna" in) the (match|training) "([^"]+)" as a (match|training)$/,
  async function (this: KaderblickWorld, action: string, actual: string, name: string, requested: string) {
    const url = appointmentUrl(this, requested, name);
    switch (action) {
      case 'delete':
        await this.request('DELETE', url);
        break;
      case 'reschedule':
        await this.request('PATCH', url, { field: 'date', value: '2026-12-01', previous: actual === 'match' ? '2026-09-01' : '2026-09-02' });
        break;
      case 'write notes for':
        await this.request('PATCH', url, { field: 'notes', value: 'Wrong address', previous: null });
        break;
      default:
        await this.request('PATCH', ratingUrl(this, requested, name, 'Anna'), { field: 'comment', value: 'Wrong address', previous: null });
    }
  },
);

When('the trainer exports the ratings of team 1', async function (this: KaderblickWorld) {
  await this.request('GET', `${TEAM_URL}/ratings.csv`);
});

When(/^the trainer exports the ratings of team 1 with (\S+)$/, async function (this: KaderblickWorld, query: string) {
  await this.request('GET', `${TEAM_URL}/ratings.csv?${query}`);
});

async function createPlayer(world: KaderblickWorld, changes: Record<string, unknown>): Promise<void> {
  const data = { firstName: 'Test', lastName: 'Player', birthDate: '2012-01-01', strongFoot: null, ...changes };
  const parts: FormPart[] = [{ name: 'data', content: JSON.stringify(data) }];
  await world.requestMultipart('POST', `${TEAM_URL}/squad/player`, parts);
}

When('the trainer creates a player for team 1 with the date of birth {string}', async function (this: KaderblickWorld, birthDate: string) {
  await createPlayer(this, { birthDate });
});

When('the trainer creates a player for team 1 without a date of birth', async function (this: KaderblickWorld) {
  await createPlayer(this, { birthDate: null });
});

When('the trainer creates a player for team 1 with a last name of {int} characters', async function (this: KaderblickWorld, length: number) {
  await createPlayer(this, { lastName: 'x'.repeat(length) });
});

// Erwartungen

Then(/^(\d+) players? (?:was|were) marked$/, function (this: KaderblickWorld, count: string) {
  assert.deepEqual(this.response.json(), { marked: Number(count) });
});

Then(
  /^the (?:match|training) "([^"]+)" in the response has the notes "([^"]+)"$/,
  function (this: KaderblickWorld, name: string, notes: string) {
    const appointment = this.response.json<{ appointmentId: string; hasNotes: boolean; notes: string | null }>();
    assert.equal(appointment.appointmentId, this.team.appointmentId(name));
    assert.deepEqual([appointment.hasNotes, appointment.notes], [true, notes]);
  },
);

type Rating = Record<string, unknown> & { playerId: string; lastName: string };

Then(
  'the response is the rating of {string} with the comment {string}',
  function (this: KaderblickWorld, player: string, comment: string) {
    const rating = this.response.json<Rating>();
    assert.deepEqual([rating.playerId, rating.lastName, rating.comment], [this.team.playerId(player), player, comment]);
  },
);

Then(/^the field "([^"]+)" of the rating in the response is (.+)$/, function (this: KaderblickWorld, field: string, value: string) {
  const rating = this.response.json<Rating>();
  const actual = field.split('.').reduce<unknown>((found, key) => (found as Record<string, unknown>)[key], rating);
  assert.deepEqual(actual, JSON.parse(value));
});

Then('the ratings are listed for {string}', function (this: KaderblickWorld, players: string) {
  const { ratings } = this.response.json<{ ratings: Rating[] }>();
  assert.deepEqual(ratings.map((rating) => rating.lastName), names(players));
});

Then(/^the (match|training) "([^"]+)" has no notes$/, async function (this: KaderblickWorld, kind: string, name: string) {
  const { hasNotes, notes } = (await this.request('GET', appointmentUrl(this, kind, name))).json<{ hasNotes: boolean; notes: null }>();
  assert.deepEqual({ hasNotes, notes }, { hasNotes: false, notes: null });
  assert.equal((await new AppointmentFiles(this.files).readNotes(TEAM, this.team.appointmentId(name)))._unsafeUnwrap(), '');
});

Then('the download is named {string}', function (this: KaderblickWorld, filename: string) {
  const header = String(this.response.headers['content-disposition']);
  assert.equal(decodeURIComponent(header.split("filename*=UTF-8''")[1] ?? ''), filename);
});

Then('the exported lines are:', function (this: KaderblickWorld, lines: string) {
  assert.equal(this.response.body, `\uFEFF${lines.split('\n').join('\r\n')}\r\n`);
});

Then(/^the (match|training) "([^"]+)" is unchanged$/, async function (this: KaderblickWorld, kind: string, name: string) {
  const response = await this.request('GET', appointmentUrl(this, kind, name));
  assert.equal(response.statusCode, 200);
  const { date, hasNotes } = response.json<{ date: string; hasNotes: boolean }>();
  assert.deepEqual({ date, hasNotes }, { date: kind === 'match' ? '2026-09-01' : '2026-09-02', hasNotes: false });

  const files = new AppointmentFiles(this.files);
  const appointmentId = this.team.appointmentId(name);
  assert.equal((await files.readNotes(TEAM, appointmentId))._unsafeUnwrap(), '');
  assert.equal((await files.readComment(TEAM, appointmentId, this.team.playerId('Anna')))._unsafeUnwrap(), '');
});

Then('the exported comments are:', function (this: KaderblickWorld, table: DataTable) {
  assert.equal(this.response.statusCode, 200);
  const [header = '', ...lines] = this.response.body.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  const columns = header.split(';');
  const actual = lines.map((line) => {
    const cells = line.split(';');
    return { date: cells[columns.indexOf('Datum')], comment: cells[columns.indexOf('Kommentar')] };
  });
  assert.deepEqual(actual, table.hashes());
});

Then('the participation of {string} is {int} percent', function (this: KaderblickWorld, player: string, percent: number) {
  const { players } = this.response.json<{ players: { playerId: string; training: { participationPercent: number | null } }[] }>();
  const found = players.find((entry) => entry.playerId === this.team.playerId(player));
  assert.equal(found?.training.participationPercent, percent);
});

Then('the profile statuses in the squad are {string}', function (this: KaderblickWorld, expected: string) {
  assert.deepEqual(this.response.json<{ profileStatus: string }[]>().map((player) => player.profileStatus), names(expected));
});

Then('the last names in the squad are {string}', function (this: KaderblickWorld, expected: string) {
  assert.deepEqual(this.response.json<{ lastName: string }[]>().map((player) => player.lastName), names(expected));
});
