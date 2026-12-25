import { randomUUID } from 'node:crypto';
import { err, ok, type Result } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import type { AddPlayer } from '../domain/team.ts';
import type { ReadModels } from '../projections/readModels.ts';
import type { AppointmentFiles } from '../repositories/appointmentFiles.ts';
import type { PlayerFiles, PlayerFilesError } from '../repositories/playerFiles.ts';
import type { ImagePair } from '../repositories/jpeg.ts';
import type { Revision, TeamRepositoryError } from '../repositories/teamRepository.ts';
import type { AppointmentId, PlayerId, TeamId } from '../schemas/ids.ts';
import type { Position } from '../schemas/fieldValues.ts';
import type { PlayerProfile } from '../schemas/playerProfile.ts';
import type { ServiceLog } from './serviceLog.ts';
import { readPlayers, type SquadPlayerView } from './squadPlayers.ts';
import { saveTeam, type TeamWriteDependencies, type TeamWritten } from './teamWrites.ts';

export type SquadWriteError = DomainError | TeamRepositoryError | PlayerFilesError;

/** Zu der ID gibt es kein Profil, z. B. weil der Aufräumjob den Spieler inzwischen gelöscht hat. */
export type PlayerNotFoundError = { type: 'PlayerNotFound'; playerId: PlayerId };

export type SquadServiceError = SquadWriteError | PlayerNotFoundError;

export type NewPlayerInput = PlayerProfile & {
  shirtNumber?: number | null;
  position?: Position | null;
};

export type SquadFieldChange =
  | { field: 'shirtNumber'; value: number | null; previous: number | null }
  | { field: 'position'; value: Position | null; previous: Position | null }
  | { field: 'active'; value: boolean; previous: boolean };

export type SquadServiceDependencies = TeamWriteDependencies & {
  readModels: Pick<ReadModels, 'teamSummary' | 'activeTeam' | 'revision'>;
  playerFiles: PlayerFiles;
  appointmentFiles: AppointmentFiles;
  log: ServiceLog;
};

/** Kader lesen und ändern (4.2, 6.2.3). */
export class SquadService {
  readonly #deps: SquadServiceDependencies;

  constructor(deps: SquadServiceDependencies) {
    this.#deps = deps;
  }

  /** Kader eines nicht gelöschten Teams mit Profildaten. */
  async readSquad(teamId: TeamId): Promise<Result<{ squad: SquadPlayerView[]; revision: Revision }, SquadServiceError>> {
    const summary = this.#deps.readModels.teamSummary(teamId);
    const revision = this.#deps.readModels.revision(teamId);
    if (!summary || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    const team = this.#deps.readModels.activeTeam(teamId);
    if (!team) return err({ type: 'TeamDeleted' });

    const squad = await readPlayers(team.squad(), this.#deps.playerFiles, this.#deps.log);
    return squad.map((players) => ({ squad: players, revision }));
  }

  /** Bestehenden Spieler dem Kader hinzufügen; ohne Profil ist der Spieler unbekannt (4.2.1). */
  async addExistingPlayer(
    teamId: TeamId,
    playerId: PlayerId,
    shirtNumber: number | null | undefined,
    position: Position | null | undefined,
  ): Promise<Result<TeamWritten, SquadServiceError>> {
    return saveTeam<SquadServiceError>(this.#deps, teamId, async (team) => {
      const added = team.addPlayer({
        playerId,
        shirtNumber: shirtNumber ?? null,
        position: position ?? null,
      });
      if (added.isErr()) return err(added.error);

      const exists = await this.#deps.playerFiles.exists(playerId);
      if (exists.isErr()) return err(exists.error);
      return exists.value ? ok('changed') : err({ type: 'PlayerNotFound', playerId });
    });
  }

  /**
   * Neuen Spieler anlegen und dem Kader hinzufügen.
   * Zuerst die Profildatei (und optional Foto) schreiben, dann das Event.
   */
  async createAndAddPlayer(
    teamId: TeamId,
    input: NewPlayerInput,
    photo?: ImagePair,
  ): Promise<Result<{ playerId: PlayerId; written: TeamWritten }, SquadServiceError>> {
    const playerId = randomUUID();
    const profile: PlayerProfile = {
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
      birthDate: input.birthDate,
      strongFoot: input.strongFoot,
    };

    const profileWritten = await this.#deps.playerFiles.writeProfile(playerId, profile);
    if (profileWritten.isErr()) return err(profileWritten.error);

    if (photo) {
      const photoWritten = await this.#deps.playerFiles.writePhoto(playerId, photo);
      if (photoWritten.isErr()) return err(photoWritten.error);
    }

    const added = await this.addExistingPlayer(teamId, playerId, input.shirtNumber, input.position);
    if (added.isErr()) return err(added.error);

    return ok({ playerId, written: added.value });
  }

  /**
   * Übernimmt ausgewählte Spieler aus einem anderen Team, mit Rückennummer und Position von dort
   * (4.2.2). Übersprungen wird, wer schon im Kader oder inzwischen gelöscht ist. Alle Events
   * entstehen in einem Schreibvorgang; das Quellteam bleibt unverändert.
   */
  async importSquad(
    teamId: TeamId,
    sourceTeamId: TeamId,
    playerIds: readonly PlayerId[],
  ): Promise<Result<{ added: number; written: TeamWritten }, SquadServiceError>> {
    // Auch ein gelöschtes Quellteam heißt hier „nicht gefunden“: `TeamDeleted` meint das aktive Team.
    const source = this.#deps.readModels.activeTeam(sourceTeamId);
    if (!source) return err({ type: 'TeamNotFound', teamId: sourceTeamId });

    const squad = new Map(source.squad().map((player) => [player.playerId, player]));
    const selected: AddPlayer[] = [];
    for (const playerId of new Set(playerIds)) {
      const player = squad.get(playerId);
      if (!player) return err({ type: 'PlayerNotInSquad', playerId });
      const exists = await this.#deps.playerFiles.exists(playerId);
      if (exists.isErr()) return err(exists.error);
      if (exists.value) selected.push({ playerId, shirtNumber: player.shirtNumber, position: player.position });
    }

    let added = 0;
    const written = await saveTeam<SquadServiceError>(this.#deps, teamId, async (team) => {
      for (const player of selected) {
        const result = team.addPlayer(player);
        if (result.isErr() && result.error.type !== 'PlayerAlreadyInSquad') return err(result.error);
      }
      added = team.pendingEvents.length;
      return ok(added > 0 ? 'changed' : 'unchanged');
    });
    return written.map((value) => ({ added, written: value }));
  }

  /** Ein Feld eines Kaderspielers ändern (Rückennummer, Position, aktiv). */
  async changeSquadField(
    teamId: TeamId,
    playerId: PlayerId,
    change: SquadFieldChange,
  ): Promise<Result<TeamWritten, SquadServiceError>> {
    return saveTeam(this.#deps, teamId, async (team) => {
      const changed = (): Result<void, DomainError> => {
        switch (change.field) {
          case 'shirtNumber':
            return change.value === null
              ? team.removeShirtNumber(playerId, change.previous)
              : team.assignShirtNumber(playerId, change.value, change.previous);
          case 'position':
            return change.value === null
              ? team.removePosition(playerId, change.previous)
              : team.changePosition(playerId, change.value, change.previous);
          case 'active':
            return change.value
              ? team.reactivatePlayer(playerId, change.previous)
              : team.deactivatePlayer(playerId, change.previous);
        }
      };
      return changed().map(() => 'changed' as const);
    });
  }

  /**
   * Spieler aus dem Kader entfernen. Danach die Kommentare des Spielers in allen Terminen löschen.
   */
  async removeFromSquad(teamId: TeamId, playerId: PlayerId): Promise<Result<TeamWritten, SquadServiceError>> {
    const teamModel = this.#deps.readModels.activeTeam(teamId);
    const appointmentIds: AppointmentId[] = teamModel?.appointments().map((a) => a.appointmentId) ?? [];

    const written = await saveTeam(this.#deps, teamId, async (team) =>
      team.removePlayer(playerId).map(() => 'changed' as const),
    );
    if (written.isErr()) return err(written.error);

    const commentsRemoved = await this.#deps.appointmentFiles.removePlayerComments(teamId, playerId, appointmentIds);
    if (commentsRemoved.isErr()) {
      // Der Spieler ist entfernt; übrig gebliebene Dateien holt der Aufräumjob nach (5.4.3).
      this.#deps.log.error({ error: commentsRemoved.error, teamId, playerId }, 'Kommentare konnten nicht gelöscht werden');
    }

    return written;
  }
}
