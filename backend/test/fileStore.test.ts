import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { NodeFileStore } from '../src/repositories/fileStore.ts';
import { describeFileStore } from './helpers/fileStoreContract.ts';
import { InMemoryFileStore } from './helpers/inMemoryFileStore.ts';

const temporaryDirs: string[] = [];

async function freshDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'kaderblick-'));
  temporaryDirs.push(dir);
  return dir;
}

after(async () => {
  await Promise.all(temporaryDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describeFileStore('InMemoryFileStore', async () => new InMemoryFileStore());
describeFileStore('NodeFileStore', async () => new NodeFileStore(await freshDir()));

describe('NodeFileStore auf dem Dateisystem', () => {
  let dir: string;
  let store: NodeFileStore;

  before(async () => {
    dir = await freshDir();
    store = new NodeFileStore(dir);
  });

  it('legt die Datei unter dem Datenverzeichnis ab und lässt keine temporäre Datei zurück', async () => {
    (await store.write(['team', '7', 'coaches.txt'], 'Max Muster'))._unsafeUnwrap();
    assert.deepEqual(await readdir(join(dir, 'team', '7')), ['coaches.txt']);
  });

  it('meldet einen Schreibfehler nur mit Fehlercode, ohne Pfad', async () => {
    await writeFile(join(dir, 'trainer'), 'eine Datei statt eines Verzeichnisses');
    const error = (await store.write(['trainer', 'max.muster@example.org', 'settings.json'], '{}'))._unsafeUnwrapErr();

    assert.equal(error.type, 'FileStoreError');
    assert.equal(error.operation, 'write');
    assert.match(error.code, /^E[A-Z]+$/);
    assert.doesNotMatch(JSON.stringify(error), /max\.muster|kaderblick-/);
  });

  it('lässt nach einem gescheiterten Umbenennen keine temporäre Datei zurück', async () => {
    // Ein Verzeichnis lässt sich nicht durch eine Datei ersetzen.
    (await store.write(['player', 'p', 'photo.jpg', 'blocker'], 'x'))._unsafeUnwrap();
    const error = (await store.write(['player', 'p', 'photo.jpg'], 'x'))._unsafeUnwrapErr();

    assert.equal(error.operation, 'write');
    assert.deepEqual(await readdir(join(dir, 'player', 'p')), ['photo.jpg']);
  });
});
