import { randomUUID } from 'node:crypto';
import { err, ok, type Result } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import type { ReadModels } from '../projections/readModels.ts';
import { isMatchDetail, type MatchRatingView, type MatchSummary } from '../projections/teamReadModel.ts';
import type { AppointmentFiles } from '../repositories/appointmentFiles.ts';
import type { FileStoreError } from '../repositories/fileStore.ts';
import type { LoadedTeam, Revision, TeamRepository, TeamRepositoryError } from '../repositories/teamRepository.ts';
import type { AppointmentId, PlayerId, TeamId } from '../schemas/ids.ts';
import type { Attribute, Card, Competition, Participation, Venue } from '../schemas/fieldValues.ts';

export type MatchWriteError = DomainError | TeamRepositoryError | FileStoreError;

export type MatchServiceError = MatchWriteError;

export type MatchWritten = { revision: Revision; projectionPending: boolean };

export type WaitForRevision = (teamId: TeamId, revision: Revision) => Promise<boolean>;

export type NewMatch = {
  date: string;
  matchday?: number | null;
  opponent?: string | null;
  venue?: Venue | null;
  competition?: Competition | null;
};

export type MatchFieldChange =
  | { field: 'date'; value: string; previous: string }
  | { field: 'matchday'; value: number | null; previous: number | null }
  | { field: 'opponent'; value: string | null; previous: string | null }
  | { field: 'venue'; value: Venue | null; previous: Venue | null }
  | { field: 'competition'; value: Competition | null; previous: Competition | null }
  | { field: 'result'; value: { goalsFor: number; goalsAgainst: number } | null; previous: { goalsFor: number; goalsAgainst: number } | null };

export type MatchRatingFieldChange =
  | { field: 'participation'; value: Participation; previous: Participation | null }
  | { field: 'grade'; value: number | null; previous: number | null }
  | { field: 'fairness'; value: number | null; previous: number | null }
  | { field: 'goals'; value: number; previous: number }
  | { field: 'assists'; value: number; previous: number }
  | { field: 'saves'; value: number; previous: number }
  | { field: 'card'; value: Card | null; previous: Card | null }
  | { field: 'attribute'; attribute: Attribute; value: number | null; previous: number | null };

export type MatchServiceDependencies = {
  repository: TeamRepository;
  waitForRevision: WaitForRevision;
  readModels: Pick<ReadModels, 'teamSummary' | 'activeTeam' | 'revision'>;
  appointmentFiles: AppointmentFiles;
};

/**
 * Spieltage anlegen und lesen (6.2.4).
 *
 * Schreibvorgänge folgen dem Muster aus TeamService / SquadService.
 */
export class MatchService {
  readonly #repository: TeamRepository;
  readonly #waitForRevision: WaitForRevision;
  readonly #readModels: MatchServiceDependencies['readModels'];

  readonly #appointmentFiles: AppointmentFiles;

  constructor(deps: MatchServiceDependencies) {
    this.#repository = deps.repository;
    this.#waitForRevision = deps.waitForRevision;
    this.#readModels = deps.readModels;
    this.#appointmentFiles = deps.appointmentFiles;
  }

  /** Liste der Spieltage eines nicht gelöschten Teams, sortiert nach Datum. */
  async listMatches(teamId: TeamId): Promise<Result<{ matches: MatchSummary[]; revision: Revision }, MatchServiceError>> {
    const summary = this.#readModels.teamSummary(teamId);
    const revision = this.#readModels.revision(teamId);
    if (!summary || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    if (summary.deletedAt !== null) return err({ type: 'TeamDeleted' });

    const team = this.#readModels.activeTeam(teamId);
    if (!team) return err({ type: 'TeamNotFound', teamId });

    const matches = team.appointments().filter((a): a is MatchSummary => a.type === 'match');
    return ok({ matches, revision });
  }

  /** Detail eines Spieltags (ohne Bewertungen in diesem Schritt). */
  async readMatch(
    teamId: TeamId,
    matchId: AppointmentId,
  ): Promise<Result<{ match: MatchSummary; revision: Revision }, MatchServiceError>> {
    const summary = this.#readModels.teamSummary(teamId);
    const revision = this.#readModels.revision(teamId);
    if (!summary || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    if (summary.deletedAt !== null) return err({ type: 'TeamDeleted' });

    const team = this.#readModels.activeTeam(teamId);
    if (!team) return err({ type: 'TeamNotFound', teamId });

    const detail = team.appointmentDetail(matchId);
    if (!detail || !isMatchDetail(detail)) return err({ type: 'AppointmentNotFound', appointmentId: matchId });

    return ok({ match: detail.appointment, revision });
  }

  /** Legt einen neuen Spieltag an. Die ID vergibt das Backend. */
  async scheduleMatch(teamId: TeamId, input: NewMatch): Promise<Result<{ matchId: AppointmentId; written: MatchWritten }, MatchServiceError>> {
    const matchId = randomUUID() as AppointmentId;

    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const scheduled = team.scheduleMatch({
        matchId,
        date: input.date,
        matchday: input.matchday ?? null,
        opponent: input.opponent ?? null,
        venue: input.venue ?? null,
        competition: input.competition ?? null,
      });
      if (scheduled.isErr()) return err(scheduled.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);

    return ok({ matchId, written: await this.#waitFor(teamId, saved.value) });
  }

  /** Ein Feld eines Spieltags ändern (6.2.4). */
  async changeMatchField(
    teamId: TeamId,
    matchId: AppointmentId,
    change: MatchFieldChange,
  ): Promise<Result<MatchWritten, MatchServiceError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#loadWithMatch(teamId, matchId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      let result: Result<void, DomainError>;
      switch (change.field) {
        case 'date':
          result = team.rescheduleAppointment(matchId, change.value, change.previous);
          break;
        case 'matchday':
          result =
            change.value === null
              ? team.removeMatchday(matchId, change.previous)
              : team.changeMatchday(matchId, change.value, change.previous);
          break;
        case 'opponent':
          result =
            change.value === null
              ? team.removeOpponent(matchId, change.previous)
              : team.changeOpponent(matchId, change.value, change.previous);
          break;
        case 'venue':
          result =
            change.value === null
              ? team.removeVenue(matchId, change.previous)
              : team.changeVenue(matchId, change.value, change.previous);
          break;
        case 'competition':
          result =
            change.value === null
              ? team.removeCompetition(matchId, change.previous)
              : team.changeCompetition(matchId, change.value, change.previous);
          break;
        case 'result':
          result =
            change.value === null
              ? team.clearResult(matchId, change.previous)
              : team.recordResult(matchId, change.value.goalsFor, change.value.goalsAgainst, change.previous);
          break;
      }
      if (result.isErr()) return err(result.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);

    return ok(await this.#waitFor(teamId, saved.value));
  }

  /** Spieltag löschen und zugehörige Dateien (Notizen, Kommentare) aufräumen. */
  async deleteMatch(teamId: TeamId, matchId: AppointmentId): Promise<Result<MatchWritten, MatchServiceError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#loadWithMatch(teamId, matchId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const deleted = team.deleteAppointment(matchId);
      if (deleted.isErr()) return err(deleted.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);

    const written = await this.#waitFor(teamId, saved.value);

    const filesRemoved = await this.#appointmentFiles.removeAppointment(teamId, matchId);
    if (filesRemoved.isErr()) return err(filesRemoved.error);

    return ok(written);
  }

  /** Detail eines Spieltags inklusive der Bewertungen, für die etwas erfasst ist. */
  async readMatchDetail(
    teamId: TeamId,
    matchId: AppointmentId,
  ): Promise<Result<{ match: MatchSummary; ratings: MatchRatingView[]; revision: Revision }, MatchServiceError>> {
    const summary = this.#readModels.teamSummary(teamId);
    const revision = this.#readModels.revision(teamId);
    if (!summary || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    if (summary.deletedAt !== null) return err({ type: 'TeamDeleted' });

    const team = this.#readModels.activeTeam(teamId);
    if (!team) return err({ type: 'TeamNotFound', teamId });

    const detail = team.appointmentDetail(matchId);
    if (!detail || !isMatchDetail(detail)) return err({ type: 'AppointmentNotFound', appointmentId: matchId });

    return ok({ match: detail.appointment, ratings: detail.ratings, revision });
  }

  /** Ein Feld einer Spielbewertung ändern. */
  async changeRatingField(
    teamId: TeamId,
    matchId: AppointmentId,
    playerId: PlayerId,
    change: MatchRatingFieldChange,
  ): Promise<Result<MatchWritten, MatchServiceError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#loadWithMatch(teamId, matchId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      let result: Result<void, DomainError>;
      switch (change.field) {
        case 'participation':
          result = team.recordParticipation(matchId, playerId, change.value, change.previous);
          break;
        case 'grade':
          result =
            change.value === null
              ? team.withdrawPerformanceGrade(matchId, playerId, change.previous)
              : team.gradePerformance(matchId, playerId, change.value, change.previous);
          break;
        case 'fairness':
          result =
            change.value === null
              ? team.withdrawFairnessGrade(matchId, playerId, change.previous)
              : team.gradeFairness(matchId, playerId, change.value, change.previous);
          break;
        case 'goals':
          result = team.recordGoals(matchId, playerId, change.value, change.previous);
          break;
        case 'assists':
          result = team.recordAssists(matchId, playerId, change.value, change.previous);
          break;
        case 'saves':
          result = team.recordSaves(matchId, playerId, change.value, change.previous);
          break;
        case 'card':
          result =
            change.value === null
              ? team.withdrawCard(matchId, playerId, change.previous!, change.previous !== null)
              : team.showCard(matchId, playerId, change.value, change.previous !== null);
          break;
        case 'attribute':
          result =
            change.value === null
              ? team.rateAttribute(matchId, playerId, change.attribute, 0, change.previous) // withdraw via 0 or separate method if exists
              : team.rateAttribute(matchId, playerId, change.attribute, change.value, change.previous);
          break;
      }
      if (result.isErr()) return err(result.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);

    return ok(await this.#waitFor(teamId, saved.value));
  }

  /** „Alle Startelf“ für alle aktiven Kaderspieler ohne erfassten Einsatz. */
  async markAllStarting(teamId: TeamId, matchId: AppointmentId): Promise<Result<{ marked: number; written: MatchWritten }, MatchServiceError>> {
    let marked = 0;
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const result = team.markAllStarting(matchId);
      if (result.isErr()) return err(result.error);
      // Je neu erfasstem Spieler entsteht genau ein Event.
      marked = team.pendingEvents.length;

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);

    return ok({ marked, written: await this.#waitFor(teamId, saved.value) });
  }

  async writeNotes(teamId: TeamId, matchId: AppointmentId, notes: string): Promise<Result<MatchWritten, MatchServiceError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#loadWithMatch(teamId, matchId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const written = team.writeAppointmentNotes(matchId);
      if (written.isErr()) return err(written.error);

      const file = await this.#appointmentFiles.writeNotes(teamId, matchId, notes);
      if (file.isErr()) return err(file.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);
    return ok(await this.#waitFor(teamId, saved.value));
  }

  async writeComment(
    teamId: TeamId,
    matchId: AppointmentId,
    playerId: PlayerId,
    comment: string,
  ): Promise<Result<MatchWritten, MatchServiceError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#loadWithMatch(teamId, matchId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const written = team.writeRatingComment(matchId, playerId);
      if (written.isErr()) return err(written.error);

      const file = await this.#appointmentFiles.writeComment(teamId, matchId, playerId, comment);
      if (file.isErr()) return err(file.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);
    return ok(await this.#waitFor(teamId, saved.value));
  }

  async resetRating(teamId: TeamId, matchId: AppointmentId, playerId: PlayerId): Promise<Result<MatchWritten, MatchServiceError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#loadWithMatch(teamId, matchId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const reset = team.resetRating(matchId, playerId);
      if (reset.isErr()) return err(reset.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);
    return ok(await this.#waitFor(teamId, saved.value));
  }

  /**
   * Lädt das Team für eine Änderung an diesem Spieltag. Die gemeinsamen Methoden des Teams (5.3.3, 5.3.6)
   * gelten für beide Termin-Arten; hier wird die ID der anderen Art wie eine unbekannte abgelehnt.
   */
  async #loadWithMatch(teamId: TeamId, matchId: AppointmentId): Promise<Result<LoadedTeam, MatchServiceError>> {
    const loaded = await this.#repository.load(teamId);
    if (loaded.isErr()) return err(loaded.error);
    const found = loaded.value.team.ensureMatch(matchId);
    if (found.isErr()) return err(found.error);
    return ok(loaded.value);
  }

  async #retryOnConflict(attempt: () => Promise<Result<Revision, MatchServiceError>>): Promise<Result<Revision, MatchServiceError>> {
    const first = await attempt();
    if (first.isErr() && first.error.type === 'ConcurrencyConflict') return attempt();
    return first;
  }

  async #waitFor(teamId: TeamId, revision: Revision): Promise<MatchWritten> {
    const reached = await this.#waitForRevision(teamId, revision);
    return { revision, projectionPending: !reached };
  }
}
