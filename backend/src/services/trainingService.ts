import { randomUUID } from 'node:crypto';
import { err, ok, type Result } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import { Team } from '../domain/team.ts';
import type { ReadModels } from '../projections/readModels.ts';
import type { TrainingSummary } from '../projections/teamReadModel.ts';
import type { FileStoreError } from '../repositories/fileStore.ts';
import type { Revision, TeamRepository, TeamRepositoryError } from '../repositories/teamRepository.ts';
import type { AppointmentId, TeamId } from '../schemas/ids.ts';
import type { Focus } from '../schemas/fieldValues.ts';

export type TrainingWriteError = DomainError | TeamRepositoryError | FileStoreError;

export type TrainingServiceError = TrainingWriteError;

export type TrainingWritten = { revision: Revision; projectionPending: boolean };

export type WaitForRevision = (teamId: TeamId, revision: Revision) => Promise<boolean>;

export type NewTraining = {
  date: string;
  duration: number;
  topic?: string | null;
  focus?: Focus;
};

export type TrainingServiceDependencies = {
  repository: TeamRepository;
  waitForRevision: WaitForRevision;
  readModels: Pick<ReadModels, 'teamSummary' | 'activeTeam' | 'revision'>;
};

/**
 * Trainings anlegen und lesen (6.2.4).
 *
 * Schreibvorgänge folgen dem Muster aus MatchService.
 */
export class TrainingService {
  readonly #repository: TeamRepository;
  readonly #waitForRevision: WaitForRevision;
  readonly #readModels: TrainingServiceDependencies['readModels'];

  constructor(deps: TrainingServiceDependencies) {
    this.#repository = deps.repository;
    this.#waitForRevision = deps.waitForRevision;
    this.#readModels = deps.readModels;
  }

  /** Liste der Trainings eines nicht gelöschten Teams, sortiert nach Datum. */
  async listTrainings(teamId: TeamId): Promise<Result<{ trainings: TrainingSummary[]; revision: Revision }, TrainingServiceError>> {
    const summary = this.#readModels.teamSummary(teamId);
    const revision = this.#readModels.revision(teamId);
    if (!summary || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    if (summary.deletedAt !== null) return err({ type: 'TeamDeleted' });

    const team = this.#readModels.activeTeam(teamId);
    if (!team) return err({ type: 'TeamNotFound', teamId });

    const trainings = team.appointments().filter((a): a is TrainingSummary => a.type === 'training');
    return ok({ trainings, revision });
  }

  /** Detail eines Trainings. */
  async readTraining(
    teamId: TeamId,
    trainingId: AppointmentId,
  ): Promise<Result<{ training: TrainingSummary; revision: Revision }, TrainingServiceError>> {
    const summary = this.#readModels.teamSummary(teamId);
    const revision = this.#readModels.revision(teamId);
    if (!summary || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    if (summary.deletedAt !== null) return err({ type: 'TeamDeleted' });

    const team = this.#readModels.activeTeam(teamId);
    if (!team) return err({ type: 'TeamNotFound', teamId });

    const detail = team.appointmentDetail(trainingId);
    if (!detail || detail.appointment.type !== 'training') return err({ type: 'AppointmentNotFound', appointmentId: trainingId });

    return ok({ training: detail.appointment, revision });
  }

  /** Legt ein neues Training an. Die ID vergibt das Backend. */
  async scheduleTraining(teamId: TeamId, input: NewTraining): Promise<Result<{ trainingId: AppointmentId; written: TrainingWritten }, TrainingServiceError>> {
    const trainingId = randomUUID() as AppointmentId;

    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const scheduled = team.scheduleTraining({
        trainingId,
        date: input.date,
        duration: input.duration,
        topic: input.topic ?? null,
        focus: input.focus ?? [],
      });
      if (scheduled.isErr()) return err(scheduled.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);

    return ok({ trainingId, written: await this.#waitFor(teamId, saved.value) });
  }

  async #retryOnConflict(attempt: () => Promise<Result<Revision, TrainingServiceError>>): Promise<Result<Revision, TrainingServiceError>> {
    const first = await attempt();
    if (first.isErr() && first.error.type === 'ConcurrencyConflict') return attempt();
    return first;
  }

  async #waitFor(teamId: TeamId, revision: Revision): Promise<TrainingWritten> {
    const reached = await this.#waitForRevision(teamId, revision);
    return { revision, projectionPending: !reached };
  }
}
