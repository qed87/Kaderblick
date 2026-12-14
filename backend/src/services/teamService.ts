import { err, errAsync, ok, okAsync, type Result, ResultAsync } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import { type CreateTeam, Team } from '../domain/team.ts';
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

type TeamChange = (team: Team) => Result<void, DomainError>;
type FileStep = () => ResultAsync<void, FileStoreError>;

const noFileStep: FileStep = () => okAsync(undefined);

/** Leerer Text oder nur Leerzeichen gilt als „nicht angegeben“. */
function blankToNull(text: string | null): string | null {
  const trimmed = text?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/**
 * Anlegen, Ändern und Löschen von Teams (4.5). Jeder fachliche Vorgang hat eine eigene Methode.
 *
 * Gemeinsam ist allen Änderungen an einem bestehenden Team der Ablauf in `#write` (5.1.4, 7.1):
 * Team laden, Geschäftsmethode aufrufen, mit der gelesenen Revision speichern. Hat ein anderer
 * Trainer dazwischen gespeichert (`ConcurrencyConflict`), wird einmal neu geladen und die
 * Geschäftsmethode erneut gegen den aktuellen Stand aufgerufen. Danach wartet der Ablauf, bis die
 * Read-Models die neue Revision verarbeitet haben, damit der Trainer seine Änderung sofort sieht.
 *
 * Regeln eines Teams prüft allein das Team. Der Service prüft nur, was mehrere Teams betrifft
 * (doppelter Name, letztes Team), und den Bearbeitungskonflikt der Trainerangabe, die als Datei
 * vorliegt.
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
    return this.#readable(teamId).asyncAndThen(({ summary, revision }) => {
      const { teamId: id, name, season, tier, hasCrest, playerCount, matchCount, trainingCount } = summary;
      const team = { teamId: id, name, season, tier, hasCrest, playerCount, matchCount, trainingCount };
      return this.#files.readCoaches(teamId).map((coaches) => ({ team: { ...team, coaches: blankToNull(coaches) }, revision }));
    });
  }

  /** Ein Bild des Wappens eines nicht gelöschten Teams (6.2.2). */
  readCrest(teamId: TeamId, variant: ImageVariant): ResultAsync<Buffer, TeamServiceError> {
    return this.#readable(teamId)
      .asyncAndThen(() => this.#files.readCrest(teamId, variant))
      .andThen((image) => (image === null ? errAsync({ type: 'CrestNotFound' as const }) : okAsync(image)));
  }

  /**
   * Legt ein Team unter der nächsten freien Nummer an (4.5.1, 5.1.3). Erst wenn die Nummer
   * feststeht, schreibt der Service Wappen und Trainerangabe und macht das Team zum aktiven Team des
   * Trainers. Scheitert einer dieser Schritte, besteht das Team trotzdem; das Ergebnis nennt ihn.
   */
  createTeam(trainerId: TrainerId, input: NewTeam, crest?: ImagePair): ResultAsync<CreatedTeam, TeamWriteError> {
    if (this.#overview.hasActiveTeamNamed(input.name.trim(), input.season)) return errAsync({ type: 'DuplicateTeam' });
    const team = { name: input.name, season: input.season, tier: blankToNull(input.tier) };
    return this.#createNumbered(team, this.#overview.lastTeamId() + 1, false)
      .andThen(({ teamId, revision }) => this.#waitFor(teamId, revision).map((written) => ({ teamId, written })))
      .andThen(({ teamId, written }) =>
        this.#completeCreation(trainerId, teamId, { crest, coaches: blankToNull(input.coaches) }, written),
      );
  }

  renameTeam(teamId: TeamId, name: string, previous: string): ResultAsync<TeamWritten, TeamWriteError> {
    return this.#ensureUnique(teamId, { name: name.trim() }).asyncAndThen(() =>
      this.#write(teamId, (team) => team.rename(name, previous)),
    );
  }

  changeSeason(teamId: TeamId, season: string, previous: string): ResultAsync<TeamWritten, TeamWriteError> {
    return this.#ensureUnique(teamId, { season }).asyncAndThen(() =>
      this.#write(teamId, (team) => team.changeSeason(season, previous)),
    );
  }

  /** Eine leere Spielklasse entfernt sie. */
  changeTier(teamId: TeamId, tier: string | null, previous: string | null): ResultAsync<TeamWritten, TeamWriteError> {
    return this.#write(teamId, (team) => team.changeTier(blankToNull(tier), blankToNull(previous)));
  }

  /** Schreibt erst die Bilder, dann das Event (4.5.2). */
  uploadCrest(teamId: TeamId, crest: ImagePair): ResultAsync<TeamWritten, TeamWriteError> {
    return this.#write(
      teamId,
      (team) => team.uploadCrest(),
      () => this.#files.writeCrest(teamId, crest),
    );
  }

  /** Schreibt erst das Event, dann löscht er die Bilder (4.5.2). */
  removeCrest(teamId: TeamId): ResultAsync<TeamWritten, TeamWriteError> {
    return this.#write(teamId, (team) => team.removeCrest()).andThen((written) =>
      this.#files.removeCrest(teamId).map(() => written),
    );
  }

  /**
   * Schreibt erst die Datei, dann das Event (4.5.2). Eine leere Trainerangabe entfernt sie. Ohne
   * `previous` (beim Anlegen) wird nicht auf einen Bearbeitungskonflikt geprüft.
   */
  changeCoaches(teamId: TeamId, coaches: string, previous?: string | null): ResultAsync<TeamWritten, TeamWriteError> {
    const value = blankToNull(coaches);
    if (value === null) return this.removeCoaches(teamId, previous);
    return this.#ensureCoachesUnchanged(teamId, value, previous).andThen(() =>
      this.#write(
        teamId,
        (team) => team.changeCoaches(),
        () => this.#files.writeCoaches(teamId, value),
      ),
    );
  }

  /** Schreibt erst das Event, dann löscht er die Datei (4.5.2). */
  removeCoaches(teamId: TeamId, previous?: string | null): ResultAsync<TeamWritten, TeamWriteError> {
    return this.#ensureCoachesUnchanged(teamId, null, previous)
      .andThen(() => this.#write(teamId, (team) => team.removeCoaches()))
      .andThen((written) => this.#files.removeCoaches(teamId).map(() => written));
  }

  /**
   * Löscht das Team und danach seine Dateien (4.5.2). Das letzte nicht gelöschte Team bleibt.
   * Ein bereits gelöschtes Team erneut zu löschen ändert nichts.
   */
  deleteTeam(teamId: TeamId): ResultAsync<TeamWritten, TeamWriteError> {
    const othersRemain = this.#overview.activeTeams().some((team) => team.teamId !== teamId);
    if (!othersRemain) return errAsync({ type: 'LastTeam' });
    return this.#write(teamId, (team) => team.delete()).andThen((written) =>
      this.#files.removeTeam(teamId).map(() => written),
    );
  }

  /**
   * Speichert das neue Team mit `NO_STREAM` (5.1.3). Eine gesperrte Nummer wird übersprungen, so
   * oft wie nötig; besteht der Stream schon, wird einmal die nächste Nummer versucht.
   */
  #createNumbered(
    input: Omit<CreateTeam, 'teamId'>,
    teamId: TeamId,
    retried: boolean,
  ): ResultAsync<{ teamId: TeamId; revision: Revision }, TeamWriteError> {
    return Team.create({ ...input, teamId })
      .asyncAndThen((team) => this.#repository.save(teamId, team, null))
      .map((revision) => ({ teamId, revision }))
      .orElse((error) => {
        if (error.type === 'StreamDeleted') return this.#createNumbered(input, teamId + 1, retried);
        if (error.type === 'ConcurrencyConflict' && !retried) return this.#createNumbered(input, teamId + 1, true);
        return errAsync(error);
      });
  }

  #completeCreation(
    trainerId: TrainerId,
    teamId: TeamId,
    { crest, coaches }: { crest: ImagePair | undefined; coaches: string | null },
    written: TeamWritten,
  ): ResultAsync<CreatedTeam, never> {
    const warnings: CreateWarning[] = [];
    /** Ein Schritt nach `TeamCreated`; scheitert er, bleibt der bisherige Stand und das Ergebnis nennt ihn. */
    const attempt =
      (part: CreateWarning['part'], step: ((latest: TeamWritten) => ResultAsync<TeamWritten, TeamWriteError>) | null) =>
      (latest: TeamWritten): ResultAsync<TeamWritten, never> =>
        step === null
          ? okAsync(latest)
          : step(latest).orElse((error) => {
              warnings.push({ part, error });
              return okAsync(latest);
            });
    return okAsync<TeamWritten>(written)
      .andThen(attempt('crest', crest === undefined ? null : () => this.uploadCrest(teamId, crest)))
      .andThen(attempt('coaches', coaches === null ? null : () => this.changeCoaches(teamId, coaches)))
      .andThen(attempt('activeTeam', (latest) => this.#activateTeam(trainerId, teamId).map(() => latest)))
      .map((latest) => ({ teamId, written: latest, warnings }));
  }

  /** Das Team aus der Team-Übersicht, solange es besteht und nicht gelöscht ist. */
  #readable(teamId: TeamId): Result<{ summary: TeamSummary; revision: Revision }, TeamWriteError> {
    const summary = this.#overview.teamSummary(teamId);
    const revision = this.#overview.revision(teamId);
    if (!summary || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    if (summary.deletedAt !== null) return err({ type: 'TeamDeleted' });
    return ok({ summary, revision });
  }

  /** Kein anderes nicht gelöschtes Team darf danach denselben Namen in derselben Saison haben. */
  #ensureUnique(teamId: TeamId, change: { name?: string; season?: string }): Result<void, TeamWriteError> {
    const current = this.#overview.teamSummary(teamId);
    if (!current) return ok(undefined);
    const name = change.name ?? current.name;
    const season = change.season ?? current.season;
    return this.#overview.hasActiveTeamNamed(name, season, teamId) ? err({ type: 'DuplicateTeam' }) : ok(undefined);
  }

  /** Bearbeitungskonflikt der Trainerangabe, verglichen mit der Datei (5.3.9). */
  #ensureCoachesUnchanged(
    teamId: TeamId,
    value: string | null,
    previous: string | null | undefined,
  ): ResultAsync<void, TeamWriteError> {
    if (previous === undefined) return okAsync(undefined);
    return this.#files.readCoaches(teamId).andThen((stored) =>
      unlessEditConflict(
        { field: 'coaches', current: blankToNull(stored), value, previous: blankToNull(previous) },
        () => ok(undefined),
      ),
    );
  }

  /**
   * Gemeinsamer Ablauf aller Änderungen an einem bestehenden Team. `beforeSave` schreibt eine
   * Datei, nachdem die Geschäftsmethode die Änderung erlaubt hat und bevor das Event gespeichert
   * wird. Ohne neue Events schreibt `save` nichts und liefert die gelesene Revision.
   */
  #write(teamId: TeamId, change: TeamChange, beforeSave: FileStep = noFileStep): ResultAsync<TeamWritten, TeamWriteError> {
    const attempt = () =>
      this.#repository
        .load(teamId)
        .andThen(({ team, revision }) =>
          change(team)
            .asyncAndThen(beforeSave)
            .andThen(() => this.#repository.save(teamId, team, revision)),
        );
    return attempt()
      .orElse((error) => (error.type === 'ConcurrencyConflict' ? attempt() : errAsync(error)))
      .andThen((revision) => this.#waitFor(teamId, revision));
  }

  #waitFor(teamId: TeamId, revision: Revision): ResultAsync<TeamWritten, never> {
    return ResultAsync.fromSafePromise(this.#waitForRevision(teamId, revision)).map((reached) => ({
      revision,
      projectionPending: !reached,
    }));
  }
}
