import type { TeamEvent } from '../domain/events.ts';
import type { Revision } from '../repositories/teamRepository.ts';
import type { PlayerId, TeamId } from '../schemas/ids.ts';
import { TeamReadModel, type TeamSummary } from './teamReadModel.ts';

/** Ein gespeichertes, bereits geprüftes Event mit seiner Herkunft. */
export type RecordedEvent = { teamId: TeamId; revision: Revision; recordedAt: Date; event: TeamEvent };

/** Reihenfolge der Team-Übersicht: Saison absteigend, dann Name (5.5.3). */
function byNewestSeasonThenName(a: TeamSummary, b: TeamSummary): number {
  return b.season.localeCompare(a.season) || a.name.localeCompare(b.name, 'de') || a.teamId - b.teamId;
}

/**
 * Alle Read-Models im Speicher (5.5): je Team ein `TeamReadModel`, daraus abgeleitet Team-Übersicht
 * und Spielerverzeichnis. Ein gelöschtes Team bleibt nur in der Team-Übersicht sichtbar (5.5.1).
 */
export class ReadModels {
  readonly #teams = new Map<TeamId, TeamReadModel>();
  readonly #revisions = new Map<TeamId, Revision>();
  /** Alle Spieler, die je in einen Kader aufgenommen wurden; Grundlage für „Spieler ohne Team“. */
  readonly #knownPlayers = new Set<PlayerId>();

  apply({ teamId, revision, recordedAt, event }: RecordedEvent): void {
    this.#revisions.set(teamId, revision);
    if (event.type === 'TeamCreated') {
      this.#teams.set(teamId, new TeamReadModel(event.data));
    }
    if (event.type === 'PlayerAddedToSquad') {
      this.#knownPlayers.add(event.data.playerId);
    }
    this.#teams.get(teamId)?.apply(event, recordedAt);
  }

  /** Zuletzt verarbeitete Revision des Teams, `undefined` vor seinem ersten Event (5.5.1). */
  revision(teamId: TeamId): Revision | undefined {
    return this.#revisions.get(teamId);
  }

  // Team-Übersicht (5.5.3)

  /** Eintrag der Team-Übersicht, auch für ein gelöschtes Team. */
  teamSummary(teamId: TeamId): TeamSummary | undefined {
    return this.#teams.get(teamId)?.summary();
  }

  /** Alle nicht gelöschten Teams in der Reihenfolge der Team-Übersicht. */
  activeTeams(): TeamSummary[] {
    return this.#activeTeams()
      .map((team) => team.summary())
      .sort(byNewestSeasonThenName);
  }

  /** Höchste bekannte Team-Nummer, auch gelöschter Teams; `0` ohne Teams (5.1.3). */
  lastTeamId(): number {
    return Math.max(0, ...this.#teams.keys());
  }

  /** Ob ein anderes nicht gelöschtes Team denselben Namen in derselben Saison hat. */
  hasActiveTeamNamed(name: string, season: string, exceptTeamId?: TeamId): boolean {
    return this.activeTeams().some(
      (team) => team.name === name && team.season === season && team.teamId !== exceptTeamId,
    );
  }

  /** Gelöschte Teams, deren Löschung vor `before` liegt (Aufräumjob verwaiste Streams). */
  teamsDeletedBefore(before: Date): TeamId[] {
    return [...this.#teams.values()]
      .filter((team) => team.deletedAt !== null && team.deletedAt < before)
      .map((team) => team.teamId);
  }

  // Kader, Termine und Termin-Detail (5.5.5 bis 5.5.7)

  /** Read-Model eines nicht gelöschten Teams. */
  activeTeam(teamId: TeamId): TeamReadModel | undefined {
    const team = this.#teams.get(teamId);
    return team?.deletedAt === null ? team : undefined;
  }

  // Spielerverzeichnis (5.5.4)

  /** Nicht gelöschte Teams, in deren Kader der Spieler ist. */
  teamIdsOf(playerId: PlayerId): TeamId[] {
    return this.#activeTeams()
      .filter((team) => team.hasPlayer(playerId))
      .map((team) => team.teamId);
  }

  /** Spieler im Kader mindestens eines nicht gelöschten Teams, ohne die des Teams `exceptTeamId`. */
  playersInActiveTeams(exceptTeamId?: TeamId): PlayerId[] {
    const excluded = exceptTeamId === undefined ? undefined : this.activeTeam(exceptTeamId);
    const players = new Set(this.#activeTeams().flatMap((team) => team.squad().map((player) => player.playerId)));
    return [...players].filter((playerId) => !excluded?.hasPlayer(playerId));
  }

  /** Spieler, die in keinem nicht gelöschten Team mehr im Kader sind (Aufräumjob verwaiste Spieler). */
  playersWithoutTeam(): PlayerId[] {
    const inTeams = new Set(this.playersInActiveTeams());
    return [...this.#knownPlayers].filter((playerId) => !inTeams.has(playerId));
  }

  #activeTeams(): TeamReadModel[] {
    return [...this.#teams.values()].filter((team) => team.deletedAt === null);
  }
}
