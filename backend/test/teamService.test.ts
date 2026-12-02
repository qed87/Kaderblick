import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { ResultAsync } from 'neverthrow';
import { Team } from '../src/domain/team.ts';
import type { Revision, TeamRepositoryError } from '../src/repositories/teamRepository.ts';
import type { TeamId } from '../src/schemas/ids.ts';
import { TeamService, type WaitForRevision } from '../src/services/teamService.ts';
import { InMemoryTeamRepository } from './helpers/inMemoryTeamRepository.ts';

const TEAM_ID = 7;

/**
 * Repository, das vor den ersten `saves` Speichervorgängen jeweils einen anderen Trainer
 * dazwischenschreiben lässt: So entsteht ein `ConcurrencyConflict`.
 */
class InterruptedRepository extends InMemoryTeamRepository {
  interruptions: number;
  saves = 0;

  constructor(interruptions: number) {
    super();
    this.interruptions = interruptions;
  }

  override save(teamId: TeamId, team: Team, expectedRevision: Revision | null): ResultAsync<Revision, TeamRepositoryError> {
    this.saves += 1;
    if (this.interruptions > 0 && expectedRevision !== null) {
      this.interruptions -= 1;
      this.appendRaw(teamId, 'TierChanged', { tier: `Liga ${this.interruptions}` });
    }
    return super.save(teamId, team, expectedRevision);
  }
}

async function seed(repository: InMemoryTeamRepository): Promise<void> {
  const team = Team.create({ teamId: TEAM_ID, name: 'U19', season: '2026_27', tier: null })._unsafeUnwrap();
  (await repository.save(TEAM_ID, team, null))._unsafeUnwrap();
}

/** Der Name ist privat; ein Umbenennen auf den aktuellen Namen erzeugt kein Event. */
async function hasName(repository: InMemoryTeamRepository, name: string): Promise<boolean> {
  const { team } = (await repository.load(TEAM_ID))._unsafeUnwrap();
  team.rename(name)._unsafeUnwrap();
  return team.pendingEvents.length === 0;
}

let waited: { teamId: TeamId; revision: Revision }[];
let reached: boolean;
const waitForRevision: WaitForRevision = async (teamId, revision) => {
  waited.push({ teamId, revision });
  return reached;
};

beforeEach(() => {
  waited = [];
  reached = true;
});

describe('TeamService.change', () => {
  it('lädt, ändert, speichert und wartet auf die neue Revision', async () => {
    const repository = new InMemoryTeamRepository();
    await seed(repository);

    const written = await new TeamService(repository, waitForRevision).change(TEAM_ID, (team) => team.rename('U19 II'));

    assert.deepEqual(written._unsafeUnwrap(), { revision: 1n, projectionPending: false });
    assert.deepEqual(waited, [{ teamId: TEAM_ID, revision: 1n }]);
    assert.equal(await hasName(repository, 'U19 II'), true);
  });

  it('meldet, wenn die Read-Models die Revision nicht rechtzeitig verarbeitet haben', async () => {
    const repository = new InMemoryTeamRepository();
    await seed(repository);
    reached = false;

    const written = await new TeamService(repository, waitForRevision).change(TEAM_ID, (team) => team.rename('U19 II'));

    assert.deepEqual(written._unsafeUnwrap(), { revision: 1n, projectionPending: true });
  });

  it('liefert ohne Änderung die bisherige Revision', async () => {
    const repository = new InMemoryTeamRepository();
    await seed(repository);

    const written = await new TeamService(repository, waitForRevision).change(TEAM_ID, (team) => team.rename('U19'));

    assert.deepEqual(written._unsafeUnwrap(), { revision: 0n, projectionPending: false });
  });

  it('wiederholt nach einem gleichzeitigen Speichern einmal gegen den neuen Stand', async () => {
    const repository = new InterruptedRepository(1);
    await seed(repository);
    let calls = 0;

    const written = await new TeamService(repository, waitForRevision).change(TEAM_ID, (team) => {
      calls += 1;
      return team.rename('U19 II');
    });

    assert.deepEqual(written._unsafeUnwrap(), { revision: 2n, projectionPending: false });
    assert.equal(calls, 2, 'die Geschäftsmethode läuft erneut gegen den neu geladenen Stand');
    assert.equal(await hasName(repository, 'U19 II'), true);
  });

  it('meldet einen zweiten Konflikt und wartet dann auf nichts', async () => {
    const repository = new InterruptedRepository(2);
    await seed(repository);

    const written = await new TeamService(repository, waitForRevision).change(TEAM_ID, (team) => team.rename('U19 II'));

    assert.deepEqual(written._unsafeUnwrapErr(), { type: 'ConcurrencyConflict', teamId: TEAM_ID });
    assert.equal(repository.saves, 3, 'Anlegen, erster Versuch, eine Wiederholung');
    assert.deepEqual(waited, []);
  });

  it('reicht fachliche Fehler unverändert weiter und speichert nichts', async () => {
    const repository = new InterruptedRepository(0);
    await seed(repository);

    const written = await new TeamService(repository, waitForRevision).change(TEAM_ID, (team) =>
      team.rename('U19 II', 'U17'),
    );

    assert.deepEqual(written._unsafeUnwrapErr(), { type: 'EditConflict', field: 'name', currentValue: 'U19' });
    assert.equal(repository.saves, 1, 'nur das Anlegen');
    assert.deepEqual(waited, []);
  });

  it('meldet ein unbekanntes Team', async () => {
    const written = await new TeamService(new InMemoryTeamRepository(), waitForRevision).change(TEAM_ID, (team) =>
      team.rename('U19 II'),
    );

    assert.deepEqual(written._unsafeUnwrapErr(), { type: 'TeamNotFound', teamId: TEAM_ID });
  });
});
