import { okAsync, type ResultAsync } from 'neverthrow';
import { assertSafePath, type FilePath, type FileStore, type FileStoreError } from '../../src/repositories/fileStore.ts';

/** `FileStore` im Speicher für Tests; verhält sich wie `NodeFileStore`. */
export class InMemoryFileStore implements FileStore {
  readonly #files = new Map<string, Buffer>();

  read(path: FilePath): ResultAsync<Buffer | null, FileStoreError> {
    const content = this.#files.get(key(path));
    return okAsync(content ? Buffer.from(content) : null);
  }

  write(path: FilePath, data: Uint8Array | string): ResultAsync<void, FileStoreError> {
    this.#files.set(key(path), Buffer.from(data));
    return okAsync(undefined);
  }

  exists(path: FilePath): ResultAsync<boolean, FileStoreError> {
    const prefix = `${key(path)}/`;
    return okAsync(this.#files.has(key(path)) || [...this.#files.keys()].some((file) => file.startsWith(prefix)));
  }

  remove(path: FilePath): ResultAsync<void, FileStoreError> {
    const prefix = `${key(path)}/`;
    for (const file of [...this.#files.keys()]) {
      if (file === key(path) || file.startsWith(prefix)) this.#files.delete(file);
    }
    return okAsync(undefined);
  }
}

function key(path: FilePath): string {
  assertSafePath(path);
  return path.join('/');
}
