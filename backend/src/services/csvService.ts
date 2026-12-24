import { err, ok, type Result } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import type { AppointmentFiles } from '../repositories/appointmentFiles.ts';
import type { PlayerFiles } from '../repositories/playerFiles.ts';
import { buildRatingsCsv, commentKey } from '../domain/csvExport.ts';
import type { ReadModels } from '../projections/readModels.ts';
import type { TeamRepositoryError } from '../repositories/teamRepository.ts';
import type { TeamId } from '../schemas/ids.ts';

export type CsvServiceError = DomainError | TeamRepositoryError;

export type CsvServiceDependencies = {
  readModels: Pick<ReadModels, 'teamSummary' | 'activeTeam' | 'revision'>;
  playerFiles: PlayerFiles;
  appointmentFiles: AppointmentFiles;
};

export class CsvService {
  readonly #readModels: CsvServiceDependencies['readModels'];

  readonly #playerFiles: PlayerFiles;
  readonly #appointmentFiles: AppointmentFiles;

  constructor(deps: CsvServiceDependencies) {
    this.#readModels = deps.readModels;
    this.#playerFiles = deps.playerFiles;
    this.#appointmentFiles = deps.appointmentFiles;
  }

  async exportRatings(
    teamId: TeamId,
    types: ('match' | 'training')[],
    from?: string,
    to?: string,
  ): Promise<Result<{ csv: string; filename: string }, CsvServiceError>> {
    const summary = this.#readModels.teamSummary(teamId);
    if (!summary) return err({ type: 'TeamNotFound', teamId });
    if (summary.deletedAt !== null) return err({ type: 'TeamDeleted' });

    const team = this.#readModels.activeTeam(teamId);
    if (!team) return err({ type: 'TeamNotFound', teamId });

    const appointments = team.appointments();
    const details = new Map(
      appointments.map((a) => [a.appointmentId, team.appointmentDetail(a.appointmentId)!]),
    );

    const profiles = new Map<string, { firstName: string; lastName: string }>();
    for (const player of team.squad()) {
      const profile = await this.#playerFiles.readProfile(player.playerId);
      if (profile.isOk() && profile.value) {
        profiles.set(player.playerId, { firstName: profile.value.firstName, lastName: profile.value.lastName });
      } else {
        profiles.set(player.playerId, { firstName: '', lastName: 'Gelöschter Spieler' });
      }
    }

    const comments = new Map<string, string>();
    for (const appointment of appointments) {
      for (const rating of details.get(appointment.appointmentId)?.ratings ?? []) {
        if (rating.hasComment) {
          const comment = await this.#appointmentFiles.readComment(teamId, appointment.appointmentId, rating.playerId);
          if (comment.isOk() && comment.value) comments.set(commentKey(appointment.appointmentId, rating.playerId), comment.value);
        }
      }
    }

    const csv = buildRatingsCsv(appointments, details, team.squad(), profiles, comments, types, from, to);
    const safeName = summary.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `Bewertungen_${safeName}_${summary.season}.csv`;

    return ok({ csv, filename });
  }
}
