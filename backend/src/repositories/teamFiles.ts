import type { ResultAsync } from 'neverthrow';
import { teamIdSchema, type TeamId } from '../schemas/ids.ts';
import type { FilePath, FileStore, FileStoreError } from './fileStore.ts';
import type { ImagePair, ImageVariant } from './jpeg.ts';

export function teamDir(teamId: TeamId): FilePath {
  // Die ID wird Teil eines Pfades: nur echte Team-Nummern zulassen.
  return ['team', String(teamIdSchema.parse(teamId))];
}

const CREST_FILES: Record<ImageVariant, string> = { original: 'crest.jpg', cropped: 'crest-cropped.jpg' };

function crestPath(teamId: TeamId, variant: ImageVariant): FilePath {
  return [...teamDir(teamId), CREST_FILES[variant]];
}

function coachesPath(teamId: TeamId): FilePath {
  return [...teamDir(teamId), 'coaches.txt'];
}

/** Wappen und Trainerangabe eines Teams unter `team/{teamId}/` (5.4.2). */
export class TeamFiles {
  readonly #store: FileStore;

  constructor(store: FileStore) {
    this.#store = store;
  }

  readCrest(teamId: TeamId, variant: ImageVariant): ResultAsync<Buffer | null, FileStoreError> {
    return this.#store.read(crestPath(teamId, variant));
  }

  writeCrest(teamId: TeamId, crest: ImagePair): ResultAsync<void, FileStoreError> {
    return this.#store
      .write(crestPath(teamId, 'original'), crest.original)
      .andThen(() => this.#store.write(crestPath(teamId, 'cropped'), crest.cropped));
  }

  removeCrest(teamId: TeamId): ResultAsync<void, FileStoreError> {
    return this.#store
      .remove(crestPath(teamId, 'cropped'))
      .andThen(() => this.#store.remove(crestPath(teamId, 'original')));
  }

  /** Leer, wenn keine Trainerangabe gespeichert ist (5.4.6). */
  readCoaches(teamId: TeamId): ResultAsync<string, FileStoreError> {
    return this.#store.read(coachesPath(teamId)).map((content) => content?.toString('utf8') ?? '');
  }

  writeCoaches(teamId: TeamId, coaches: string): ResultAsync<void, FileStoreError> {
    return this.#store.write(coachesPath(teamId), coaches);
  }

  removeCoaches(teamId: TeamId): ResultAsync<void, FileStoreError> {
    return this.#store.remove(coachesPath(teamId));
  }

  /** Entfernt alle Dateien des Teams, auch Notizen und Kommentare (nach `TeamDeleted`, 5.4.4). */
  removeTeam(teamId: TeamId): ResultAsync<void, FileStoreError> {
    return this.#store.remove(teamDir(teamId));
  }
}
