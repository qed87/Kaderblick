import { err, ok, type Result } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import { calculateStatistics, type StatisticsFilter } from '../domain/statistics.ts';
import type { ReadModels } from '../projections/readModels.ts';
import type { PlayerFiles, PlayerFilesError } from '../repositories/playerFiles.ts';
import type { Revision, TeamRepositoryError } from '../repositories/teamRepository.ts';
import type { TeamId } from '../schemas/ids.ts';
import type { StatisticsResponse } from '../schemas/statistics.ts';
import type { ServiceLog } from './serviceLog.ts';
import { readSquadPlayers } from './squadPlayers.ts';

export type StatisticsServiceError = DomainError | TeamRepositoryError | PlayerFilesError;

export type StatisticsServiceDependencies = {
  readModels: Pick<ReadModels, 'teamSummary' | 'activeTeam' | 'revision'>;
  playerFiles: PlayerFiles;
  log: ServiceLog;
};

/** Auswertung eines Teams (4.4): berechnet aus den Read-Models, ergänzt um die Profildaten. */
export class StatisticsService {
  readonly #deps: StatisticsServiceDependencies;

  constructor(deps: StatisticsServiceDependencies) {
    this.#deps = deps;
  }

  async getStatistics(
    teamId: TeamId,
    filter: StatisticsFilter,
  ): Promise<Result<{ statistics: StatisticsResponse; revision: Revision }, StatisticsServiceError>> {
    const { readModels, playerFiles, log } = this.#deps;
    const summary = readModels.teamSummary(teamId);
    const revision = readModels.revision(teamId);
    if (!summary || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    const team = readModels.activeTeam(teamId);
    if (!team) return err({ type: 'TeamDeleted' });

    const squad = await readSquadPlayers(team.squad(), playerFiles, log);
    if (squad.isErr()) return err(squad.error);

    const playerIds = squad.value.map((player) => player.playerId);
    const { players, ...balances } = calculateStatistics(team.appointmentDetails(), playerIds, filter);
    const byId = new Map(players.map((player) => [player.playerId, player]));
    return ok({
      statistics: {
        ...balances,
        players: squad.value.flatMap((player) => {
          const values = byId.get(player.playerId);
          return values ? [{ ...player, ...values }] : [];
        }),
      },
      revision,
    });
  }
}
