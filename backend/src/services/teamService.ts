import { err, errAsync, ok, okAsync, type Result, ResultAsync } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import { Team } from '../domain/team.ts';
import { unlessEditConflict } from '../domain/values.ts';
import type { ReadModels } from '../projections/readModels.ts';
import type { TeamSummary } from '../projections/teamReadModel.ts';
import type { FileStoreError } from '../repositories/fileStore.ts';
import type { ImagePair, ImageVariant } from '../repositories/jpeg.ts';
import type { TeamFiles } from '../repositories/teamFiles.ts';
import type { Revision, TeamRepository, TeamRepositoryError } from '../repositories/teamRepository.ts';
import type { TeamId, TrainerId } from '../schemas/ids.ts';

/** Regeln, die mehrere Teams betreffen; der Service prüft sie über die Team-Übersicht (5.2). */
export type TeamRuleError = { type: 'DuplicateTeam' } | { type: 'LastTeam' };

export type TeamWriteError = DomainError | TeamRepositoryError | TeamRuleError | FileStoreError;

/** Fehler aller Vorgänge des Services; nur das Lesen des Wappens kennt `CrestNotFound`. */
export type TeamServiceError = TeamWriteError | { type: 'CrestNotFound' };

/** Ergebnis eines Schreibvorgangs: die Revision danach und ob die Read-Models sie schon kennen. */
export type TeamWritten = { revision: Revision; projectionPending: boolean };

/** Wartet, bis die Read-Models die Revision verarbeitet haben; `false` nach Ablauf der Höchstdauer. */
export type WaitForRevision = (teamId: TeamId, revision: Revision) => Promise<boolean>;

/** Macht ein Team zum aktiven Team eines Trainers. */
export type ActivateTeam = (trainerId: TrainerId, teamId: TeamId) => ResultAsync<void, FileStoreError>;

/** Nur, was der Service aus der Team-Übersicht braucht. */
export type TeamOverview = Pick<ReadModels, 'teamSummary' | 'activeTeams' | 'hasActiveTeamNamed' | 'lastTeamId' | 'revision'>;

/** Teamdaten mit Trainerangabe und Kennzahlen (6.2.2). */
export type TeamDetail = Omit<TeamSummary, 'deletedAt'> & { coaches: string | null };

export type NewTeam = { name: string; season: string; tier: string | null; coaches: string | null };

/** Ein Teil des Anlegens, der nach `TeamCreated` fehlgeschlagen ist; das Team besteht trotzdem (4.5.1). */
export type CreateWarning = { part: 'crest' | 'coaches' | 'activeTeam'; error: TeamWriteError };

export type CreatedTeam = { teamId: TeamId; written: TeamWritten; warnings: CreateWarning[] };

export type TeamServiceDependencies = {
  repository: TeamRepository;
  waitForRevision: WaitForRevision;
  overview: TeamOverview;
  files: TeamFiles;
  activateTeam: ActivateTeam;
};

/** Leerer Text oder nur Leerzeichen gilt als „nicht angegeben“. */
function blankToNull(text: string | null): string | null {
  const trimmed = text?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/**
 * Anlegen, Ändern und Löschen von Teams (4.5). Jeder fachliche Vorgang hat eine eigene Methode,
 * die ihren Ablauf vollständig zeigt.
 *
 * Änderungen an einem bestehenden Team laufen immer gleich ab (5.1.4, 7.1): Team laden,
 * Geschäftsmethode aufrufen, mit der gelesenen Revision speichern. Hat ein anderer Trainer
 * dazwischen gespeichert (`ConcurrencyConflict`), wird einmal neu geladen und die Geschäftsmethode
 * erneut gegen den aktuellen Stand aufgerufen (`#retryOnConflict`). Danach wartet der Service, bis
 * die Read-Models die neue Revision verarbeitet haben, damit der Trainer seine Änderung sofort sieht
 * (`#waitFor`). Ohne neue Events schreibt `save` nichts und liefert die gelesene Revision.
 *
 * Regeln eines Teams prüft allein das Team. Der Service prüft nur, was mehrere Teams betrifft
 * (doppelter Name, letztes Team), und den Bearbeitungskonflikt der Trainerangabe, die als Datei
 * vorliegt. Dateien schreibt er vor dem Event und entfernt sie nach dem Event (4.5.2).
 */
export class TeamService {
  readonly #repository: TeamRepository;
  readonly #waitForRevision: WaitForRevision;
  readonly #overview: TeamOverview;
  readonly #files: TeamFiles;
  readonly #activateTeam: ActivateTeam;

  constructor(dependencies: TeamServiceDependencies) {
    this.#repository = dependencies.repository;
    this.#waitForRevision = dependencies.waitForRevision;
    this.#overview = dependencies.overview;
    this.#files = dependencies.files;
    this.#activateTeam = dependencies.activateTeam;
  }

  /** Ein nicht gelöschtes Team mit Trainerangabe und Kennzahlen, dazu die Revision der Read-Models. */
  readTeam(teamId: TeamId): ResultAsync<{ team: TeamDetail; revision: Revision }, TeamWriteError> {
    return this.#loadSummary(teamId).asyncAndThen(({ summary, revision }) => {
      const { teamId: id, name, season, tier, hasCrest, playerCount, matchCount, trainingCount } = summary;
      const team = { teamId: id, name, season, tier, hasCrest, playerCount, matchCount, trainingCount };
      return this.#files.readCoaches(teamId).map((coaches) => ({ team: { ...team, coaches: blankToNull(coaches) }, revision }));
    });
  }

  /** Ein Bild des Wappens eines nicht gelöschten Teams (6.2.2). */
  readCrest(teamId: TeamId, variant: ImageVariant): ResultAsync<Buffer, TeamServiceError> {
    return this.#loadSummary(teamId)
      .asyncAndThen(() => this.#files.readCrest(teamId, variant))
      .andThen((image) => (image === null ? errAsync({ type: 'CrestNotFound' as const }) : okAsync(image)));
  }

  /**
   * Legt ein Team an (4.5.1):
   * 1. Kein nicht gelöschtes Team darf denselben Namen in derselben Saison haben.
   * 2. `TeamCreated` unter der nächsten freien Nummer speichern (5.1.3).
   * 3. Erst wenn die Nummer feststeht: Wappen und Trainerangabe speichern.
   * 4. Das Team zum aktiven Team des Trainers machen.
   * Scheitert Schritt 3 oder 4, besteht das Team trotzdem; das Ergebnis nennt den Schritt.
   */
  createTeam(trainerId: TrainerId, input: NewTeam, crest?: ImagePair): ResultAsync<CreatedTeam, TeamWriteError> {
    const create = async (): Promise<Result<CreatedTeam, TeamWriteError>> => {
      if (this.#overview.hasActiveTeamNamed(input.name.trim(), input.season)) return err({ type: 'DuplicateTeam' });

      // `TeamCreated` unter der nächsten freien Nummer speichern (5.1.3)
      const tier = blankToNull(input.tier);
      let teamId = this.#overview.lastTeamId() + 1;
      let retried = false;
      let written: TeamWritten;
      for (;;) {
        const saved = await Team.create({ teamId, name: input.name, season: input.season, tier }).asyncAndThen((team) =>
          this.#repository.save(teamId, team, null),
        );
        const [revision, error] = saved.match(
          (value) => [value, null] as const,
          (failure) => [null, failure] as const,
        );
        if (error === null) {
          written = await this.#waitFor(teamId, revision);
          break;
        }
        if (error.type === 'StreamDeleted') {
          teamId += 1; // endgültig gelöschte Nummer überspringen, so oft wie nötig
        } else if (error.type === 'ConcurrencyConflict' && !retried) {
          teamId += 1; // ein anderer Trainer war schneller: einmal die nächste Nummer
          retried = true;
        } else {
          return err(error);
        }
      }
      const warnings: CreateWarning[] = [];

      if (crest) {
        const crestSaved = await this.uploadCrest(teamId, crest);
        crestSaved.match(
          (latest) => (written = latest),
          (error) => warnings.push({ part: 'crest', error }),
        );
      }

      const coaches = blankToNull(input.coaches);
      if (coaches !== null) {
        const coachesSaved = await this.changeCoaches(teamId, coaches);
        coachesSaved.match(
          (latest) => (written = latest),
          (error) => warnings.push({ part: 'coaches', error }),
        );
      }

      const activated = await this.#activateTeam(trainerId, teamId);
      activated.match(
        () => undefined,
        (error) => warnings.push({ part: 'activeTeam', error }),
      );

      return ok({ teamId, written, warnings });
    };
    return new ResultAsync(create());
  }

  renameTeam(teamId: TeamId, name: string, previous: string): ResultAsync<TeamWritten, TeamWriteError> {
    const current = this.#overview.teamSummary(teamId);
    if (current && this.#overview.hasActiveTeamNamed(name.trim(), current.season, teamId)) {
      return errAsync({ type: 'DuplicateTeam' });
    }
    return this.#retryOnConflict(() =>
      this.#repository
        .load(teamId)
        .andThen(({ team, revision }) =>
          team.rename(name, previous).asyncAndThen(() => this.#repository.save(teamId, team, revision)),
        ),
    ).map((revision) => this.#waitFor(teamId, revision));
  }

  changeSeason(teamId: TeamId, season: string, previous: string): ResultAsync<TeamWritten, TeamWriteError> {
    const current = this.#overview.teamSummary(teamId);
    if (current && this.#overview.hasActiveTeamNamed(current.name, season, teamId)) {
      return errAsync({ type: 'DuplicateTeam' });
    }
    return this.#retryOnConflict(() =>
      this.#repository
        .load(teamId)
        .andThen(({ team, revision }) =>
          team.changeSeason(season, previous).asyncAndThen(() => this.#repository.save(teamId, team, revision)),
        ),
    ).map((revision) => this.#waitFor(teamId, revision));
  }

  /** Eine leere Spielklasse entfernt sie. */
  changeTier(teamId: TeamId, tier: string | null, previous: string | null): ResultAsync<TeamWritten, TeamWriteError> {
    return this.#retryOnConflict(() =>
      this.#repository
        .load(teamId)
        .andThen(({ team, revision }) =>
          team
            .changeTier(blankToNull(tier), blankToNull(previous))
            .asyncAndThen(() => this.#repository.save(teamId, team, revision)),
        ),
    ).map((revision) => this.#waitFor(teamId, revision));
  }

  /**
   * Schreibt erst die Datei, dann das Event. Eine leere Trainerangabe entfernt sie. Ohne
   * `previous` (beim Anlegen) wird nicht auf einen Bearbeitungskonflikt geprüft (5.3.9).
   */
  changeCoaches(teamId: TeamId, coaches: string, previous?: string | null): ResultAsync<TeamWritten, TeamWriteError> {
    const value = blankToNull(coaches);
    if (value === null) return this.removeCoaches(teamId, previous);
    const unchanged =
      previous === undefined
        ? okAsync(undefined)
        : this.#files.readCoaches(teamId).andThen((stored) =>
            unlessEditConflict(
              { field: 'coaches', current: blankToNull(stored), value: value, previous: blankToNull(previous) },
              () => ok(undefined),
            ),
          );
    return unchanged
      .andThen(() =>
        this.#retryOnConflict(() =>
          this.#repository.load(teamId).andThen(({ team, revision }) =>
            team
              .changeCoaches()
              .asyncAndThen(() => this.#files.writeCoaches(teamId, value))
              .andThen(() => this.#repository.save(teamId, team, revision)),
          ),
        ),
      )
      .map((revision) => this.#waitFor(teamId, revision));
  }

  /** Schreibt erst das Event, dann löscht er die Datei. */
  removeCoaches(teamId: TeamId, previous?: string | null): ResultAsync<TeamWritten, TeamWriteError> {
    const unchanged =
      previous === undefined
        ? okAsync(undefined)
        : this.#files.readCoaches(teamId).andThen((stored) =>
            unlessEditConflict(
              { field: 'coaches', current: blankToNull(stored), value: null, previous: blankToNull(previous) },
              () => ok(undefined),
            ),
          );
    return unchanged
      .andThen(() =>
        this.#retryOnConflict(() =>
          this.#repository
            .load(teamId)
            .andThen(({ team, revision }) =>
              team.removeCoaches().asyncAndThen(() => this.#repository.save(teamId, team, revision)),
            ),
        ),
      )
      .map((revision) => this.#waitFor(teamId, revision))
      .andThen((written) => this.#files.removeCoaches(teamId).map(() => written));
  }

  /** Schreibt erst die Bilder, dann das Event. */
  uploadCrest(teamId: TeamId, crest: ImagePair): ResultAsync<TeamWritten, TeamWriteError> {
    return this.#retryOnConflict(() =>
      this.#repository.load(teamId).andThen(({ team, revision }) =>
        team
          .uploadCrest()
          .asyncAndThen(() => this.#files.writeCrest(teamId, crest))
          .andThen(() => this.#repository.save(teamId, team, revision)),
      ),
    ).map((revision) => this.#waitFor(teamId, revision));
  }

  /** Schreibt erst das Event, dann löscht er die Bilder. */
  removeCrest(teamId: TeamId): ResultAsync<TeamWritten, TeamWriteError> {
    return this.#retryOnConflict(() =>
      this.#repository
        .load(teamId)
        .andThen(({ team, revision }) => team.removeCrest().asyncAndThen(() => this.#repository.save(teamId, team, revision))),
    )
      .map((revision) => this.#waitFor(teamId, revision))
      .andThen((written) => this.#files.removeCrest(teamId).map(() => written));
  }

  /**
   * Löscht das Team und danach seine Dateien (4.5.2). Das letzte nicht gelöschte Team bleibt.
   * Ein bereits gelöschtes Team erneut zu löschen ändert nichts.
   */
  deleteTeam(teamId: TeamId): ResultAsync<TeamWritten, TeamWriteError> {
    const othersRemain = this.#overview.activeTeams().some((team) => team.teamId !== teamId);
    if (!othersRemain) return errAsync({ type: 'LastTeam' });
    return this.#retryOnConflict(() =>
      this.#repository
        .load(teamId)
        .andThen(({ team, revision }) => team.delete().asyncAndThen(() => this.#repository.save(teamId, team, revision))),
    )
      .map((revision) => this.#waitFor(teamId, revision))
      .andThen((written) => this.#files.removeTeam(teamId).map(() => written));
  }

  /** Das Team aus der Team-Übersicht, solange es besteht und nicht gelöscht ist. */
  #loadSummary(teamId: TeamId): Result<{ summary: TeamSummary; revision: Revision }, TeamWriteError> {
    const summary = this.#overview.teamSummary(teamId);
    const revision = this.#overview.revision(teamId);
    if (!summary || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    if (summary.deletedAt !== null) return err({ type: 'TeamDeleted' });
    return ok({ summary, revision });
  }

  /** Wiederholt einen Schreibversuch einmal, wenn ein anderer Trainer dazwischen gespeichert hat. */
  #retryOnConflict(attempt: () => ResultAsync<Revision, TeamWriteError>): ResultAsync<Revision, TeamWriteError> {
    return attempt().orElse((error) => (error.type === 'ConcurrencyConflict' ? attempt() : errAsync(error)));
  }

  async #waitFor(teamId: TeamId, revision: Revision): Promise<TeamWritten> {
    const reached = await this.#waitForRevision(teamId, revision);
    return { revision, projectionPending: !reached };
  }
}
