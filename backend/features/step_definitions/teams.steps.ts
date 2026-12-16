import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type DataTable, Given, Then, When } from '@cucumber/cucumber';
import type { Result } from 'neverthrow';
import type { DomainError } from '../../src/domain/errors.ts';
import { Team } from '../../src/domain/team.ts';
import { type ImagePair, type ImageVariant, MAX_IMAGE_BYTES, parseImagePair } from '../../src/repositories/jpeg.ts';
import { TeamFiles, teamDir } from '../../src/repositories/teamFiles.ts';
import type { TeamId } from '../../src/schemas/ids.ts';
import type { FormPart, KaderblickWorld } from '../support/world.ts';

const TEAMS = '/api/v1/teams';

const NUMBER_COLUMNS = new Set(['teamId', 'playerCount', 'matchCount', 'trainingCount']);
const BOOLEAN_COLUMNS = new Set(['hasCrest']);

/** Erwarteter Wert einer Antwort-Zelle: leer heißt `null`. */
function expectedValue(column: string, cell: string): unknown {
  if (cell === '') return null;
  if (NUMBER_COLUMNS.has(column)) return Number(cell);
  if (BOOLEAN_COLUMNS.has(column)) return cell === 'true';
  return cell;
}

function expectedRow(row: Record<string, string>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).map(([column, cell]) => [column, expectedValue(column, cell)]));
}

/** Nur die Spalten, die die Tabelle nennt. */
function pick(actual: Record<string, unknown>, columns: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(columns.map((column) => [column, actual[column]]));
}

/** Zelle als Eingabe: in Anführungszeichen mit Leerzeichen am Rand, leer heißt „nicht angegeben“. */
function inputValue(cell: string): string | undefined {
  if (cell === '') return undefined;
  return cell.length >= 2 && cell.startsWith('"') && cell.endsWith('"') ? cell.slice(1, -1) : cell;
}

/** `<101 characters>` wird zu einem Text dieser Länge. */
function expandLengths(text: string): string {
  return text.replace(/<(\d+) characters>/g, (_match, length: string) => 'x'.repeat(Number(length)));
}

function teamFiles(world: KaderblickWorld): TeamFiles {
  return new TeamFiles(world.files);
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

async function currentRevision(world: KaderblickWorld, teamId: TeamId): Promise<bigint> {
  return (await world.teamRepository.load(teamId))._unsafeUnwrap().revision;
}

async function sendNewTeam(world: KaderblickWorld, data: string, crest: FormPart[] = []) {
  return world.requestMultipart('POST', TEAMS, [{ name: 'data', content: data }, ...crest]);
}

const JPEG_START = [0xff, 0xd8, 0xff, 0xe0];
const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Ein kleines JPEG; Original und Zuschnitt unterscheiden sich, damit Verwechslungen auffallen. */
const CREST_IMAGES = {
  original: Buffer.from([...JPEG_START, 0x01]),
  cropped: Buffer.from([...JPEG_START, 0x02]),
} satisfies Record<ImageVariant, Buffer>;

function crestPair(): ImagePair {
  return parseImagePair(CREST_IMAGES.original, CREST_IMAGES.cropped)._unsafeUnwrap();
}

function imagePart(name: string, content: Buffer): FormPart {
  return { name, content, filename: `${name}.jpg`, contentType: 'image/jpeg' };
}

/** Die Teile eines Wappens; `problem` verändert ein Bild oder lässt es weg. */
function crestParts(names: Record<ImageVariant, string>, problem?: { variant: ImageVariant; kind: string }): FormPart[] {
  return (['original', 'cropped'] as const).flatMap((variant) => {
    if (problem?.variant !== variant) return [imagePart(names[variant], CREST_IMAGES[variant])];
    switch (problem.kind) {
      case 'a PNG image':
        return [imagePart(names[variant], Buffer.from(PNG_START))];
      case 'larger than 5 MB':
        return [imagePart(names[variant], Buffer.concat([Buffer.from(JPEG_START), Buffer.alloc(MAX_IMAGE_BYTES)]))];
      case 'missing':
        return [];
      default:
        throw new Error(`Unbekanntes Problem: ${problem.kind}`);
    }
  });
}

async function uploadCrest(world: KaderblickWorld, teamId: number, problem?: { variant: ImageVariant; kind: string }) {
  await world.requestMultipart('PUT', `${TEAMS}/${teamId}/crest`, crestParts({ original: 'original', cropped: 'cropped' }, problem));
}

function variantOf(text: string): ImageVariant {
  assert.ok(text === 'original' || text === 'cropped', `Unbekannte Variante: ${text}`);
  return text;
}

// Vorbedingungen

Given('the teams:', async function (this: KaderblickWorld, table: DataTable) {
  for (const row of table.hashes()) {
    const teamId = Number(row.teamId);
    const team = Team.create({ teamId, name: row.name ?? '', season: row.season ?? '', tier: row.tier || null });
    (await this.teamRepository.save(teamId, team._unsafeUnwrap(), null))._unsafeUnwrap();
  }
});

Given('team {int} has been deleted', async function (this: KaderblickWorld, teamId: number) {
  await changeTeam(this, teamId, (team) => team.delete());
});

Given('team {int} has been renamed to {string}', async function (this: KaderblickWorld, teamId: number, name: string) {
  await changeTeam(this, teamId, (team) => team.rename(name));
});

Given(
  'the streams of teams {int} and {int} have been permanently removed',
  function (this: KaderblickWorld, first: number, second: number) {
    this.teamRepository.tombstone(first);
    this.teamRepository.tombstone(second);
  },
);

Given('the coaches of team {int} are {string}', async function (this: KaderblickWorld, teamId: number, coaches: string) {
  (await teamFiles(this).writeCoaches(teamId, coaches))._unsafeUnwrap();
  await changeTeam(this, teamId, (team) => team.changeCoaches());
});

Given('team {int} has a crest', async function (this: KaderblickWorld, teamId: number) {
  (await teamFiles(this).writeCrest(teamId, crestPair()))._unsafeUnwrap();
  await changeTeam(this, teamId, (team) => team.uploadCrest());
});

Given(
  'team {int} has {int} players, {int} matches and {int} training',
  async function (this: KaderblickWorld, teamId: number, players: number, matches: number, trainings: number) {
    for (let index = 0; index < players; index += 1) {
      await changeTeam(this, teamId, (team) => team.addPlayer({ playerId: randomUUID() }));
    }
    for (let index = 0; index < matches; index += 1) {
      await changeTeam(this, teamId, (team) => team.scheduleMatch({ matchId: randomUUID(), date: '2026-09-12' }));
    }
    for (let index = 0; index < trainings; index += 1) {
      await changeTeam(this, teamId, (team) =>
        team.scheduleTraining({ trainingId: randomUUID(), date: '2026-09-09', duration: 90 }),
      );
    }
  },
);

Given('the trainer has listed the teams', async function (this: KaderblickWorld) {
  assert.equal((await this.request('GET', TEAMS)).statusCode, 200);
});

// Anfragen

When('the trainer lists the teams', async function (this: KaderblickWorld) {
  await this.request('GET', TEAMS);
});

When('the visitor lists the teams', async function (this: KaderblickWorld) {
  await this.request('GET', TEAMS);
});

When('the trainer lists the teams again with the last ETag', async function (this: KaderblickWorld) {
  const etag = this.response.headers.etag;
  assert.equal(typeof etag, 'string');
  await this.request('GET', TEAMS, undefined, { 'if-none-match': String(etag) });
});

When('the trainer creates the team:', async function (this: KaderblickWorld, table: DataTable) {
  const [row] = table.hashes();
  assert.ok(row);
  const data = Object.fromEntries(
    Object.entries(row).flatMap(([column, cell]) => {
      const value = inputValue(cell);
      return value === undefined ? [] : [[column, value]];
    }),
  );
  await sendNewTeam(this, JSON.stringify(data));
});

When(/^the trainer sends the new team (.+)$/, async function (this: KaderblickWorld, data: string) {
  await sendNewTeam(this, expandLengths(data));
});

When('the trainer sends a new team without the data part', async function (this: KaderblickWorld) {
  await this.requestMultipart('POST', TEAMS, [{ name: 'name', content: 'U19' }]);
});

When(
  'the trainer creates the team {string} for the season {string} with a crest',
  async function (this: KaderblickWorld, name: string, season: string) {
    const crest = crestParts({ original: 'crestOriginal', cropped: 'crestCropped' });
    await sendNewTeam(this, JSON.stringify({ name, season }), crest);
  },
);

When('the trainer uploads a crest for team {int}', async function (this: KaderblickWorld, teamId: number) {
  await uploadCrest(this, teamId);
});

When(
  /^the trainer uploads a crest for team (\d+) whose (original|cropped) image is (.+)$/,
  async function (this: KaderblickWorld, teamId: string, variant: string, kind: string) {
    await uploadCrest(this, Number(teamId), { variant: variantOf(variant), kind });
  },
);

When(
  /^the trainer reads the (original|cropped) crest of team (\d+)$/,
  async function (this: KaderblickWorld, variant: string, teamId: string) {
    await this.request('GET', `${TEAMS}/${teamId}/crest?variant=${variant}`);
  },
);

When('the trainer removes the crest of team {int}', async function (this: KaderblickWorld, teamId: number) {
  await this.request('DELETE', `${TEAMS}/${teamId}/crest`);
});

When('the trainer reads team {int}', async function (this: KaderblickWorld, teamId: number) {
  await this.request('GET', `${TEAMS}/${teamId}`);
});

When(
  'the trainer reads team {int} with the ETag of its current revision',
  async function (this: KaderblickWorld, teamId: number) {
    const revision = await currentRevision(this, teamId);
    await this.request('GET', `${TEAMS}/${teamId}`, undefined, { 'if-none-match': `"${revision}"` });
  },
);

When(
  /^the trainer changes the field "([^"]+)" of team (\d+) from (.+?) to (.+)$/,
  async function (this: KaderblickWorld, field: string, teamId: string, previous: string, value: string) {
    await this.request('PATCH', `${TEAMS}/${teamId}`, {
      field,
      value: JSON.parse(value) as unknown,
      previous: JSON.parse(previous) as unknown,
    });
  },
);

When(/^the trainer sends the change (.+) for team (\d+)$/, async function (this: KaderblickWorld, body: string, teamId: string) {
  await this.request('PATCH', `${TEAMS}/${teamId}`, JSON.parse(body) as unknown);
});

When('the trainer deletes team {int}', async function (this: KaderblickWorld, teamId: number) {
  await this.request('DELETE', `${TEAMS}/${teamId}`);
});

// Erwartungen

Then('the teams are:', function (this: KaderblickWorld, table: DataTable) {
  assert.equal(this.response.statusCode, 200);
  const rows = table.hashes();
  const columns = Object.keys(rows[0] ?? {});
  const actual = this.response.json<Record<string, unknown>[]>().map((team) => pick(team, columns));
  assert.deepEqual(actual, rows.map(expectedRow));
});

Then(
  'the new team is {int} with the location {string}',
  function (this: KaderblickWorld, teamId: number, location: string) {
    assert.equal(this.response.statusCode, 201);
    assert.deepEqual(this.response.json(), { teamId });
    assert.equal(this.response.headers.location, location);
  },
);

Then('the team is:', function (this: KaderblickWorld, table: DataTable) {
  assert.equal(this.response.statusCode, 200);
  const [row] = table.hashes();
  assert.ok(row);
  assert.deepEqual(pick(this.response.json(), Object.keys(row)), expectedRow(row));
});

Then('the ETag is the revision of team {int}', async function (this: KaderblickWorld, teamId: number) {
  assert.equal(this.response.headers.etag, `"${await currentRevision(this, teamId)}"`);
});

Then(/^the current value in the response is (.+)$/, function (this: KaderblickWorld, value: string) {
  assert.deepEqual(this.response.json<{ currentValue: unknown }>().currentValue, JSON.parse(value));
});

Then('team {int} has no coaches file', async function (this: KaderblickWorld, teamId: number) {
  assert.equal((await this.files.exists([...teamDir(teamId), 'coaches.txt']))._unsafeUnwrap(), false);
});

Then('team {int} has no files', async function (this: KaderblickWorld, teamId: number) {
  assert.equal((await this.files.exists(teamDir(teamId)))._unsafeUnwrap(), false);
});

Then(
  'the coaches of team {int} are still {string}',
  async function (this: KaderblickWorld, teamId: number, coaches: string) {
    assert.equal((await teamFiles(this).readCoaches(teamId))._unsafeUnwrap(), coaches);
  },
);

Then('the team in the response has a crest', function (this: KaderblickWorld) {
  assert.equal(this.response.json<{ hasCrest: boolean }>().hasCrest, true);
});

Then('the team in the response has no crest', function (this: KaderblickWorld) {
  assert.equal(this.response.json<{ hasCrest: boolean }>().hasCrest, false);
});

Then('both crest images of team {int} are stored', async function (this: KaderblickWorld, teamId: number) {
  for (const variant of ['original', 'cropped'] as const) {
    assert.deepEqual((await teamFiles(this).readCrest(teamId, variant))._unsafeUnwrap(), CREST_IMAGES[variant]);
  }
});

Then('team {int} has no crest files', async function (this: KaderblickWorld, teamId: number) {
  for (const variant of ['original', 'cropped'] as const) {
    assert.equal((await teamFiles(this).readCrest(teamId, variant))._unsafeUnwrap(), null);
  }
});

Then(/^the response is the (original|cropped) crest as JPEG$/, function (this: KaderblickWorld, variant: string) {
  assert.equal(this.response.headers['content-type'], 'image/jpeg');
  assert.deepEqual(this.response.rawPayload, CREST_IMAGES[variantOf(variant)]);
});
