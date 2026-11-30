import { err, ok, Result, type ResultAsync } from 'neverthrow';
import { playerIdSchema, type PlayerId } from '../schemas/ids.ts';
import { type PlayerProfile, playerProfileSchema } from '../schemas/playerProfile.ts';
import type { FilePath, FileStore, FileStoreError } from './fileStore.ts';
import type { ImagePair, ImageVariant } from './jpeg.ts';

export type PlayerFilesError = FileStoreError | { type: 'InvalidProfile'; playerId: PlayerId };

/** Profil, wie es ausgeliefert wird: Fehlt `profile.json`, ist der Spieler gelöscht (5.4.6). */
export type DisplayedProfile = {
  firstName: string;
  lastName: string;
  birthDate: string | null;
  strongFoot: PlayerProfile['strongFoot'];
};

const DELETED_PLAYER: DisplayedProfile = { firstName: '', lastName: 'Gelöschter Spieler', birthDate: null, strongFoot: null };

/** Setzt für ein fehlendes Profil die Standardwerte ein; die Spielersuche braucht dagegen `null`. */
export function profileOrDeletedPlayer(profile: PlayerProfile | null): DisplayedProfile {
  return profile ?? DELETED_PLAYER;
}

function playerDir(playerId: PlayerId): FilePath {
  // Die ID wird Teil eines Pfades: nur echte UUIDs zulassen.
  return ['player', playerIdSchema.parse(playerId)];
}

const PHOTO_FILES: Record<ImageVariant, string> = { original: 'photo.jpg', cropped: 'photo-cropped.jpg' };

function photoPath(playerId: PlayerId, variant: ImageVariant): FilePath {
  return [...playerDir(playerId), PHOTO_FILES[variant]];
}

function profilePath(playerId: PlayerId): FilePath {
  return [...playerDir(playerId), 'profile.json'];
}

/** Profil und Fotos eines Spielers unter `player/{playerId}/` (5.4.2). */
export class PlayerFiles {
  readonly #store: FileStore;

  constructor(store: FileStore) {
    this.#store = store;
  }

  /** `null`, wenn das Profil fehlt, z. B. weil der Spieler gelöscht wurde. */
  readProfile(playerId: PlayerId): ResultAsync<PlayerProfile | null, PlayerFilesError> {
    return this.#store.read(profilePath(playerId)).andThen((content) => {
      if (content === null) return ok(null);
      const invalid = { type: 'InvalidProfile', playerId } as const;
      return Result.fromThrowable(
        (): unknown => JSON.parse(content.toString('utf8')),
        () => invalid,
      )().andThen((json) => {
        const parsed = playerProfileSchema.safeParse(json);
        return parsed.success ? ok(parsed.data) : err(invalid);
      });
    });
  }

  /** Eingerückt, damit der Betreiber Profile bei einer Löschanfrage durchsuchen kann (8.4). */
  writeProfile(playerId: PlayerId, profile: PlayerProfile): ResultAsync<void, PlayerFilesError> {
    return this.#store.write(profilePath(playerId), `${JSON.stringify(profile, null, 2)}\n`);
  }

  readPhoto(playerId: PlayerId, variant: ImageVariant): ResultAsync<Buffer | null, PlayerFilesError> {
    return this.#store.read(photoPath(playerId, variant));
  }

  /** Der Zuschnitt wird zuletzt geschrieben und zuerst entfernt: Ist er da, ist das Foto vollständig. */
  hasPhoto(playerId: PlayerId): ResultAsync<boolean, PlayerFilesError> {
    return this.#store.exists(photoPath(playerId, 'cropped'));
  }

  writePhoto(playerId: PlayerId, photo: ImagePair): ResultAsync<void, PlayerFilesError> {
    return this.#store
      .write(photoPath(playerId, 'original'), photo.original)
      .andThen(() => this.#store.write(photoPath(playerId, 'cropped'), photo.cropped));
  }

  removePhoto(playerId: PlayerId): ResultAsync<void, PlayerFilesError> {
    return this.#store
      .remove(photoPath(playerId, 'cropped'))
      .andThen(() => this.#store.remove(photoPath(playerId, 'original')));
  }
}
