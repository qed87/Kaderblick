import { err, ok, type Result } from 'neverthrow';
import { buildRatingsCsv, commentKey, csvFilename, type ExportFilter } from '../domain/csvExport.ts';
import type { DomainError } from '../domain/errors.ts';
import type { ReadModels } from '../projections/readModels.ts';
import type { AppointmentFiles } from '../repositories/appointmentFiles.ts';
import type { PlayerFiles, PlayerFilesError } from '../repositories/playerFiles.ts';
import type { Revision, TeamRepositoryError } from '../repositories/teamRepository.ts';
import type { TeamId } from '../schemas/ids.ts';
import type { ServiceLog } from './serviceLog.ts';
import { readSquadPlayers } from './squadPlayers.ts';

export type CsvServiceError = DomainError | TeamRepositoryError | PlayerFilesError;

export type CsvServiceDependencies = {
  readModels: Pick<ReadModels, 'teamSummary' | 'activeTeam' | 'revision'>;
  playerFiles: PlayerFiles;
  appointmentFiles: AppointmentFiles;
  log: ServiceLog;
};

/** CSV-Export der Bewertungen (4.5.3): Read-Models, ergänzt um Namen und Kommentare aus den Dateien. */
export class CsvService {
  readonly #deps: CsvServiceDependencies;

  constructor(deps: CsvServiceDependencies) {
    this.#deps = deps;
  }

  async exportRatings(
    teamId: TeamId,
    filter: ExportFilter,
  ): Promise<Result<{ csv: string; filename: string; revision: Revision }, CsvServiceError>> {
    const { readModels, playerFiles, appointmentFiles, log } = this.#deps;
    const summary = readModels.teamSummary(teamId);
    const revision = readModels.revision(teamId);
    if (!summary || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    const team = readModels.activeTeam(teamId);
    if (!team) return err({ type: 'TeamDeleted' });

    const players = await readSquadPlayers(team.squad(), playerFiles, log);
    if (players.isErr()) return err(players.error);

    const details = team.appointmentDetails();
    const comments = new Map<string, string>();
    for (const { appointment, ratings } of details) {
      for (const { playerId, hasComment } of ratings) {
        if (!hasComment) continue;
        const comment = await appointmentFiles.readComment(teamId, appointment.appointmentId, playerId);
        if (comment.isErr()) return err(comment.error);
        comments.set(commentKey(appointment.appointmentId, playerId), comment.value);
      }
    }

    const csv = buildRatingsCsv(details, players.value, comments, filter);
    return ok({ csv, filename: csvFilename(summary.name, summary.season), revision });
  }
}
