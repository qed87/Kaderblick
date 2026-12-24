import type { Result } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import type { Team } from '../domain/team.ts';
import { emptyTrainingRating, type TeamReadModel, type TrainingDetail, type TrainingRatingView, type TrainingSummary } from '../projections/teamReadModel.ts';
import type { Revision } from '../repositories/teamRepository.ts';
import type { NewTraining, TrainingChange, TrainingRatingChange } from '../schemas/appointments.ts';
import type { AppointmentId, PlayerId, TeamId } from '../schemas/ids.ts';
import { AppointmentService, type AppointmentServiceError, type AppointmentWritten } from './appointmentService.ts';

/** Trainings und Trainingsbewertungen (4.3.2, 4.3.3, 6.2.5). */
export class TrainingService extends AppointmentService<TrainingSummary, TrainingRatingView> {
  protected ensureKind(team: Team, trainingId: AppointmentId): Result<void, DomainError> {
    return team.ensureTraining(trainingId);
  }

  protected findDetail(team: TeamReadModel, trainingId: AppointmentId): TrainingDetail | undefined {
    return team.trainingDetail(trainingId);
  }

  protected emptyRating(playerId: PlayerId): TrainingRatingView {
    return emptyTrainingRating(playerId);
  }

  protected isRecorded(rating: TrainingRatingView): boolean {
    return rating.attendance !== null;
  }

  /** Trainings eines nicht gelöschten Teams, neueste zuerst. */
  list(teamId: TeamId): Result<{ trainings: TrainingSummary[]; revision: Revision }, AppointmentServiceError> {
    return this.activeTeam(teamId).map(({ team, revision }) => ({
      trainings: team.appointments().filter((appointment) => appointment.type === 'training').reverse(),
      revision,
    }));
  }

  schedule(
    teamId: TeamId,
    { notes, ...training }: NewTraining,
  ): Promise<Result<{ appointmentId: AppointmentId; written: AppointmentWritten }, AppointmentServiceError>> {
    return this.create(teamId, notes, (team, trainingId) => team.scheduleTraining({ trainingId, ...training }));
  }

  async change(
    teamId: TeamId,
    trainingId: AppointmentId,
    change: TrainingChange,
  ): Promise<Result<AppointmentWritten, AppointmentServiceError>> {
    if (change.field === 'notes') return this.changeNotes(teamId, trainingId, change);
    return this.edit(teamId, trainingId, (team) => {
      switch (change.field) {
        case 'date':
          return team.rescheduleAppointment(trainingId, change.value, change.previous);
        case 'duration':
          return team.changeTrainingDuration(trainingId, change.value, change.previous);
        case 'topic':
          return team.changeTrainingTopic(trainingId, change.value, change.previous);
        case 'focus':
          return team.changeTrainingFocus(trainingId, change.value, change.previous);
      }
    });
  }

  async changeRating(
    teamId: TeamId,
    trainingId: AppointmentId,
    playerId: PlayerId,
    change: TrainingRatingChange,
  ): Promise<Result<AppointmentWritten, AppointmentServiceError>> {
    if (change.field === 'comment') return this.changeComment(teamId, trainingId, playerId, change);
    return this.edit(teamId, trainingId, (team) =>
      change.field === 'attendance'
        ? team.recordAttendance(trainingId, playerId, change.value, change.previous)
        : this.changePerformance(team, trainingId, playerId, change),
    );
  }

  /** „Alle anwesend“ für alle aktiven Kaderspieler ohne erfasste Anwesenheit. */
  markAllPresent(
    teamId: TeamId,
    trainingId: AppointmentId,
  ): Promise<Result<{ marked: number; written: AppointmentWritten }, AppointmentServiceError>> {
    return this.mark(teamId, trainingId, (team) => team.markAllPresent(trainingId));
  }
}
