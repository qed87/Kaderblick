import { randomUUID } from 'node:crypto';
import { err, ok, type Result } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import { Team } from '../domain/team.ts';
import type { ReadModels } from '../projections/readModels.ts';
import type { MatchSummary } from '../projections/teamReadModel.ts';
import type { FileStoreError } from '../repositories/fileStore.ts';
import type { Revision, TeamRepository, TeamRepositoryError } from '../repositories/teamRepository.ts';
import type { AppointmentId, TeamId } from '../schemas/ids.ts';
import type { Competition, Venue } from '../schemas/fieldValues.ts';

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

export type MatchServiceDependencies = {
  repository: TeamRepository;
  waitForRevision: WaitForRevision;
  readModels: Pick<ReadModels, 'teamSummary' | 'activeTeam' | 'revision'>;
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

  constructor(deps: MatchServiceDependencies) {
    this.#repository = deps.repository;
    this.#waitForRevision = deps.waitForRevision;
    this.#readModels = deps.readModels;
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
    if (!detail || detail.appointment.type !== 'match') return err({ type: 'AppointmentNotFound', appointmentId: matchId });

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
