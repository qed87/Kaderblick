import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Given, Then, When } from '@cucumber/cucumber';
import type { Result } from 'neverthrow';
import type { DomainError } from '../../src/domain/errors.ts';
import { Team } from '../../src/domain/team.ts';
import { AppointmentFiles } from '../../src/repositories/appointmentFiles.ts';
import type { AppointmentId, TeamId } from '../../src/schemas/ids.ts';
import type { KaderblickWorld } from '../support/world.ts';

const matches = new WeakMap<KaderblickWorld, Map<string, AppointmentId>>();

function matchId(world: KaderblickWorld, name: string): AppointmentId {
  const known = matches.get(world)?.get(name);
  if (!known) throw new Error(`Unbekanntes Spiel: ${name}`);
  return known;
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

function comments(world: KaderblickWorld): AppointmentFiles {
  return new AppointmentFiles(world.files);
}

Given('team {int} has the match {string}', async function (this: KaderblickWorld, teamId: number, name: string) {
  const id = randomUUID() as AppointmentId;
  const byName = matches.get(this) ?? new Map<string, AppointmentId>();
  byName.set(name, id);
  matches.set(this, byName);
  await changeTeam(this, teamId, (team) => team.scheduleMatch({ matchId: id, date: '2026-09-12' }));
});

Given(
  'the player {string} has the comment {string} on match {string} of team {int}',
  async function (this: KaderblickWorld, playerId: string, comment: string, name: string, teamId: number) {
    (await comments(this).writeComment(teamId, matchId(this, name), playerId, comment))._unsafeUnwrap();
  },
);

When(
  /^(?:the trainer|the visitor) removes the player "([^"]+)" from the squad of team (\d+)$/,
  async function (this: KaderblickWorld, playerId: string, teamId: string) {
    await this.request('DELETE', `/api/v1/teams/${teamId}/squad/${playerId}`);
  },
);

Then(
  'the player {string} has no comment on match {string} of team {int}',
  async function (this: KaderblickWorld, playerId: string, name: string, teamId: number) {
    const comment = await comments(this).readComment(teamId, matchId(this, name), playerId);
    assert.equal(comment._unsafeUnwrap(), '');
  },
);

Then(
  'the player {string} still has the comment {string} on match {string} of team {int}',
  async function (this: KaderblickWorld, playerId: string, comment: string, name: string, teamId: number) {
    const stored = await comments(this).readComment(teamId, matchId(this, name), playerId);
    assert.equal(stored._unsafeUnwrap(), comment);
  },
);
