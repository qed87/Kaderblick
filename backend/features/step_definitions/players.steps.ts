import assert from 'node:assert/strict';
import { Given, Then, When } from '@cucumber/cucumber';
import type { Result } from 'neverthrow';
import type { DomainError } from '../../src/domain/errors.ts';
import type { AddPlayer, Team } from '../../src/domain/team.ts';
import { PlayerFiles } from '../../src/repositories/playerFiles.ts';
import { positionSchema } from '../../src/schemas/fieldValues.ts';
import type { TeamId } from '../../src/schemas/ids.ts';
import type { FormPart, KaderblickWorld } from '../support/world.ts';

const PLAYERS = '/api/v1/players';
const JPEG_START = [0xff, 0xd8, 0xff, 0xe0];
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Original und Zuschnitt unterscheiden sich, damit Verwechslungen auffallen. */
const PHOTO = {
  original: Buffer.from([...JPEG_START, 0x01]),
  cropped: Buffer.from([...JPEG_START, 0x02]),
};

type FoundPlayer = { firstName: string; lastName: string; teams: { name: string; season: string }[] };

function names(list: string): string[] {
  return list === '' ? [] : list.split(', ');
}

/** Spieler heißen in den Szenarien nach ihrem Nachnamen. */
function playerUrl(world: KaderblickWorld, lastName: string): string {
  return `${PLAYERS}/${world.team.playerId(lastName)}`;
}

async function changeTeam(
  world: KaderblickWorld,
  teamId: TeamId,
  change: (team: Team) => Result<void, DomainError>,
): Promise<void> {
  const { team, revision } = (await world.teamRepository.load(teamId))._unsafeUnwrap();
  change(team)._unsafeUnwrap();
  (await world.teamRepository.save(teamId, team, revision))._unsafeUnwrap();
}

async function addPlayer(
  world: KaderblickWorld,
  teamId: TeamId,
  firstName: string,
  lastName: string,
  squadData: Omit<AddPlayer, 'playerId'> = {},
): Promise<void> {
  // Gleiche Nachnamen kommen in der Suche vor; dort zählt nur der zuletzt angelegte als Kürzel.
  const playerId = crypto.randomUUID();
  world.team.usePlayerId(lastName, playerId);
  const profile = { firstName, lastName, birthDate: '2012-01-01', strongFoot: null };
  (await new PlayerFiles(world.files).writeProfile(playerId, profile))._unsafeUnwrap();
  await changeTeam(world, teamId, (team) => team.addPlayer({ playerId, ...squadData }));
}

async function uploadPhoto(world: KaderblickWorld, lastName: string, images: typeof PHOTO): Promise<void> {
  const parts: FormPart[] = (['original', 'cropped'] as const).map((name) => ({
    name,
    content: images[name],
    filename: `${name}.jpg`,
    contentType: 'image/jpeg',
  }));
  await world.requestMultipart('PUT', `${playerUrl(world, lastName)}/photo`, parts);
}

// Vorbedingungen

Given(
  'team {int} has the player {string} {string}',
  async function (this: KaderblickWorld, teamId: number, firstName: string, lastName: string) {
    await addPlayer(this, teamId, firstName, lastName);
  },
);

Given(
  'team {int} has the player {string} {string} with shirt number {int} and position {string}',
  async function (
    this: KaderblickWorld,
    teamId: number,
    firstName: string,
    lastName: string,
    shirtNumber: number,
    position: string,
  ) {
    await addPlayer(this, teamId, firstName, lastName, { shirtNumber, position: positionSchema.parse(position) });
  },
);

Given('{string} is also in team {int}', async function (this: KaderblickWorld, lastName: string, teamId: number) {
  await changeTeam(this, teamId, (team) => team.addPlayer({ playerId: this.team.playerId(lastName) }));
});

Given('{string} is inactive in team {int}', async function (this: KaderblickWorld, lastName: string, teamId: number) {
  await changeTeam(this, teamId, (team) => team.deactivatePlayer(this.team.playerId(lastName)));
});

Given('the profile of {string} has been deleted', async function (this: KaderblickWorld, lastName: string) {
  (await this.files.remove(['player', this.team.playerId(lastName)]))._unsafeUnwrap();
});

Given('the trainer has uploaded a photo of {string}', async function (this: KaderblickWorld, lastName: string) {
  await uploadPhoto(this, lastName, PHOTO);
  assert.equal(this.response.statusCode, 200);
});

// Anfragen

When('the trainer searches for {string}', async function (this: KaderblickWorld, text: string) {
  await this.request('GET', `${PLAYERS}?search=${encodeURIComponent(text)}`);
});

When(
  'the trainer searches for {string} without the players of team {int}',
  async function (this: KaderblickWorld, text: string, teamId: number) {
    await this.request('GET', `${PLAYERS}?search=${encodeURIComponent(text)}&excludeTeamId=${teamId}`);
  },
);

When(
  'the trainer takes over {string} from team {int} into team {int}',
  async function (this: KaderblickWorld, lastNames: string, sourceTeamId: number, teamId: number) {
    await this.request('POST', `/api/v1/teams/${teamId}/squad/import`, {
      sourceTeamId,
      playerIds: names(lastNames).map((lastName) => this.team.playerId(lastName)),
    });
  },
);

When(
  /^the trainer changes the profile field "([^"]+)" of "([^"]+)" from (.+?) to (.+)$/,
  async function (this: KaderblickWorld, field: string, lastName: string, previous: string, value: string) {
    await this.request('PATCH', playerUrl(this, lastName), {
      field,
      value: JSON.parse(value) as unknown,
      previous: JSON.parse(previous) as unknown,
    });
  },
);

When('the trainer enters the profile of {string} again', async function (this: KaderblickWorld, lastName: string) {
  const profile = { firstName: 'Lena', lastName, birthDate: '2012-01-01', strongFoot: 'left' };
  await this.request('PUT', playerUrl(this, lastName), profile);
});

When('the trainer uploads a photo of {string}', async function (this: KaderblickWorld, lastName: string) {
  await uploadPhoto(this, lastName, PHOTO);
});

When('the trainer uploads a PNG image as photo of {string}', async function (this: KaderblickWorld, lastName: string) {
  await uploadPhoto(this, lastName, { ...PHOTO, original: PNG });
});

When('the trainer removes the photo of {string}', async function (this: KaderblickWorld, lastName: string) {
  await this.request('DELETE', `${playerUrl(this, lastName)}/photo`);
});

When(
  /^the trainer opens the (original|cropped) photo of "([^"]+)"$/,
  async function (this: KaderblickWorld, variant: string, lastName: string) {
    await this.request('GET', `${playerUrl(this, lastName)}/photo?variant=${variant}`);
  },
);

// Erwartungen

Then('the players found are {string}', function (this: KaderblickWorld, expected: string) {
  assert.equal(this.response.statusCode, 200);
  assert.deepEqual(this.response.json<FoundPlayer[]>().map((player) => player.lastName), names(expected));
});

Then('the full names found are {string}', function (this: KaderblickWorld, expected: string) {
  const found = this.response.json<FoundPlayer[]>().map((player) => `${player.firstName} ${player.lastName}`.trim());
  assert.deepEqual(found, names(expected));
});

Then('{string} is found in the teams {string}', function (this: KaderblickWorld, lastName: string, expected: string) {
  const player = this.response.json<FoundPlayer[]>().find((found) => found.lastName === lastName);
  assert.deepEqual(player?.teams.map((team) => `${team.name} ${team.season}`), names(expected));
});

Then(/^(\d+) players? (?:has|have) been added$/, function (this: KaderblickWorld, added: string) {
  assert.equal(this.response.statusCode, 200);
  assert.deepEqual(this.response.json(), { added: Number(added) });
});

Then(/^the field "([^"]+)" of the player is (.+)$/, function (this: KaderblickWorld, field: string, expected: string) {
  assert.deepEqual(this.response.json<Record<string, unknown>>()[field], JSON.parse(expected));
});

Then('teams {string} have been told about the change', function (this: KaderblickWorld, teamIds: string) {
  assert.deepEqual(this.teamsWithProfileChange, names(teamIds).map(Number));
});

Then(/^the response is the (original|cropped) photo as JPEG$/, function (this: KaderblickWorld, variant: 'original' | 'cropped') {
  assert.equal(this.response.headers['content-type'], 'image/jpeg');
  assert.deepEqual(this.response.rawPayload, PHOTO[variant]);
});
