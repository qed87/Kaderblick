import { randomUUID } from 'node:crypto';
import { err, ok, type Result } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import type { ReadModels } from '../projections/readModels.ts';
import type { AppointmentFiles } from '../repositories/appointmentFiles.ts';
import type { PlayerFiles, PlayerFilesError } from '../repositories/playerFiles.ts';
import type { ImagePair } from '../repositories/jpeg.ts';
import type { Revision, TeamRepository, TeamRepositoryError } from '../repositories/teamRepository.ts';
import type { AppointmentId, PlayerId, TeamId } from '../schemas/ids.ts';
import type { Position } from '../schemas/fieldValues.ts';
import type { PlayerProfile } from '../schemas/playerProfile.ts';
import type { ServiceLog } from './serviceLog.ts';
import { readSquadPlayers, type SquadPlayerView } from './squadPlayers.ts';

export type SquadWriteError = DomainError | TeamRepositoryError | PlayerFilesError;

/** Zu der ID gibt es kein Profil, z. B. weil der Aufräumjob den Spieler inzwischen gelöscht hat. */
export type PlayerNotFoundError = { type: 'PlayerNotFound'; playerId: PlayerId };

export type SquadServiceError = SquadWriteError | PlayerNotFoundError;

export type SquadWritten = { revision: Revision; projectionPending: boolean };

export type WaitForRevision = (teamId: TeamId, revision: Revision) => Promise<boolean>;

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
  log: ServiceLog;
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
  readonly #log: ServiceLog;

  constructor(deps: SquadServiceDependencies) {
    this.#repository = deps.repository;
    this.#waitForRevision = deps.waitForRevision;
    this.#readModels = deps.readModels;
    this.#playerFiles = deps.playerFiles;
    this.#appointmentFiles = deps.appointmentFiles;
    this.#log = deps.log;
  }

  /** Kader eines nicht gelöschten Teams mit Profildaten. */
  async readSquad(teamId: TeamId): Promise<Result<{ squad: SquadPlayerView[]; revision: Revision }, SquadServiceError>> {
    const summary = this.#readModels.teamSummary(teamId);
    const revision = this.#readModels.revision(teamId);
    if (!summary || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    const team = this.#readModels.activeTeam(teamId);
    if (!team) return err({ type: 'TeamDeleted' });

    const squad = await readSquadPlayers(team.squad(), this.#playerFiles, this.#log);
    return squad.map((players) => ({ squad: players, revision }));
  }

  /** Bestehenden Spieler dem Kader hinzufügen; ohne Profil ist der Spieler unbekannt (4.2.1). */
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

      const profile = await this.#playerFiles.readProfile(playerId);
      if (profile.isErr() && profile.error.type !== 'InvalidProfile') return err(profile.error);
      if (profile.isOk() && profile.value === null) return err({ type: 'PlayerNotFound', playerId });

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
    const playerId = randomUUID();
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
    if (commentsRemoved.isErr()) {
      // Der Spieler ist entfernt; übrig gebliebene Dateien holt der Aufräumjob nach (5.4.3).
      this.#log.error({ error: commentsRemoved.error, teamId, playerId }, 'Kommentare konnten nicht gelöscht werden');
    }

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
