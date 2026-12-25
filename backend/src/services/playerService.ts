import { err, ok, type Result } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import { unlessEditConflict } from '../domain/values.ts';
import type { ReadModels } from '../projections/readModels.ts';
import type { FileStoreError } from '../repositories/fileStore.ts';
import type { ImagePair, ImageVariant } from '../repositories/jpeg.ts';
import type { DisplayedProfile, PlayerFiles, PlayerFilesError } from '../repositories/playerFiles.ts';
import type { PlayerId, TeamId } from '../schemas/ids.ts';
import type { PlayerProfile } from '../schemas/playerProfile.ts';
import type { ServiceLog } from './serviceLog.ts';
import { readPlayers } from './squadPlayers.ts';
import type { PlayerNotFoundError } from './squadService.ts';
import { saveTeam, type TeamWriteDependencies } from './teamWrites.ts';

/** Einzelne Felder eines beschädigten Profils lassen sich nicht ändern (4.2.3). */
export type ProfileUnreadableError = { type: 'ProfileUnreadable'; playerId: PlayerId };
export type PhotoNotFoundError = { type: 'PhotoNotFound'; playerId: PlayerId };

export type PlayerServiceError =
  | DomainError
  | PlayerFilesError
  | PlayerNotFoundError
  | ProfileUnreadableError
  | PhotoNotFoundError;

/** Ein Spieler unabhängig von einem Team. */
export type PlayerView = { playerId: PlayerId; hasPhoto: boolean } & DisplayedProfile;

export type FoundPlayer = PlayerView & { teams: { teamId: TeamId; name: string; season: string }[] };

export type ProfileChange = {
  [Field in keyof PlayerProfile]: { field: Field; value: PlayerProfile[Field]; previous: PlayerProfile[Field] };
}[keyof PlayerProfile];

/** Ergebnis einer Profiländerung; sie betrifft mehrere Teams und hat deshalb keine einzelne Revision. */
export type PlayerWritten = { player: PlayerView; projectionPending: boolean };

export type PlayerServiceDependencies = TeamWriteDependencies & {
  readModels: Pick<ReadModels, 'playersInActiveTeams' | 'teamIdsOf' | 'teamSummary'>;
  playerFiles: PlayerFiles;
  log: ServiceLog;
};

/**
 * Spielersuche, Profil und Foto (4.2.1, 4.2.3, 6.2.3). Diese Daten liegen nur in Dateien und gelten
 * in allen Teams des Spielers. Nach jeder Änderung vermerkt der Service `PlayerProfileChanged` in
 * diesen Teams, damit andere Trainer sie über das Polling erkennen.
 */
export class PlayerService {
  readonly #deps: PlayerServiceDependencies;
  /** Letzter laufender Vorgang je Spieler, siehe `#exclusive`. */
  readonly #running = new Map<PlayerId, Promise<unknown>>();

  constructor(deps: PlayerServiceDependencies) {
    this.#deps = deps;
  }

  /**
   * Sucht in Vorname und Name der Spieler aller nicht gelöschten Teams, ohne die des Teams
   * `excludeTeamId`. Spieler ohne lesbares Profil haben keinen Namen und werden nicht gefunden.
   */
  async search(text: string, excludeTeamId?: TeamId): Promise<Result<FoundPlayer[], FileStoreError>> {
    const { readModels, playerFiles, log } = this.#deps;
    const candidates = readModels.playersInActiveTeams(excludeTeamId).map((playerId) => ({ playerId }));
    const players = await readPlayers(candidates, playerFiles, log);
    if (players.isErr()) return err(players.error);

    const wanted = text.toLocaleLowerCase('de');
    const found = players.value
      .filter(({ profileStatus, firstName, lastName }) => {
        const names = [`${firstName} ${lastName}`, `${lastName} ${firstName}`];
        return profileStatus === 'ok' && names.some((name) => name.toLocaleLowerCase('de').includes(wanted));
      })
      .sort((a, b) => a.lastName.localeCompare(b.lastName, 'de') || a.firstName.localeCompare(b.firstName, 'de'));

    return ok(
      found.map((player) => ({
        ...player,
        teams: readModels.teamIdsOf(player.playerId).flatMap((teamId) => {
          const team = readModels.teamSummary(teamId);
          return team ? [{ teamId, name: team.name, season: team.season }] : [];
        }),
      })),
    );
  }

  /** Ändert ein Feld des Profils in allen Teams des Spielers. */
  changeProfile(playerId: PlayerId, change: ProfileChange): Promise<Result<PlayerWritten, PlayerServiceError>> {
    return this.#exclusive(playerId, async () => {
      const read = await this.#deps.playerFiles.readProfile(playerId);
      if (read.isErr()) {
        return err(read.error.type === 'InvalidProfile' ? { type: 'ProfileUnreadable', playerId } : read.error);
      }
      const profile = read.value;
      if (profile === null) return err({ type: 'PlayerNotFound', playerId });

      const { field, value, previous } = change;
      const current = profile[field];
      const checked = unlessEditConflict({ field, current, value, previous }, () => ok(undefined));
      if (checked.isErr()) return err(checked.error);
      if (value === current) return this.#written(playerId, false);

      return this.#replaceProfile(playerId, { ...profile, [field]: value });
    });
  }

  /**
   * Ersetzt ein beschädigtes Profil vollständig. Hat ein anderer Trainer es inzwischen repariert,
   * ist das ein Bearbeitungskonflikt: Seine Eingaben gehen nicht unbemerkt verloren.
   */
  repairProfile(playerId: PlayerId, profile: PlayerProfile): Promise<Result<PlayerWritten, PlayerServiceError>> {
    return this.#exclusive(playerId, async () => {
      const read = await this.#deps.playerFiles.readProfile(playerId);
      if (read.isErr()) {
        return read.error.type === 'InvalidProfile' ? this.#replaceProfile(playerId, profile) : err(read.error);
      }
      if (read.value === null) return err({ type: 'PlayerNotFound', playerId });
      return err({ type: 'EditConflict', field: 'profileStatus', currentValue: 'ok' });
    });
  }

  async readPhoto(playerId: PlayerId, variant: ImageVariant): Promise<Result<Buffer, PlayerServiceError>> {
    const photo = await this.#deps.playerFiles.readPhoto(playerId, variant);
    if (photo.isErr()) return err(photo.error);
    if (photo.value === null) return err({ type: 'PhotoNotFound', playerId });
    return ok(photo.value);
  }

  uploadPhoto(playerId: PlayerId, photo: ImagePair): Promise<Result<PlayerWritten, PlayerServiceError>> {
    return this.#exclusive(playerId, async () => {
      const exists = await this.#deps.playerFiles.exists(playerId);
      if (exists.isErr()) return err(exists.error);
      if (!exists.value) return err({ type: 'PlayerNotFound', playerId });

      const saved = await this.#deps.playerFiles.writePhoto(playerId, photo);
      if (saved.isErr()) return err(saved.error);
      return this.#written(playerId, await this.#noteProfileChanged(playerId));
    });
  }

  /**
   * Entfernt das Foto; ohne Foto passiert nichts. Anders als sonst wird die Datei vor dem Event
   * gelöscht (5.4.3): Ob es ein Foto gibt, sagt nur die Datei. Andersherum könnte ein anderer
   * Trainer die neue Revision schon mit dem alten Foto laden und behielte es.
   */
  removePhoto(playerId: PlayerId): Promise<Result<PlayerWritten, PlayerServiceError>> {
    return this.#exclusive(playerId, async () => {
      const hasPhoto = await this.#deps.playerFiles.hasPhoto(playerId);
      if (hasPhoto.isErr()) return err(hasPhoto.error);

      const removed = await this.#deps.playerFiles.removePhoto(playerId);
      if (removed.isErr()) return err(removed.error);
      return this.#written(playerId, hasPhoto.value && (await this.#noteProfileChanged(playerId)));
    });
  }

  async #replaceProfile(playerId: PlayerId, profile: PlayerProfile): Promise<Result<PlayerWritten, PlayerServiceError>> {
    const saved = await this.#deps.playerFiles.writeProfile(playerId, profile);
    if (saved.isErr()) return err(saved.error);
    return this.#written(playerId, await this.#noteProfileChanged(playerId));
  }

  /**
   * Schreibt `PlayerProfileChanged` nacheinander in jedes Team des Spielers (5.1). Die Datei ist
   * schon geändert: Scheitert ein Team, bekommen die übrigen ihr Event trotzdem, und der Vorgang
   * gilt als gelungen. Liefert, ob Read-Models noch nachlaufen.
   */
  async #noteProfileChanged(playerId: PlayerId): Promise<boolean> {
    let pending = false;
    for (const teamId of this.#deps.readModels.teamIdsOf(playerId)) {
      const written = await saveTeam(this.#deps, teamId, async (team) =>
        team.noteProfileChanged(playerId).map(() => 'changed' as const),
      );
      if (written.isOk()) {
        pending ||= written.value.projectionPending;
      } else if (written.error.type !== 'PlayerNotInSquad' && written.error.type !== 'TeamDeleted') {
        // Inzwischen entfernte Spieler und gelöschte Teams brauchen kein Event mehr.
        this.#deps.log.error({ error: written.error, teamId, playerId }, 'Profiländerung konnte nicht vermerkt werden');
      }
    }
    return pending;
  }

  async #written(playerId: PlayerId, projectionPending: boolean): Promise<Result<PlayerWritten, PlayerServiceError>> {
    const players = await readPlayers([{ playerId }], this.#deps.playerFiles, this.#deps.log);
    if (players.isErr()) return err(players.error);
    const [player] = players.value;
    return player ? ok({ player, projectionPending }) : err({ type: 'PlayerNotFound', playerId });
  }

  /**
   * Führt Änderungen an einem Spieler nacheinander aus. `profile.json` wird als Ganzes geschrieben;
   * zwei gleichzeitige Änderungen verschiedener Felder würden sich sonst überschreiben.
   */
  async #exclusive<T>(playerId: PlayerId, change: () => Promise<T>): Promise<T> {
    const before = this.#running.get(playerId) ?? Promise.resolve();
    const current = before.then(change, change);
    this.#running.set(playerId, current);
    try {
      return await current;
    } finally {
      if (this.#running.get(playerId) === current) this.#running.delete(playerId);
    }
  }
}
