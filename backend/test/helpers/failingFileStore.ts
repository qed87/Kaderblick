import { errAsync, type ResultAsync } from 'neverthrow';
import type { FilePath, FileStoreError } from '../../src/repositories/fileStore.ts';
import { InMemoryFileStore } from './inMemoryFileStore.ts';

/** Ablage, bei der Lesen oder Schreiben fehlschlägt, z. B. weil die Platte voll ist. */
export class FailingFileStore extends InMemoryFileStore {
  readonly failing: 'read' | 'write';

  constructor(failing: 'read' | 'write') {
    super();
    this.failing = failing;
  }

  override read(path: FilePath): ResultAsync<Buffer | null, FileStoreError> {
    return this.failing === 'read' ? errAsync({ type: 'FileStoreError', operation: 'read', code: 'EIO' }) : super.read(path);
  }

  override write(path: FilePath, data: Uint8Array | string): ResultAsync<void, FileStoreError> {
    return this.failing === 'write'
      ? errAsync({ type: 'FileStoreError', operation: 'write', code: 'ENOSPC' })
      : super.write(path, data);
  }
}
