import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ResultAsync } from 'neverthrow';

/** Pfad unterhalb des Datenverzeichnisses als Liste von Segmenten, z. B. `['team', '7', 'coaches.txt']`. */
export type FilePath = readonly string[];

/**
 * Fehler beim Zugriff auf das Datenverzeichnis. Enthält bewusst weder Pfad noch Meldung des
 * Betriebssystems: Pfade können personenbezogen sein (die Trainer-Id ist eine E-Mail, 5.4.1),
 * und der Fehler landet im Log. Der Fehlercode (z. B. `EACCES`) reicht zur Diagnose.
 */
export type FileStoreError = { type: 'FileStoreError'; operation: 'read' | 'write' | 'remove'; code: string };

/**
 * Datenverzeichnis für personenbezogene Daten, Wappen und Einstellungen (5.4.2).
 * Implementierungen verhalten sich gleich; das prüfen dieselben Tests für alle Implementierungen.
 */
export type FileStore = {
  /** Liest eine Datei; eine fehlende Datei ist kein Fehler, sondern `null` (5.4.6). */
  read(path: FilePath): ResultAsync<Buffer | null, FileStoreError>;
  /** Schreibt eine Datei atomar und legt fehlende Verzeichnisse an. */
  write(path: FilePath, data: Uint8Array | string): ResultAsync<void, FileStoreError>;
  exists(path: FilePath): ResultAsync<boolean, FileStoreError>;
  /** Entfernt eine Datei oder ein Verzeichnis samt Inhalt; was fehlt, ist schon entfernt. */
  remove(path: FilePath): ResultAsync<void, FileStoreError>;
};

/**
 * Lässt nur einfache Namen als Segment zu, damit kein Pfad aus dem Datenverzeichnis herausführt.
 * Die Segmente stammen aus geprüften IDs; ein unzulässiges Segment ist ein Programmierfehler.
 */
export function assertSafePath(path: FilePath): void {
  for (const segment of path) {
    if (segment === '' || segment === '.' || segment === '..' || /[/\\\0]/.test(segment)) {
      throw new Error('Unzulässiges Pfadsegment im Datenverzeichnis');
    }
  }
}

function errorCode(error: unknown): string {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : 'UNKNOWN';
}

/** Fehlt die Datei oder ein Verzeichnis davor, gilt sie als nicht vorhanden. */
function isMissing(error: unknown): boolean {
  const code = errorCode(error);
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/** `FileStore` auf dem Dateisystem unterhalb von `DATA_DIR`. */
export class NodeFileStore implements FileStore {
  readonly #baseDir: string;

  constructor(baseDir: string) {
    this.#baseDir = baseDir;
  }

  #resolve(path: FilePath): string {
    assertSafePath(path);
    return join(this.#baseDir, ...path);
  }

  read(path: FilePath): ResultAsync<Buffer | null, FileStoreError> {
    const file = this.#resolve(path);
    const readOrNull = readFile(file).catch((error: unknown) => {
      if (isMissing(error)) return null;
      throw error;
    });
    return ResultAsync.fromPromise(readOrNull, (error) => fileStoreError('read', error));
  }

  /**
   * Schreibt zuerst eine temporäre Datei im selben Verzeichnis und benennt sie dann um. Wer liest,
   * sieht so immer den alten oder den neuen Inhalt, nie eine halb geschriebene Datei.
   */
  write(path: FilePath, data: Uint8Array | string): ResultAsync<void, FileStoreError> {
    const file = this.#resolve(path);
    // Im selben Verzeichnis, weil das Umbenennen nur innerhalb eines Dateisystems atomar ist.
    // Die UUID trennt gleichzeitige Schreibvorgänge auf dieselbe Datei.
    const temporary = `${file}.${randomUUID()}.tmp`;
    const writeAtomically = async () => {
      await mkdir(dirname(file), { recursive: true });
      try {
        // Bricht das Schreiben ab, bleibt die bisherige Datei unberührt. `wx` überschreibt nie.
        await writeFile(temporary, data, { flag: 'wx' });
        // Ersetzt die Datei in einem Schritt: Lesende sehen den alten oder den neuen Inhalt.
        await rename(temporary, file);
      } catch (error) {
        // Keine halb geschriebene temporäre Datei zurücklassen; der Fehler bleibt bestehen.
        await rm(temporary, { force: true });
        throw error;
      }
    };
    return ResultAsync.fromPromise(writeAtomically(), (error) => fileStoreError('write', error));
  }

  exists(path: FilePath): ResultAsync<boolean, FileStoreError> {
    const file = this.#resolve(path);
    const found = stat(file).then(
      () => true,
      (error: unknown) => {
        if (isMissing(error)) return false;
        throw error;
      },
    );
    return ResultAsync.fromPromise(found, (error) => fileStoreError('read', error));
  }

  remove(path: FilePath): ResultAsync<void, FileStoreError> {
    const file = this.#resolve(path);
    return ResultAsync.fromPromise(rm(file, { recursive: true, force: true }), (error) =>
      fileStoreError('remove', error),
    );
  }
}

function fileStoreError(operation: FileStoreError['operation'], error: unknown): FileStoreError {
  return { type: 'FileStoreError', operation, code: errorCode(error) };
}
