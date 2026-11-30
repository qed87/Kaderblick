import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { FileStore } from '../../src/repositories/fileStore.ts';

/**
 * Gemeinsame Tests für jede `FileStore`-Implementierung (Liskov): Alle Varianten müssen sich
 * gleich verhalten.
 */
export function describeFileStore(name: string, setup: () => Promise<FileStore>): void {
  describe(name, () => {
    let store: FileStore;

    beforeEach(async () => {
      store = await setup();
    });

    it('liest eine geschriebene Datei und legt fehlende Verzeichnisse an', async () => {
      (await store.write(['team', '7', 'coaches.txt'], 'Max Muster'))._unsafeUnwrap();
      assert.equal((await store.read(['team', '7', 'coaches.txt']))._unsafeUnwrap()?.toString('utf8'), 'Max Muster');
    });

    it('liest Binärdaten unverändert', async () => {
      const bytes = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0xd9]);
      (await store.write(['team', '7', 'crest.jpg'], bytes))._unsafeUnwrap();
      assert.deepEqual((await store.read(['team', '7', 'crest.jpg']))._unsafeUnwrap(), bytes);
    });

    it('überschreibt eine vorhandene Datei', async () => {
      (await store.write(['notes.txt'], 'alt'))._unsafeUnwrap();
      (await store.write(['notes.txt'], 'neu'))._unsafeUnwrap();
      assert.equal((await store.read(['notes.txt']))._unsafeUnwrap()?.toString('utf8'), 'neu');
    });

    it('liefert null für eine fehlende Datei, auch ohne ihr Verzeichnis', async () => {
      assert.equal((await store.read(['team', '8', 'coaches.txt']))._unsafeUnwrap(), null);
    });

    it('liefert null, wenn ein Teil des Pfades eine Datei ist', async () => {
      (await store.write(['team'], 'keine Verzeichnis'))._unsafeUnwrap();
      assert.equal((await store.read(['team', '7', 'coaches.txt']))._unsafeUnwrap(), null);
    });

    it('erkennt vorhandene und fehlende Dateien', async () => {
      (await store.write(['player', 'a', 'photo.jpg'], 'x'))._unsafeUnwrap();
      assert.equal((await store.exists(['player', 'a', 'photo.jpg']))._unsafeUnwrap(), true);
      assert.equal((await store.exists(['player', 'a', 'photo-cropped.jpg']))._unsafeUnwrap(), false);
    });

    it('entfernt eine Datei', async () => {
      (await store.write(['team', '7', 'coaches.txt'], 'x'))._unsafeUnwrap();
      (await store.remove(['team', '7', 'coaches.txt']))._unsafeUnwrap();
      assert.equal((await store.read(['team', '7', 'coaches.txt']))._unsafeUnwrap(), null);
    });

    it('entfernt ein Verzeichnis samt Inhalt und lässt Nachbarn stehen', async () => {
      (await store.write(['team', '7', 'coaches.txt'], 'x'))._unsafeUnwrap();
      (await store.write(['team', '7', 'appointment', 'a', 'notes.txt'], 'x'))._unsafeUnwrap();
      (await store.write(['team', '70', 'coaches.txt'], 'y'))._unsafeUnwrap();

      (await store.remove(['team', '7']))._unsafeUnwrap();
      assert.equal((await store.exists(['team', '7']))._unsafeUnwrap(), false);
      assert.equal((await store.read(['team', '7', 'appointment', 'a', 'notes.txt']))._unsafeUnwrap(), null);
      assert.equal((await store.read(['team', '70', 'coaches.txt']))._unsafeUnwrap()?.toString('utf8'), 'y');
    });

    it('entfernt Fehlendes ohne Fehler', async () => {
      assert.ok((await store.remove(['team', '9'])).isOk());
    });

    for (const segment of ['..', '.', '', 'a/b', 'a\\b', 'a\0b']) {
      it(`weist das Pfadsegment ${JSON.stringify(segment)} als Programmierfehler ab`, () => {
        assert.throws(() => store.read(['team', segment, 'coaches.txt']), /Unzulässiges Pfadsegment/);
        assert.throws(() => store.write(['team', segment], 'x'), /Unzulässiges Pfadsegment/);
        assert.throws(() => store.remove([segment]), /Unzulässiges Pfadsegment/);
      });
    }
  });
}
