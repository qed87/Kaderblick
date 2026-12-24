import { err, ok, type Result } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import { buildRatingsCsv } from '../domain/csvExport.ts';
import type { ReadModels } from '../projections/readModels.ts';
import type { TeamId } from '../schemas/ids.ts';

export type CsvServiceError = DomainError;

export type CsvServiceDependencies = {
  readModels: Pick<ReadModels, 'teamSummary' | 'activeTeam' | 'revision'>;
};

export class CsvService {
  readonly #readModels: CsvServiceDependencies['readModels'];

  constructor(deps: CsvServiceDependencies) {
    this.#readModels = deps.readModels;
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

    const csv = buildRatingsCsv(appointments, details, team.squad(), new Map(), types, from, to);
    const safeName = summary.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `Bewertungen_${safeName}_${summary.season}.csv`;

    return ok({ csv, filename });
  }
}
