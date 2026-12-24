import { randomUUID } from 'node:crypto';
import { err, ok, type Result } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import type { ReadModels } from '../projections/readModels.ts';
import { isTrainingDetail, type TrainingRatingView, type TrainingSummary } from '../projections/teamReadModel.ts';
import type { AppointmentFiles } from '../repositories/appointmentFiles.ts';
import type { FileStoreError } from '../repositories/fileStore.ts';
import type { LoadedTeam, Revision, TeamRepository, TeamRepositoryError } from '../repositories/teamRepository.ts';
import type { AppointmentId, PlayerId, TeamId } from '../schemas/ids.ts';
import type { Attendance, Focus } from '../schemas/fieldValues.ts';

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

export type TrainingFieldChange =
  | { field: 'date'; value: string; previous: string }
  | { field: 'duration'; value: number; previous: number }
  | { field: 'topic'; value: string | null; previous: string | null }
  | { field: 'focus'; value: Focus; previous: Focus };

export type TrainingRatingFieldChange =
  | { field: 'attendance'; value: Attendance; previous: Attendance | null }
  | { field: 'grade'; value: number | null; previous: number | null }
  | { field: 'fairness'; value: number | null; previous: number | null };

export type TrainingServiceDependencies = {
  repository: TeamRepository;
  waitForRevision: WaitForRevision;
  readModels: Pick<ReadModels, 'teamSummary' | 'activeTeam' | 'revision'>;
  appointmentFiles: AppointmentFiles;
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

  readonly #appointmentFiles: AppointmentFiles;

  constructor(deps: TrainingServiceDependencies) {
    this.#repository = deps.repository;
    this.#waitForRevision = deps.waitForRevision;
    this.#readModels = deps.readModels;
    this.#appointmentFiles = deps.appointmentFiles;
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
    if (!detail || !isTrainingDetail(detail)) return err({ type: 'AppointmentNotFound', appointmentId: trainingId });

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

  async changeTrainingField(
    teamId: TeamId,
    trainingId: AppointmentId,
    change: TrainingFieldChange,
  ): Promise<Result<TrainingWritten, TrainingServiceError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#loadWithTraining(teamId, trainingId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      let result: Result<void, DomainError>;
      switch (change.field) {
        case 'date':
          result = team.rescheduleAppointment(trainingId, change.value, change.previous);
          break;
        case 'duration':
          result = team.changeTrainingDuration(trainingId, change.value, change.previous);
          break;
        case 'topic':
          result = team.changeTrainingTopic(trainingId, change.value, change.previous);
          break;
        case 'focus':
          result = team.changeTrainingFocus(trainingId, change.value, change.previous);
          break;
      }
      if (result.isErr()) return err(result.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);
    return ok(await this.#waitFor(teamId, saved.value));
  }

  async deleteTraining(teamId: TeamId, trainingId: AppointmentId): Promise<Result<TrainingWritten, TrainingServiceError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#loadWithTraining(teamId, trainingId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const deleted = team.deleteAppointment(trainingId);
      if (deleted.isErr()) return err(deleted.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);
    const written = await this.#waitFor(teamId, saved.value);

    const filesRemoved = await this.#appointmentFiles.removeAppointment(teamId, trainingId);
    if (filesRemoved.isErr()) return err(filesRemoved.error);

    return ok(written);
  }

  async readTrainingDetail(
    teamId: TeamId,
    trainingId: AppointmentId,
  ): Promise<Result<{ training: TrainingSummary; ratings: TrainingRatingView[]; revision: Revision }, TrainingServiceError>> {
    const summary = this.#readModels.teamSummary(teamId);
    const revision = this.#readModels.revision(teamId);
    if (!summary || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    if (summary.deletedAt !== null) return err({ type: 'TeamDeleted' });

    const team = this.#readModels.activeTeam(teamId);
    if (!team) return err({ type: 'TeamNotFound', teamId });

    const detail = team.appointmentDetail(trainingId);
    if (!detail || !isTrainingDetail(detail)) return err({ type: 'AppointmentNotFound', appointmentId: trainingId });

    return ok({ training: detail.appointment, ratings: detail.ratings, revision });
  }

  async changeRatingField(
    teamId: TeamId,
    trainingId: AppointmentId,
    playerId: PlayerId,
    change: TrainingRatingFieldChange,
  ): Promise<Result<TrainingWritten, TrainingServiceError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#loadWithTraining(teamId, trainingId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      let result: Result<void, DomainError>;
      switch (change.field) {
        case 'attendance':
          result = team.recordAttendance(trainingId, playerId, change.value, change.previous);
          break;
        case 'grade':
          result =
            change.value === null
              ? team.withdrawPerformanceGrade(trainingId, playerId, change.previous)
              : team.gradePerformance(trainingId, playerId, change.value, change.previous);
          break;
        case 'fairness':
          result =
            change.value === null
              ? team.withdrawFairnessGrade(trainingId, playerId, change.previous)
              : team.gradeFairness(trainingId, playerId, change.value, change.previous);
          break;
      }
      if (result.isErr()) return err(result.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);
    return ok(await this.#waitFor(teamId, saved.value));
  }

  async markAllPresent(teamId: TeamId, trainingId: AppointmentId): Promise<Result<{ marked: number; written: TrainingWritten }, TrainingServiceError>> {
    let marked = 0;
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const result = team.markAllPresent(trainingId);
      if (result.isErr()) return err(result.error);
      // Je neu erfasstem Spieler entsteht genau ein Event.
      marked = team.pendingEvents.length;

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);
    return ok({ marked, written: await this.#waitFor(teamId, saved.value) });
  }

  async writeNotes(teamId: TeamId, trainingId: AppointmentId, notes: string): Promise<Result<TrainingWritten, TrainingServiceError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#loadWithTraining(teamId, trainingId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const written = team.writeAppointmentNotes(trainingId);
      if (written.isErr()) return err(written.error);

      const file = await this.#appointmentFiles.writeNotes(teamId, trainingId, notes);
      if (file.isErr()) return err(file.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);
    return ok(await this.#waitFor(teamId, saved.value));
  }

  async writeComment(
    teamId: TeamId,
    trainingId: AppointmentId,
    playerId: PlayerId,
    comment: string,
  ): Promise<Result<TrainingWritten, TrainingServiceError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#loadWithTraining(teamId, trainingId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const written = team.writeRatingComment(trainingId, playerId);
      if (written.isErr()) return err(written.error);

      const file = await this.#appointmentFiles.writeComment(teamId, trainingId, playerId, comment);
      if (file.isErr()) return err(file.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);
    return ok(await this.#waitFor(teamId, saved.value));
  }

  async resetRating(teamId: TeamId, trainingId: AppointmentId, playerId: PlayerId): Promise<Result<TrainingWritten, TrainingServiceError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#loadWithTraining(teamId, trainingId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const reset = team.resetRating(trainingId, playerId);
      if (reset.isErr()) return err(reset.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);
    return ok(await this.#waitFor(teamId, saved.value));
  }

  /**
   * Lädt das Team für eine Änderung an diesem Training. Die gemeinsamen Methoden des Teams (5.3.3, 5.3.6)
   * gelten für beide Termin-Arten; hier wird die ID der anderen Art wie eine unbekannte abgelehnt.
   */
  async #loadWithTraining(teamId: TeamId, trainingId: AppointmentId): Promise<Result<LoadedTeam, TrainingServiceError>> {
    const loaded = await this.#repository.load(teamId);
    if (loaded.isErr()) return err(loaded.error);
    const found = loaded.value.team.ensureTraining(trainingId);
    if (found.isErr()) return err(found.error);
    return ok(loaded.value);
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
