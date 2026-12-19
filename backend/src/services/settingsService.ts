import { err, ok, type Result, type ResultAsync } from 'neverthrow';
import type { ReadModels } from '../projections/readModels.ts';
import type { FileStoreError } from '../repositories/fileStore.ts';
import type { TrainerSettings, TrainerSettingsFiles } from '../repositories/trainerSettings.ts';
import type { Theme } from '../schemas/fieldValues.ts';
import type { TeamId, TrainerId } from '../schemas/ids.ts';

/** Eine Einzelfeld-Änderung der Einstellungen, ohne `previous` (6.1.3). */
export type SettingsChange =
  | { field: 'activeTeamId'; value: TeamId }
  | { field: 'trainingDuration'; value: number }
  | { field: 'theme'; value: Theme };

export type SettingsError = FileStoreError | { type: 'TeamNotFound'; teamId: TeamId } | { type: 'TeamDeleted' };

/** Nur, was der Service aus der Team-Übersicht braucht. */
export type TeamOverview = Pick<ReadModels, 'teamSummary' | 'activeTeams'>;

function applyChange(settings: TrainerSettings, change: SettingsChange): TrainerSettings {
  switch (change.field) {
    case 'activeTeamId':
      return { ...settings, activeTeamId: change.value };
    case 'trainingDuration':
      return { ...settings, trainingDuration: change.value };
    case 'theme':
      return { ...settings, theme: change.value };
  }
}

/**
 * Einstellungen der Trainer (4.6) und ihr aktives Team (4.1.2). Die Einstellungen erzeugen keine
 * Events; es gilt der zuletzt gespeicherte Stand. Ob das aktive Team noch existiert, entscheidet
 * die Team-Übersicht. Beim Löschen eines Teams werden keine Einstellungen angefasst; die Umstellung
 * auf das nächste Team erfolgt hier beim nächsten Lesen.
 */
export class SettingsService {
  readonly #files: TrainerSettingsFiles;
  readonly #teams: TeamOverview;

  constructor(files: TrainerSettingsFiles, teams: TeamOverview) {
    this.#files = files;
    this.#teams = teams;
  }

  /** Liest die Einstellungen; ein fehlendes oder gelöschtes aktives Team wird ersetzt und gespeichert. */
  async read(trainerId: TrainerId): Promise<Result<TrainerSettings, FileStoreError>> {
    const stored = await this.#files.read(trainerId);
    if (stored.isErr()) return err(stored.error);

    const settings = this.#withExistingActiveTeam(stored.value);
    if (settings.activeTeamId === stored.value.activeTeamId) return ok(settings);

    const written = await this.#files.write(trainerId, settings);
    if (written.isErr()) return err(written.error);
    return ok(settings);
  }

  /** Ändert ein Feld; die übrigen Werte bleiben. Aktiv werden kann nur ein bestehendes Team. */
  async change(trainerId: TrainerId, change: SettingsChange): Promise<Result<TrainerSettings, SettingsError>> {
    const teamExists = this.#ensureTeamExists(change);
    if (teamExists.isErr()) return err(teamExists.error);

    const stored = await this.#files.read(trainerId);
    if (stored.isErr()) return err(stored.error);

    const settings = this.#withExistingActiveTeam(applyChange(stored.value, change));
    const written = await this.#files.write(trainerId, settings);
    if (written.isErr()) return err(written.error);
    return ok(settings);
  }

  /**
   * Macht ein soeben angelegtes Team zum aktiven Team des Trainers (4.5.1). Ohne Prüfung über die
   * Team-Übersicht: Sie kennt das neue Team womöglich noch nicht (7.1).
   */
  async activate(trainerId: TrainerId, teamId: TeamId): Promise<Result<void, FileStoreError>> {
    const stored = await this.#files.read(trainerId);
    if (stored.isErr()) return err(stored.error);

    const written = await this.#files.write(trainerId, { ...stored.value, activeTeamId: teamId });
    if (written.isErr()) return err(written.error);
    return ok(undefined);
  }

  #ensureTeamExists(change: SettingsChange): Result<void, SettingsError> {
    if (change.field !== 'activeTeamId') return ok(undefined);
    const team = this.#teams.teamSummary(change.value);
    if (!team) return err({ type: 'TeamNotFound', teamId: change.value });
    if (team.deletedAt !== null) return err({ type: 'TeamDeleted' });
    return ok(undefined);
  }

  /** Das nächste verfügbare Team: neueste Saison, bei Gleichstand nach Name (Reihenfolge der Team-Übersicht). */
  #withExistingActiveTeam(settings: TrainerSettings): TrainerSettings {
    const active = settings.activeTeamId === null ? undefined : this.#teams.teamSummary(settings.activeTeamId);
    if (active?.deletedAt === null) return settings;
    return { ...settings, activeTeamId: this.#teams.activeTeams()[0]?.teamId ?? null };
  }
}
