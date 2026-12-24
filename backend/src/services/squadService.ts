import { randomUUID } from 'node:crypto';
import { err, ok, type Result, type ResultAsync } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import type { ReadModels } from '../projections/readModels.ts';
import type { SquadEntry } from '../projections/teamReadModel.ts';
import type { AppointmentFiles } from '../repositories/appointmentFiles.ts';
import type { PlayerFiles, PlayerFilesError } from '../repositories/playerFiles.ts';
import { profileOrDeletedPlayer, type DisplayedProfile } from '../repositories/playerFiles.ts';
import type { ImagePair } from '../repositories/jpeg.ts';
import type { Revision, TeamRepository, TeamRepositoryError } from '../repositories/teamRepository.ts';
import type { AppointmentId, PlayerId, TeamId } from '../schemas/ids.ts';
import type { Position } from '../schemas/fieldValues.ts';
import type { PlayerProfile } from '../schemas/playerProfile.ts';

export type SquadWriteError = DomainError | TeamRepositoryError | PlayerFilesError;

export type SquadServiceError = SquadWriteError;

export type SquadWritten = { revision: Revision; projectionPending: boolean };

export type WaitForRevision = (teamId: TeamId, revision: Revision) => Promise<boolean>;

/** Kaderspieler mit aufgelöstem Profil (6.2.3). */
export type SquadPlayerView = SquadEntry & DisplayedProfile & { hasPhoto: boolean };

export type NewPlayerInput = PlayerProfile & {
  shirtNumber?: number | null;
  position?: Position | null;
};

export type SquadFieldChange =
  | { field: 'shirtNumber'; value: number | null; previous: number | null }
  | { field: 'position'; value: Position | null; previous: Position | null }
  | { field: 'active'; value: boolean; previous: boolean };

export type SquadServiceDependencies = {
  repository: TeamRepository;
  waitForRevision: WaitForRevision;
  readModels: Pick<ReadModels, 'teamSummary' | 'activeTeam' | 'revision'>;
  playerFiles: PlayerFiles;
  appointmentFiles: AppointmentFiles;
};

/**
 * Kader lesen und bestehende Spieler hinzufügen (4.2, 6.2.3).
 *
 * Schreibvorgänge folgen dem Muster aus TeamService: laden, Geschäftsmethode, speichern,
 * einmal wiederholen bei ConcurrencyConflict, auf Projektion warten.
 */
export class SquadService {
  readonly #repository: TeamRepository;
  readonly #waitForRevision: WaitForRevision;
  readonly #readModels: SquadServiceDependencies['readModels'];
  readonly #playerFiles: PlayerFiles;
  readonly #appointmentFiles: AppointmentFiles;

  constructor(deps: SquadServiceDependencies) {
    this.#repository = deps.repository;
    this.#waitForRevision = deps.waitForRevision;
    this.#readModels = deps.readModels;
    this.#playerFiles = deps.playerFiles;
    this.#appointmentFiles = deps.appointmentFiles;
  }

  /**
   * Kader eines nicht gelöschten Teams mit Profildaten. Eine beschädigte Profildatei macht nicht den
   * ganzen Kader unlesbar: Für sie gelten die Standardwerte (5.4.6), `unreadableProfiles` nennt sie.
   */
  async readSquad(
    teamId: TeamId,
  ): Promise<Result<{ squad: SquadPlayerView[]; unreadableProfiles: PlayerId[]; revision: Revision }, SquadServiceError>> {
    const summary = this.#readModels.teamSummary(teamId);
    const revision = this.#readModels.revision(teamId);
    if (!summary || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    if (summary.deletedAt !== null) return err({ type: 'TeamDeleted' });

    const team = this.#readModels.activeTeam(teamId);
    if (!team) return err({ type: 'TeamNotFound', teamId });
    const entries = team.squad();
    const squad: SquadPlayerView[] = [];
    const unreadableProfiles: PlayerId[] = [];

    for (const entry of entries) {
      const profileResult = await this.#playerFiles.readProfile(entry.playerId);
      if (profileResult.isErr()) {
        if (profileResult.error.type !== 'InvalidProfile') return err(profileResult.error);
        unreadableProfiles.push(entry.playerId);
      }
      const profile = profileOrDeletedPlayer(profileResult.unwrapOr(null));

      const hasPhotoResult = await this.#playerFiles.hasPhoto(entry.playerId);
      if (hasPhotoResult.isErr()) return err(hasPhotoResult.error);

      squad.push({
        ...entry,
        ...profile,
        hasPhoto: hasPhotoResult.value,
      });
    }

    return ok({ squad, unreadableProfiles, revision });
  }

  /** Bestehenden Spieler dem Kader hinzufügen. */
  async addExistingPlayer(
    teamId: TeamId,
    playerId: PlayerId,
    shirtNumber: number | null | undefined,
    position: Position | null | undefined,
  ): Promise<Result<SquadWritten, SquadServiceError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const added = team.addPlayer({
        playerId,
        shirtNumber: shirtNumber ?? null,
        position: position ?? null,
      });
      if (added.isErr()) return err(added.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);

    return ok(await this.#waitFor(teamId, saved.value));
  }

  /**
   * Neuen Spieler anlegen und dem Kader hinzufügen.
   * Zuerst die Profildatei (und optional Foto) schreiben, dann das Event.
   */
  async createAndAddPlayer(
    teamId: TeamId,
    input: NewPlayerInput,
    photo?: ImagePair,
  ): Promise<Result<{ playerId: PlayerId; written: SquadWritten }, SquadServiceError>> {
    const playerId = randomUUID() as PlayerId;
    const profile: PlayerProfile = {
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
      birthDate: input.birthDate,
      strongFoot: input.strongFoot,
    };

    const profileWritten = await this.#playerFiles.writeProfile(playerId, profile);
    if (profileWritten.isErr()) return err(profileWritten.error);

    if (photo) {
      const photoWritten = await this.#playerFiles.writePhoto(playerId, photo);
      if (photoWritten.isErr()) return err(photoWritten.error);
    }

    const added = await this.addExistingPlayer(teamId, playerId, input.shirtNumber, input.position);
    if (added.isErr()) return err(added.error);

    return ok({ playerId, written: added.value });
  }

  /** Ein Feld eines Kaderspielers ändern (Rückennummer, Position, aktiv). */
  async changeSquadField(
    teamId: TeamId,
    playerId: PlayerId,
    change: SquadFieldChange,
  ): Promise<Result<SquadWritten, SquadServiceError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      let result: Result<void, DomainError>;
      switch (change.field) {
        case 'shirtNumber':
          result =
            change.value === null
              ? team.removeShirtNumber(playerId, change.previous)
              : team.assignShirtNumber(playerId, change.value, change.previous);
          break;
        case 'position':
          result =
            change.value === null
              ? team.removePosition(playerId, change.previous)
              : team.changePosition(playerId, change.value, change.previous);
          break;
        case 'active':
          result = change.value
            ? team.reactivatePlayer(playerId, change.previous)
            : team.deactivatePlayer(playerId, change.previous);
          break;
      }
      if (result.isErr()) return err(result.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);

    return ok(await this.#waitFor(teamId, saved.value));
  }

  /**
   * Spieler aus dem Kader entfernen. Danach die Kommentare des Spielers in allen Terminen löschen.
   */
  async removeFromSquad(teamId: TeamId, playerId: PlayerId): Promise<Result<SquadWritten, SquadServiceError>> {
    const teamModel = this.#readModels.activeTeam(teamId);
    const appointmentIds: AppointmentId[] = teamModel?.appointments().map((a) => a.appointmentId) ?? [];

    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const removed = team.removePlayer(playerId);
      if (removed.isErr()) return err(removed.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);

    const written = await this.#waitFor(teamId, saved.value);

    const commentsRemoved = await this.#appointmentFiles.removePlayerComments(teamId, playerId, appointmentIds);
    if (commentsRemoved.isErr()) return err(commentsRemoved.error);

    return ok(written);
  }

  async #retryOnConflict(attempt: () => Promise<Result<Revision, SquadServiceError>>): Promise<Result<Revision, SquadServiceError>> {
    const first = await attempt();
    if (first.isErr() && first.error.type === 'ConcurrencyConflict') return attempt();
    return first;
  }

  async #waitFor(teamId: TeamId, revision: Revision): Promise<SquadWritten> {
    const reached = await this.#waitForRevision(teamId, revision);
    return { revision, projectionPending: !reached };
  }
}
