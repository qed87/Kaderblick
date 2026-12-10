import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ReadModels } from '../src/projections/readModels.ts';
import { DEFAULT_SETTINGS, TrainerSettingsFiles } from '../src/repositories/trainerSettings.ts';
import { SettingsService } from '../src/services/settingsService.ts';
import { SESSION_COOKIE } from '../src/plugins/authentication.ts';
import { buildTestApp, testConfig } from './helpers/app.ts';
import { FailingFileStore } from './helpers/failingFileStore.ts';
import { InMemoryFileStore } from './helpers/inMemoryFileStore.ts';

const TRAINER = 'max.muster@example.org';

function teams(...entries: { teamId: number; name: string; season: string; deleted?: boolean }[]): ReadModels {
  const readModels = new ReadModels();
  for (const { teamId, name, season, deleted } of entries) {
    const recordedAt = new Date('2026-12-01T00:00:00Z');
    readModels.apply({ teamId, revision: 0n, recordedAt, event: { type: 'TeamCreated', data: { teamId, name, season, tier: null } } });
    if (deleted) readModels.apply({ teamId, revision: 1n, recordedAt, event: { type: 'TeamDeleted', data: {} } });
  }
  return readModels;
}

describe('SettingsService.read', () => {
  it('liefert die Standardwerte, solange es kein Team gibt, und schreibt nichts', async () => {
    const files = new FailingFileStore('write');
    const settings = await new SettingsService(new TrainerSettingsFiles(files), teams()).read(TRAINER);
    assert.deepEqual(settings._unsafeUnwrap(), DEFAULT_SETTINGS);
  });

  it('meldet einen Fehler beim Lesen', async () => {
    const service = new SettingsService(new TrainerSettingsFiles(new FailingFileStore('read')), teams());
    assert.deepEqual((await service.read(TRAINER))._unsafeUnwrapErr(), { type: 'FileStoreError', operation: 'read', code: 'EIO' });
  });

  it('meldet einen Fehler beim Speichern des neuen aktiven Teams', async () => {
    const service = new SettingsService(
      new TrainerSettingsFiles(new FailingFileStore('write')),
      teams({ teamId: 1, name: 'U19', season: '2026_27' }),
    );
    assert.equal((await service.read(TRAINER))._unsafeUnwrapErr().type, 'FileStoreError');
  });
});

describe('SettingsService.change', () => {
  const overview = teams({ teamId: 1, name: 'U19', season: '2026_27' }, { teamId: 2, name: 'U17', season: '2026_27', deleted: true });

  it('ändert ein Feld und speichert alle Werte', async () => {
    const files = new TrainerSettingsFiles(new InMemoryFileStore());
    const settings = await new SettingsService(files, overview).change(TRAINER, { field: 'theme', value: 'dark' });
    assert.deepEqual(settings._unsafeUnwrap(), { activeTeamId: 1, trainingDuration: 90, theme: 'dark' });
    assert.deepEqual((await files.read(TRAINER))._unsafeUnwrap(), settings._unsafeUnwrap());
  });

  it('lehnt ein unbekanntes Team ab', async () => {
    const service = new SettingsService(new TrainerSettingsFiles(new InMemoryFileStore()), overview);
    const result = await service.change(TRAINER, { field: 'activeTeamId', value: 9 });
    assert.deepEqual(result._unsafeUnwrapErr(), { type: 'TeamNotFound', teamId: 9 });
  });

  it('lehnt ein gelöschtes Team ab', async () => {
    const service = new SettingsService(new TrainerSettingsFiles(new InMemoryFileStore()), overview);
    const result = await service.change(TRAINER, { field: 'activeTeamId', value: 2 });
    assert.deepEqual(result._unsafeUnwrapErr(), { type: 'TeamDeleted' });
  });

  for (const failing of ['read', 'write'] as const) {
    it(`meldet einen Fehler beim ${failing === 'read' ? 'Lesen' : 'Schreiben'}`, async () => {
      const service = new SettingsService(new TrainerSettingsFiles(new FailingFileStore(failing)), overview);
      const result = await service.change(TRAINER, { field: 'trainingDuration', value: 60 });
      assert.equal(result._unsafeUnwrapErr().type, 'FileStoreError');
    });
  }
});

describe('SettingsService.activate', () => {
  it('macht ein Team aktiv, das die Team-Übersicht noch nicht kennt, und behält die übrigen Werte', async () => {
    const files = new TrainerSettingsFiles(new InMemoryFileStore());
    (await files.write(TRAINER, { activeTeamId: 1, trainingDuration: 60, theme: 'dark' }))._unsafeUnwrap();

    (await new SettingsService(files, teams()).activate(TRAINER, 5))._unsafeUnwrap();

    assert.deepEqual((await files.read(TRAINER))._unsafeUnwrap(), { activeTeamId: 5, trainingDuration: 60, theme: 'dark' });
  });

  it('meldet einen Fehler beim Schreiben', async () => {
    const service = new SettingsService(new TrainerSettingsFiles(new FailingFileStore('write')), teams());
    assert.equal((await service.activate(TRAINER, 5))._unsafeUnwrapErr().type, 'FileStoreError');
  });
});

describe('Einstellungen über die API', () => {
  it('melden einen Fehler der Ablage als 500 ohne Details', async () => {
    const fastify = await buildTestApp({ fileStore: new FailingFileStore('read') });
    try {
      const login = await fastify.inject({ method: 'POST', url: '/api/v1/session', payload: { accessKey: testConfig.trainers[0]?.accessKey } });
      const session = login.cookies.find((cookie) => cookie.name === SESSION_COOKIE)?.value ?? '';

      const response = await fastify.inject({ method: 'GET', url: '/api/v1/me/settings', cookies: { [SESSION_COOKIE]: session } });

      assert.equal(response.statusCode, 500);
      assert.equal(response.json<{ type: string }>().type, 'InternalError');
      assert.doesNotMatch(response.body, /EIO|max\.muster/);
    } finally {
      await fastify.close();
    }
  });
});
