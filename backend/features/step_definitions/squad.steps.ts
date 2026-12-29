import assert from 'node:assert/strict';
import { type DataTable, Given, Then, When } from '@cucumber/cucumber';
import type { Result } from 'neverthrow';
import type { DomainError } from '../../src/domain/errors.ts';
import type { Team } from '../../src/domain/team.ts';
import { PlayerFiles } from '../../src/repositories/playerFiles.ts';
import { positionSchema, strongFootSchema } from '../../src/schemas/fieldValues.ts';
import type { TeamId } from '../../src/schemas/ids.ts';
import type { PlayerProfile } from '../../src/schemas/playerProfile.ts';
import type { KaderblickWorld } from '../support/world.ts';

const SQUAD = (teamId: number) => `/api/v1/teams/${teamId}/squad`;

function playerFiles(world: KaderblickWorld): PlayerFiles {
  return new PlayerFiles(world.files);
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

// Vorbedingungen

Given(
  'team {int} has the players:',
  async function (this: KaderblickWorld, teamId: number, table: DataTable) {
    for (const row of table.hashes()) {
      const { playerId = '' } = row;
      await changeTeam(this, teamId, (team) =>
        team.addPlayer({
          playerId,
          shirtNumber: row.shirtNumber ? Number(row.shirtNumber) : null,
          position: row.position ? positionSchema.parse(row.position) : null,
        }),
      );
      if (row.active === 'false') {
        await changeTeam(this, teamId, (team) => team.deactivatePlayer(playerId));
      }
      if (row.firstName || row.lastName) {
        const profile: PlayerProfile = {
          firstName: row.firstName ?? '',
          lastName: row.lastName ?? '',
          birthDate: row.birthDate ?? '',
          strongFoot: row.strongFoot ? strongFootSchema.parse(row.strongFoot) : null,
        };
        (await playerFiles(this).writeProfile(playerId, profile))._unsafeUnwrap();
      }
    }
  },
);

Given(
  'team {int} has the player {string} without a profile',
  async function (this: KaderblickWorld, teamId: number, playerId: string) {
    await changeTeam(this, teamId, (team) => team.addPlayer({ playerId }));
  },
);

Given(
  'team {int} has the player {string}',
  async function (this: KaderblickWorld, teamId: number, playerId: string) {
    await changeTeam(this, teamId, (team) => team.addPlayer({ playerId }));
  },
);

Given(
  'the player {string} has the profile:',
  async function (this: KaderblickWorld, playerId: string, table: DataTable) {
    const [row] = table.hashes();
    assert.ok(row);
    const profile: PlayerProfile = {
      firstName: row.firstName ?? '',
      lastName: row.lastName ?? '',
      birthDate: row.birthDate ?? '',
      strongFoot: row.strongFoot ? strongFootSchema.parse(row.strongFoot) : null,
    };
    (await playerFiles(this).writeProfile(playerId, profile))._unsafeUnwrap();
  },
);

Given('the trainer has listed the squad of team {int}', async function (this: KaderblickWorld, teamId: number) {
  assert.equal((await this.request('GET', SQUAD(teamId))).statusCode, 200);
});

// Anfragen

When('the trainer lists the squad of team {int}', async function (this: KaderblickWorld, teamId: number) {
  await this.request('GET', SQUAD(teamId));
});

When('the visitor lists the squad of team {int}', async function (this: KaderblickWorld, teamId: number) {
  await this.request('GET', SQUAD(teamId));
});

When(
  'the trainer lists the squad of team {int} again with the last ETag',
  async function (this: KaderblickWorld, teamId: number) {
    const etag = this.response.headers.etag;
    assert.equal(typeof etag, 'string');
    await this.request('GET', SQUAD(teamId), undefined, { 'if-none-match': String(etag) });
  },
);

When(
  'the trainer adds the player {string} to team {int} with shirt number {int} and position {string}',
  async function (this: KaderblickWorld, playerId: string, teamId: number, shirtNumber: number, position: string) {
    await this.request('POST', SQUAD(teamId), {
      playerId,
      shirtNumber,
      position,
    });
  },
);

When(
  'the trainer adds the player {string} to team {int}',
  async function (this: KaderblickWorld, playerId: string, teamId: number) {
    await this.request('POST', SQUAD(teamId), { playerId });
  },
);

// Erwartungen

Then('the squad is:', function (this: KaderblickWorld, table: DataTable) {
  assert.equal(this.response.statusCode, 200);
  const rows = table.hashes();
  const columns = Object.keys(rows[0] ?? {});
  const actual = this.response.json<Record<string, unknown>[]>().map((player) =>
    Object.fromEntries(columns.map((column) => [column, player[column]])),
  );
  const expected = rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([column, cell]): [string, unknown] => {
        if (cell === '') return [column, null];
        if (cell === '""') return [column, ''];
        if (column === 'shirtNumber') return [column, Number(cell)];
        if (column === 'active' || column === 'hasPhoto') return [column, cell === 'true'];
        return [column, cell];
      }),
    ),
  );
  assert.deepEqual(actual, expected);
});

Then(
  'the squad contains the deleted player {string}',
  function (this: KaderblickWorld, playerId: string) {
    const squad = this.response.json<{ playerId: string; lastName: string; profileStatus: string }[]>();
    const player = squad.find((p) => p.playerId === playerId);
    assert.ok(player);
    assert.deepEqual([player.lastName, player.profileStatus], ['Gelöschter Spieler', 'deleted']);
  },
);

Then(
  'the response contains the player {string}',
  function (this: KaderblickWorld, playerId: string) {
    assert.equal(this.response.statusCode, 201);
    assert.deepEqual(this.response.json(), { playerId });
  },
);

Then(
  'the squad contains the player {string} with shirt number {int} and position {string}',
  function (this: KaderblickWorld, playerId: string, shirtNumber: number, position: string) {
    const squad = this.response.json<
      { playerId: string; shirtNumber: number | null; position: string | null }[]
    >();
    const player = squad.find((p) => p.playerId === playerId);
    assert.ok(player);
    assert.equal(player.shirtNumber, shirtNumber);
    assert.equal(player.position, position);
  },
);

Then('the location is {string}', function (this: KaderblickWorld, location: string) {
  assert.equal(this.response.headers.location, location);
});
