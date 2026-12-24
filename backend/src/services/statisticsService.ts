import { err, ok, type Result } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import type { PlayerFiles } from '../repositories/playerFiles.ts';
import { calculateStatistics, type Statistics, type StatisticsFilter } from '../domain/statistics.ts';
import type { ReadModels } from '../projections/readModels.ts';
import type { Revision, TeamRepositoryError } from '../repositories/teamRepository.ts';
import type { TeamId } from '../schemas/ids.ts';

export type StatisticsServiceError = DomainError | TeamRepositoryError;

export type StatisticsServiceDependencies = {
  readModels: Pick<ReadModels, 'teamSummary' | 'activeTeam' | 'revision'>;
  playerFiles: PlayerFiles;
};

export class StatisticsService {
  readonly #readModels: StatisticsServiceDependencies['readModels'];

  readonly #playerFiles: PlayerFiles;

  constructor(deps: StatisticsServiceDependencies) {
    this.#readModels = deps.readModels;
    this.#playerFiles = deps.playerFiles;
  }

  async getStatistics(
    teamId: TeamId,
    filter: StatisticsFilter,
  ): Promise<Result<{ statistics: Statistics; revision: Revision }, StatisticsServiceError>> {
    const summary = this.#readModels.teamSummary(teamId);
    const revision = this.#readModels.revision(teamId);
    if (!summary || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    if (summary.deletedAt !== null) return err({ type: 'TeamDeleted' });

    const team = this.#readModels.activeTeam(teamId);
    if (!team) return err({ type: 'TeamNotFound', teamId });

    const appointments = team.appointments();
    const details = new Map(
      appointments.map((a) => [a.appointmentId, team.appointmentDetail(a.appointmentId)!]),
    );

    const statistics = calculateStatistics(appointments, details, team.squad(), filter);

    // Namen aus den Profilen ergänzen
    for (const player of statistics.players) {
      const profile = await this.#playerFiles.readProfile(player.playerId);
      if (profile.isOk() && profile.value) {
        (player as any).firstName = profile.value.firstName;
        (player as any).lastName = profile.value.lastName;
      } else {
        (player as any).firstName = '';
        (player as any).lastName = 'Gelöschter Spieler';
      }
    }

    return ok({ statistics, revision });
  }
}
