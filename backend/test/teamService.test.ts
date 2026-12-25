import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { err, ok, type ResultAsync } from 'neverthrow';
import { Team } from '../src/domain/team.ts';
import { ReadModels } from '../src/projections/readModels.ts';
import type { FileStore } from '../src/repositories/fileStore.ts';
import { type ImagePair, parseImagePair } from '../src/repositories/jpeg.ts';
import { TeamFiles } from '../src/repositories/teamFiles.ts';
import type { Revision, TeamRepositoryError } from '../src/repositories/teamRepository.ts';
import type { TeamId, TrainerId } from '../src/schemas/ids.ts';
import type { ServiceLog } from '../src/services/serviceLog.ts';
import { type ActivateTeam, TeamService } from '../src/services/teamService.ts';
import type { WaitForRevision } from '../src/services/teamWrites.ts';
import { FailingFileStore } from './helpers/failingFileStore.ts';
import { InMemoryFileStore } from './helpers/inMemoryFileStore.ts';
import { InMemoryTeamRepository, type OnSaved } from './helpers/inMemoryTeamRepository.ts';

const TRAINER = 'max.muster@example.org';
const CREST: ImagePair = parseImagePair(
  Buffer.from([0xff, 0xd8, 0xff, 0x01]),
  Buffer.from([0xff, 0xd8, 0xff, 0x02]),
)._unsafeUnwrap();
const RECORDED_AT = new Date('2026-12-01T00:00:00Z');

/**
 * Repository, das vor den ersten `interruptions` Speichervorgängen eines bestehenden Teams jeweils
 * einen anderen Trainer dazwischenschreiben lässt: So entsteht ein `ConcurrencyConflict`.
 */
class InterruptedRepository extends InMemoryTeamRepository {
  interruptions: number;
  saves = 0;

  constructor(interruptions: number, onSaved: OnSaved) {
    super(onSaved);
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

type FixtureOptions = { interruptions?: number; store?: FileStore; activationFails?: boolean };

/** Service mit Repository und Dateien im Speicher; die Read-Models sehen jedes gespeicherte Event sofort. */
function fixture({ interruptions = 0, store = new InMemoryFileStore(), activationFails = false }: FixtureOptions = {}) {
  const readModels = new ReadModels();
  const repository = new InterruptedRepository(interruptions, (teamId, event, revision) => {
    readModels.apply({ teamId, revision, recordedAt: RECORDED_AT, event });
  });
  const files = new TeamFiles(store);
  const activated: [TrainerId, TeamId][] = [];
  const activateTeam: ActivateTeam = async (trainerId, teamId) => {
    if (activationFails) return err({ type: 'FileStoreError', operation: 'write', code: 'ENOSPC' });
    activated.push([trainerId, teamId]);
    return ok(undefined);
  };
  const logged: unknown[] = [];
  const log: ServiceLog = { error: (details: unknown) => logged.push(details) };
  const service = new TeamService({ repository, waitForRevision, overview: readModels, files, activateTeam, log });
  return { service, repository, readModels, files, activated, logged };
}

type Fixture = ReturnType<typeof fixture>;

async function seed(fx: Fixture, teamId: TeamId, name = 'U19', season = '2026_27'): Promise<void> {
  const team = Team.create({ teamId, name, season, tier: null })._unsafeUnwrap();
  (await fx.repository.save(teamId, team, null))._unsafeUnwrap();
  fx.repository.saves = 0;
}

async function deleteSeeded(fx: Fixture, teamId: TeamId): Promise<void> {
  const { team, revision } = (await fx.repository.load(teamId))._unsafeUnwrap();
  team.delete()._unsafeUnwrap();
  (await fx.repository.save(teamId, team, revision))._unsafeUnwrap();
  fx.repository.saves = 0;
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

describe('TeamService: Ändern eines bestehenden Teams', () => {
  it('lädt, ändert, speichert und wartet auf die neue Revision', async () => {
    const fx = fixture();
    await seed(fx, 7);

    const written = await fx.service.renameTeam(7, 'U19 II', 'U19');

    assert.deepEqual(written._unsafeUnwrap(), { revision: 1n, projectionPending: false });
    assert.deepEqual(waited, [{ teamId: 7, revision: 1n }]);
    assert.equal(fx.readModels.teamSummary(7)?.name, 'U19 II');
  });

  it('meldet, wenn die Read-Models die Revision nicht rechtzeitig verarbeitet haben', async () => {
    const fx = fixture();
    await seed(fx, 7);
    reached = false;

    const written = await fx.service.renameTeam(7, 'U19 II', 'U19');

    assert.deepEqual(written._unsafeUnwrap(), { revision: 1n, projectionPending: true });
  });

  it('liefert ohne Änderung die bisherige Revision', async () => {
    const fx = fixture();
    await seed(fx, 7);

    const written = await fx.service.renameTeam(7, 'U19', 'U19');

    assert.deepEqual(written._unsafeUnwrap(), { revision: 0n, projectionPending: false });
  });

  it('wiederholt nach einem gleichzeitigen Speichern einmal gegen den neuen Stand', async () => {
    const fx = fixture({ interruptions: 1 });
    await seed(fx, 7);

    const written = await fx.service.changeSeason(7, '2027_28', '2026_27');

    assert.deepEqual(written._unsafeUnwrap(), { revision: 2n, projectionPending: false });
    assert.equal(fx.repository.saves, 2, 'erster Versuch und eine Wiederholung');
  });

  it('meldet einen zweiten Konflikt und wartet dann auf nichts', async () => {
    const fx = fixture({ interruptions: 2 });
    await seed(fx, 7);

    const written = await fx.service.renameTeam(7, 'U19 II', 'U19');

    assert.deepEqual(written._unsafeUnwrapErr(), { type: 'ConcurrencyConflict', teamId: 7 });
    assert.equal(fx.repository.saves, 2);
    assert.deepEqual(waited, []);
  });

  it('reicht fachliche Fehler unverändert weiter und speichert nichts', async () => {
    const fx = fixture();
    await seed(fx, 7);

    const written = await fx.service.renameTeam(7, 'U19 II', 'U17');

    assert.deepEqual(written._unsafeUnwrapErr(), { type: 'EditConflict', field: 'name', currentValue: 'U19' });
    assert.equal(fx.repository.saves, 0);
    assert.deepEqual(waited, []);
  });

  it('meldet ein unbekanntes Team', async () => {
    const written = await fixture().service.changeTier(7, 'Kreisliga', null);
    assert.deepEqual(written._unsafeUnwrapErr(), { type: 'TeamNotFound', teamId: 7 });
  });

  it('lehnt Name und Saison eines anderen nicht gelöschten Teams ab', async () => {
    const fx = fixture();
    await seed(fx, 1, 'U19', '2026_27');
    await seed(fx, 2, 'U17', '2026_27');
    await seed(fx, 3, 'U19', '2025_26');

    assert.deepEqual((await fx.service.renameTeam(2, ' U19 ', 'U17'))._unsafeUnwrapErr(), { type: 'DuplicateTeam' });
    assert.deepEqual((await fx.service.changeSeason(3, '2026_27', '2025_26'))._unsafeUnwrapErr(), {
      type: 'DuplicateTeam',
    });
    assert.equal(fx.repository.saves, 0);
  });

  it('entfernt eine leere Spielklasse', async () => {
    const fx = fixture();
    await seed(fx, 7);
    (await fx.service.changeTier(7, 'Kreisliga', null))._unsafeUnwrap();

    (await fx.service.changeTier(7, '  ', 'Kreisliga'))._unsafeUnwrap();

    assert.equal(fx.readModels.teamSummary(7)?.tier, null);
  });
});

describe('TeamService.createTeam', () => {
  const U19 = { name: 'U19', season: '2026_27', tier: 'Kreisliga', coaches: null };

  it('vergibt die Nummer nach der höchsten bekannten, auch eines gelöschten Teams, und macht das Team aktiv', async () => {
    const fx = fixture();
    await seed(fx, 1, 'U17');
    await seed(fx, 4, 'U15');
    await deleteSeeded(fx, 4);

    const created = (await fx.service.createTeam(TRAINER, U19))._unsafeUnwrap();

    assert.deepEqual(created, { teamId: 5, written: { revision: 0n, projectionPending: false }, warnings: [] });
    assert.equal(fx.readModels.teamSummary(5)?.tier, 'Kreisliga');
    assert.deepEqual(fx.activated, [[TRAINER, 5]]);
  });

  it('überspringt endgültig gelöschte Nummern', async () => {
    const fx = fixture();
    fx.repository.tombstone(1);
    fx.repository.tombstone(2);
    fx.repository.tombstone(3);

    assert.equal((await fx.service.createTeam(TRAINER, U19))._unsafeUnwrap().teamId, 4);
  });

  it('versucht einmal die nächste Nummer, wenn der Stream schon besteht', async () => {
    const fx = fixture();
    fx.repository.appendRaw(1, 'TeamCreated', { teamId: 1, name: 'U17', season: '2026_27', tier: null });

    assert.equal((await fx.service.createTeam(TRAINER, U19))._unsafeUnwrap().teamId, 2);
  });

  it('meldet einen Konflikt, wenn auch die nächste Nummer vergeben ist', async () => {
    const fx = fixture();
    for (const teamId of [1, 2]) {
      fx.repository.appendRaw(teamId, 'TeamCreated', { teamId, name: `U${teamId}`, season: '2026_27', tier: null });
    }

    const created = await fx.service.createTeam(TRAINER, U19);

    assert.deepEqual(created._unsafeUnwrapErr(), { type: 'ConcurrencyConflict', teamId: 2 });
    assert.deepEqual(fx.activated, []);
  });

  it('lehnt Name und Saison eines nicht gelöschten Teams ab, ohne Leerzeichen am Rand', async () => {
    const fx = fixture();
    await seed(fx, 1);

    const created = await fx.service.createTeam(TRAINER, { ...U19, name: ' U19 ' });

    assert.deepEqual(created._unsafeUnwrapErr(), { type: 'DuplicateTeam' });
    assert.equal(fx.repository.saves, 0);
  });

  it('reicht Fehler des Teams weiter', async () => {
    const created = await fixture().service.createTeam(TRAINER, { ...U19, season: '2026_28' });
    assert.deepEqual(created._unsafeUnwrapErr(), { type: 'InvalidSeason' });
  });

  it('speichert die Trainerangabe nach dem Anlegen', async () => {
    const fx = fixture();

    const created = (await fx.service.createTeam(TRAINER, { ...U19, coaches: ' Max Muster ' }))._unsafeUnwrap();

    assert.deepEqual(created.written, { revision: 1n, projectionPending: false });
    assert.equal((await fx.files.readCoaches(1))._unsafeUnwrap(), 'Max Muster');
  });

  it('legt das Team an, auch wenn die Trainerangabe nicht gespeichert werden kann', async () => {
    const fx = fixture({ store: new FailingFileStore('write') });

    const created = (await fx.service.createTeam(TRAINER, { ...U19, coaches: 'Max Muster' }))._unsafeUnwrap();

    assert.deepEqual(created.warnings, [
      { part: 'coaches', error: { type: 'FileStoreError', operation: 'write', code: 'ENOSPC' } },
    ]);
    assert.deepEqual(created.written, { revision: 0n, projectionPending: false });
    assert.deepEqual(fx.activated, [[TRAINER, 1]]);
  });

  it('speichert das Wappen nach dem Anlegen', async () => {
    const fx = fixture();

    const created = (await fx.service.createTeam(TRAINER, U19, CREST))._unsafeUnwrap();

    assert.deepEqual(created.warnings, []);
    assert.equal(fx.readModels.teamSummary(1)?.hasCrest, true);
    assert.deepEqual((await fx.files.readCrest(1, 'cropped'))._unsafeUnwrap(), CREST.cropped);
  });

  it('legt das Team an, auch wenn Wappen und Trainerangabe nicht gespeichert werden können', async () => {
    const fx = fixture({ store: new FailingFileStore('write') });

    const created = (await fx.service.createTeam(TRAINER, { ...U19, coaches: 'Max Muster' }, CREST))._unsafeUnwrap();

    assert.deepEqual(
      created.warnings.map(({ part }) => part),
      ['crest', 'coaches'],
    );
    assert.equal(fx.readModels.teamSummary(1)?.hasCrest, false);
  });

  it('legt das Team an, auch wenn es nicht aktiv gesetzt werden kann', async () => {
    const created = (await fixture({ activationFails: true }).service.createTeam(TRAINER, U19))._unsafeUnwrap();

    assert.deepEqual(created.warnings, [
      { part: 'activeTeam', error: { type: 'FileStoreError', operation: 'write', code: 'ENOSPC' } },
    ]);
  });
});

describe('TeamService: Trainerangabe', () => {
  it('schreibt die Datei und das Event', async () => {
    const fx = fixture();
    await seed(fx, 7);

    const written = await fx.service.changeCoaches(7, 'Max Muster', null);

    assert.deepEqual(written._unsafeUnwrap(), { revision: 1n, projectionPending: false });
    assert.equal((await fx.files.readCoaches(7))._unsafeUnwrap(), 'Max Muster');
  });

  it('schreibt für ein gelöschtes Team keine Datei', async () => {
    const fx = fixture();
    await seed(fx, 7);
    await deleteSeeded(fx, 7);

    assert.deepEqual((await fx.service.changeCoaches(7, 'Max Muster', null))._unsafeUnwrapErr(), { type: 'TeamDeleted' });
    assert.equal((await fx.files.readCoaches(7))._unsafeUnwrap(), '');
  });

  it('meldet einen Bearbeitungskonflikt mit dem Inhalt der Datei', async () => {
    const fx = fixture();
    await seed(fx, 7);
    (await fx.service.changeCoaches(7, 'Erika Beispiel'))._unsafeUnwrap();

    for (const previous of ['Max Muster', null]) {
      const written = await fx.service.changeCoaches(7, 'Max Muster, Tom', previous);
      assert.deepEqual(written._unsafeUnwrapErr(), {
        type: 'EditConflict',
        field: 'coaches',
        currentValue: 'Erika Beispiel',
      });
    }
    assert.equal((await fx.files.readCoaches(7))._unsafeUnwrap(), 'Erika Beispiel');
  });

  for (const empty of ['', '  ']) {
    it(`entfernt Event und Datei bei ${JSON.stringify(empty)}`, async () => {
      const fx = fixture();
      await seed(fx, 7);
      (await fx.service.changeCoaches(7, 'Max Muster'))._unsafeUnwrap();

      const written = await fx.service.changeCoaches(7, empty, 'Max Muster');

      assert.deepEqual(written._unsafeUnwrap(), { revision: 2n, projectionPending: false });
      assert.equal((await fx.files.readCoaches(7))._unsafeUnwrap(), '');
    });
  }
});

describe('TeamService: Wappen', () => {
  it('schreibt die Bilder und das Event', async () => {
    const fx = fixture();
    await seed(fx, 7);

    const written = await fx.service.uploadCrest(7, CREST);

    assert.deepEqual(written._unsafeUnwrap(), { revision: 1n, projectionPending: false });
    assert.deepEqual((await fx.service.readCrest(7, 'original'))._unsafeUnwrap().image, CREST.original);
    assert.deepEqual((await fx.service.readCrest(7, 'cropped'))._unsafeUnwrap().image, CREST.cropped);
  });

  it('schreibt für ein gelöschtes oder unbekanntes Team keine Bilder', async () => {
    const fx = fixture();
    await seed(fx, 7);
    await deleteSeeded(fx, 7);

    assert.deepEqual((await fx.service.uploadCrest(7, CREST))._unsafeUnwrapErr(), { type: 'TeamDeleted' });
    assert.deepEqual((await fx.service.uploadCrest(9, CREST))._unsafeUnwrapErr(), { type: 'TeamNotFound', teamId: 9 });
    assert.equal((await fx.files.readCrest(7, 'original'))._unsafeUnwrap(), null);
    assert.equal((await fx.files.readCrest(9, 'original'))._unsafeUnwrap(), null);
  });

  it('schreibt die Bilder nach einem Konflikt erneut, bevor das Event gespeichert wird', async () => {
    const fx = fixture({ interruptions: 1 });
    await seed(fx, 7);

    const written = await fx.service.uploadCrest(7, CREST);

    assert.deepEqual(written._unsafeUnwrap(), { revision: 2n, projectionPending: false });
    assert.equal(fx.readModels.teamSummary(7)?.hasCrest, true);
  });

  it('entfernt erst das Event, dann die Bilder', async () => {
    const fx = fixture();
    await seed(fx, 7);
    (await fx.service.uploadCrest(7, CREST))._unsafeUnwrap();

    const written = await fx.service.removeCrest(7);

    assert.deepEqual(written._unsafeUnwrap(), { revision: 2n, projectionPending: false });
    assert.equal(fx.readModels.teamSummary(7)?.hasCrest, false);
    assert.deepEqual((await fx.service.readCrest(7, 'cropped'))._unsafeUnwrapErr(), { type: 'CrestNotFound' });
  });

  it('meldet das entfernte Wappen als Erfolg, auch wenn die Bilder liegen bleiben', async () => {
    const fx = fixture({ store: new FailingFileStore('remove') });
    await seed(fx, 7);
    (await fx.service.uploadCrest(7, CREST))._unsafeUnwrap();

    assert.ok((await fx.service.removeCrest(7)).isOk());
    assert.deepEqual(fx.logged, [{ error: { type: 'FileStoreError', operation: 'remove', code: 'EACCES' }, teamId: 7 }]);
  });

  it('ändert nichts, wenn das Team kein Wappen hat', async () => {
    const fx = fixture();
    await seed(fx, 7);

    assert.deepEqual((await fx.service.removeCrest(7))._unsafeUnwrap(), { revision: 0n, projectionPending: false });
  });

  it('liest kein Wappen gelöschter und unbekannter Teams', async () => {
    const fx = fixture();
    await seed(fx, 7);
    (await fx.service.uploadCrest(7, CREST))._unsafeUnwrap();
    await deleteSeeded(fx, 7);

    assert.deepEqual((await fx.service.readCrest(7, 'cropped'))._unsafeUnwrapErr(), { type: 'TeamDeleted' });
    assert.deepEqual((await fx.service.readCrest(9, 'cropped'))._unsafeUnwrapErr(), { type: 'TeamNotFound', teamId: 9 });
  });
});

describe('TeamService.deleteTeam', () => {
  it('löscht das Team und danach seine Dateien', async () => {
    const fx = fixture();
    await seed(fx, 1);
    await seed(fx, 2, 'U17');
    (await fx.service.changeCoaches(2, 'Max Muster'))._unsafeUnwrap();

    const written = await fx.service.deleteTeam(2);

    assert.deepEqual(written._unsafeUnwrap(), { revision: 2n, projectionPending: false });
    assert.notEqual(fx.readModels.teamSummary(2)?.deletedAt, null);
    assert.equal((await fx.files.readCoaches(2))._unsafeUnwrap(), '');
  });

  it('behält das letzte nicht gelöschte Team samt Dateien', async () => {
    const fx = fixture();
    await seed(fx, 1);
    await seed(fx, 2, 'U17');
    await deleteSeeded(fx, 2);
    (await fx.service.changeCoaches(1, 'Max Muster'))._unsafeUnwrap();

    assert.deepEqual((await fx.service.deleteTeam(1))._unsafeUnwrapErr(), { type: 'LastTeam' });
    assert.equal((await fx.files.readCoaches(1))._unsafeUnwrap(), 'Max Muster');
  });

  it('ändert nichts an einem bereits gelöschten Team', async () => {
    const fx = fixture();
    await seed(fx, 1);
    await seed(fx, 2, 'U17');
    await deleteSeeded(fx, 2);

    assert.deepEqual((await fx.service.deleteTeam(2))._unsafeUnwrap(), { revision: 1n, projectionPending: false });
    assert.equal(fx.repository.saves, 1, 'save ohne neue Events schreibt nichts');
  });

  it('meldet ein unbekanntes Team', async () => {
    const fx = fixture();
    await seed(fx, 1);
    assert.deepEqual((await fx.service.deleteTeam(9))._unsafeUnwrapErr(), { type: 'TeamNotFound', teamId: 9 });
  });
});

describe('TeamService.readTeam', () => {
  it('liefert das Team mit Trainerangabe, Kennzahlen und Revision', async () => {
    const fx = fixture();
    await seed(fx, 7);
    (await fx.service.changeCoaches(7, 'Max Muster'))._unsafeUnwrap();

    assert.deepEqual((await fx.service.readTeam(7))._unsafeUnwrap(), {
      team: {
        teamId: 7,
        name: 'U19',
        season: '2026_27',
        tier: null,
        hasCrest: false,
        coaches: 'Max Muster',
        playerCount: 0,
        matchCount: 0,
        trainingCount: 0,
      },
      revision: 1n,
    });
  });

  it('meldet gelöschte und unbekannte Teams', async () => {
    const fx = fixture();
    await seed(fx, 7);
    await deleteSeeded(fx, 7);

    assert.deepEqual((await fx.service.readTeam(7))._unsafeUnwrapErr(), { type: 'TeamDeleted' });
    assert.deepEqual((await fx.service.readTeam(8))._unsafeUnwrapErr(), { type: 'TeamNotFound', teamId: 8 });
  });
});
