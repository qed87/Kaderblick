import { err, ok, type Result } from 'neverthrow';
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
import type { ServiceLog } from './serviceLog.ts';
import { blankToNull } from './texts.ts';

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
export type ActivateTeam = (trainerId: TrainerId, teamId: TeamId) => Promise<Result<void, FileStoreError>>;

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
  log: ServiceLog;
};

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
  readonly #log: ServiceLog;

  constructor(dependencies: TeamServiceDependencies) {
    this.#repository = dependencies.repository;
    this.#waitForRevision = dependencies.waitForRevision;
    this.#overview = dependencies.overview;
    this.#files = dependencies.files;
    this.#activateTeam = dependencies.activateTeam;
    this.#log = dependencies.log;
  }

  /** Ein nicht gelöschtes Team mit Trainerangabe und Kennzahlen, dazu die Revision der Read-Models. */
  async readTeam(teamId: TeamId): Promise<Result<{ team: TeamDetail; revision: Revision }, TeamWriteError>> {
    const found = this.#loadSummary(teamId);
    if (found.isErr()) return err(found.error);
    const { summary, revision } = found.value;

    const coaches = await this.#files.readCoaches(teamId);
    if (coaches.isErr()) return err(coaches.error);

    const { teamId: id, name, season, tier, hasCrest, playerCount, matchCount, trainingCount } = summary;
    const team = { teamId: id, name, season, tier, hasCrest, playerCount, matchCount, trainingCount };
    return ok({ team: { ...team, coaches: blankToNull(coaches.value) }, revision });
  }

  /** Ein Bild des Wappens eines nicht gelöschten Teams (6.2.2). */
  async readCrest(
    teamId: TeamId,
    variant: ImageVariant,
  ): Promise<Result<{ image: Buffer; revision: Revision }, TeamServiceError>> {
    const found = this.#loadSummary(teamId);
    if (found.isErr()) return err(found.error);

    const image = await this.#files.readCrest(teamId, variant);
    if (image.isErr()) return err(image.error);
    if (image.value === null) return err({ type: 'CrestNotFound' });
    return ok({ image: image.value, revision: found.value.revision });
  }

  /**
   * Legt ein Team an (4.5.1):
   * 1. Kein nicht gelöschtes Team darf denselben Namen in derselben Saison haben.
   * 2. `TeamCreated` unter der nächsten freien Nummer speichern (5.1.3).
   * 3. Erst wenn die Nummer feststeht: Wappen und Trainerangabe speichern.
   * 4. Das Team zum aktiven Team des Trainers machen.
   * Scheitert Schritt 3 oder 4, besteht das Team trotzdem; das Ergebnis nennt den Schritt.
   */
  async createTeam(trainerId: TrainerId, input: NewTeam, crest?: ImagePair): Promise<Result<CreatedTeam, TeamWriteError>> {
    if (this.#overview.hasActiveTeamNamed(input.name.trim(), input.season)) return err({ type: 'DuplicateTeam' });

    // `TeamCreated` unter der nächsten freien Nummer speichern (5.1.3)
    const tier = blankToNull(input.tier);
    let teamId = this.#overview.lastTeamId() + 1;
    let retried = false;
    let written: TeamWritten;
    for (;;) {
      const created = Team.create({ teamId, name: input.name, season: input.season, tier });
      if (created.isErr()) return err(created.error);
      const saved = await this.#repository.save(teamId, created.value, null);
      if (saved.isOk()) {
        written = await this.#waitFor(teamId, saved.value);
        break;
      }
      if (saved.error.type === 'StreamDeleted') {
        teamId += 1; // endgültig gelöschte Nummer überspringen, so oft wie nötig
      } else if (saved.error.type === 'ConcurrencyConflict' && !retried) {
        teamId += 1; // ein anderer Trainer war schneller: einmal die nächste Nummer
        retried = true;
      } else {
        return err(saved.error);
      }
    }
    const warnings: CreateWarning[] = [];

    if (crest) {
      const crestSaved = await this.uploadCrest(teamId, crest);
      if (crestSaved.isOk()) written = crestSaved.value;
      else warnings.push({ part: 'crest', error: crestSaved.error });
    }

    const coaches = blankToNull(input.coaches);
    if (coaches !== null) {
      const coachesSaved = await this.changeCoaches(teamId, coaches);
      if (coachesSaved.isOk()) written = coachesSaved.value;
      else warnings.push({ part: 'coaches', error: coachesSaved.error });
    }

    const activated = await this.#activateTeam(trainerId, teamId);
    if (activated.isErr()) warnings.push({ part: 'activeTeam', error: activated.error });

    return ok({ teamId, written, warnings });
  }

  async renameTeam(teamId: TeamId, name: string, previous: string): Promise<Result<TeamWritten, TeamWriteError>> {
    const current = this.#overview.teamSummary(teamId);
    if (current && this.#overview.hasActiveTeamNamed(name.trim(), current.season, teamId)) {
      return err({ type: 'DuplicateTeam' });
    }

    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const renamed = team.rename(name, previous);
      if (renamed.isErr()) return err(renamed.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);

    return ok(await this.#waitFor(teamId, saved.value));
  }

  async changeSeason(teamId: TeamId, season: string, previous: string): Promise<Result<TeamWritten, TeamWriteError>> {
    const current = this.#overview.teamSummary(teamId);
    if (current && this.#overview.hasActiveTeamNamed(current.name, season, teamId)) {
      return err({ type: 'DuplicateTeam' });
    }

    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const changed = team.changeSeason(season, previous);
      if (changed.isErr()) return err(changed.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);

    return ok(await this.#waitFor(teamId, saved.value));
  }

  /** Eine leere Spielklasse entfernt sie. */
  async changeTier(teamId: TeamId, tier: string | null, previous: string | null): Promise<Result<TeamWritten, TeamWriteError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const changed = team.changeTier(blankToNull(tier), blankToNull(previous));
      if (changed.isErr()) return err(changed.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);

    return ok(await this.#waitFor(teamId, saved.value));
  }

  /**
   * Schreibt erst die Datei, dann das Event. Eine leere Trainerangabe entfernt sie. Ohne
   * `previous` (beim Anlegen) wird nicht auf einen Bearbeitungskonflikt geprüft (5.3.9).
   */
  async changeCoaches(teamId: TeamId, coaches: string, previous?: string | null): Promise<Result<TeamWritten, TeamWriteError>> {
    const value = blankToNull(coaches);
    if (value === null) return this.removeCoaches(teamId, previous);

    if (previous !== undefined) {
      const stored = await this.#files.readCoaches(teamId);
      if (stored.isErr()) return err(stored.error);
      const edit = { field: 'coaches', current: blankToNull(stored.value), value, previous: blankToNull(previous) };
      const unchanged = unlessEditConflict(edit, () => ok(undefined));
      if (unchanged.isErr()) return err(unchanged.error);
    }

    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const changed = team.changeCoaches();
      if (changed.isErr()) return err(changed.error);

      const written = await this.#files.writeCoaches(teamId, value);
      if (written.isErr()) return err(written.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);

    return ok(await this.#waitFor(teamId, saved.value));
  }

  /** Schreibt erst das Event, dann löscht er die Datei. */
  async removeCoaches(teamId: TeamId, previous?: string | null): Promise<Result<TeamWritten, TeamWriteError>> {
    if (previous !== undefined) {
      const stored = await this.#files.readCoaches(teamId);
      if (stored.isErr()) return err(stored.error);
      const edit = { field: 'coaches', current: blankToNull(stored.value), value: null, previous: blankToNull(previous) };
      const unchanged = unlessEditConflict(edit, () => ok(undefined));
      if (unchanged.isErr()) return err(unchanged.error);
    }

    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const removed = team.removeCoaches();
      if (removed.isErr()) return err(removed.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);
    const written = await this.#waitFor(teamId, saved.value);

    const fileRemoved = await this.#files.removeCoaches(teamId);
    if (fileRemoved.isErr()) this.#logCleanup(fileRemoved.error, teamId);

    return ok(written);
  }

  /** Schreibt erst die Bilder, dann das Event. */
  async uploadCrest(teamId: TeamId, crest: ImagePair): Promise<Result<TeamWritten, TeamWriteError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const uploaded = team.uploadCrest();
      if (uploaded.isErr()) return err(uploaded.error);

      const written = await this.#files.writeCrest(teamId, crest);
      if (written.isErr()) return err(written.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);

    return ok(await this.#waitFor(teamId, saved.value));
  }

  /** Schreibt erst das Event, dann löscht er die Bilder. */
  async removeCrest(teamId: TeamId): Promise<Result<TeamWritten, TeamWriteError>> {
    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const removed = team.removeCrest();
      if (removed.isErr()) return err(removed.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);
    const written = await this.#waitFor(teamId, saved.value);

    const filesRemoved = await this.#files.removeCrest(teamId);
    if (filesRemoved.isErr()) this.#logCleanup(filesRemoved.error, teamId);

    return ok(written);
  }

  /**
   * Löscht das Team und danach seine Dateien (4.5.2). Das letzte nicht gelöschte Team bleibt.
   * Ein bereits gelöschtes Team erneut zu löschen ändert nichts.
   */
  async deleteTeam(teamId: TeamId): Promise<Result<TeamWritten, TeamWriteError>> {
    const othersRemain = this.#overview.activeTeams().some((team) => team.teamId !== teamId);
    if (!othersRemain) return err({ type: 'LastTeam' });

    const saved = await this.#retryOnConflict(async () => {
      const loaded = await this.#repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const deleted = team.delete();
      if (deleted.isErr()) return err(deleted.error);

      return this.#repository.save(teamId, team, revision);
    });
    if (saved.isErr()) return err(saved.error);
    const written = await this.#waitFor(teamId, saved.value);

    const filesRemoved = await this.#files.removeTeam(teamId);
    if (filesRemoved.isErr()) this.#logCleanup(filesRemoved.error, teamId);

    return ok(written);
  }

  /** Das Team aus der Team-Übersicht, solange es besteht und nicht gelöscht ist. */
  #loadSummary(teamId: TeamId): Result<{ summary: TeamSummary; revision: Revision }, TeamWriteError> {
    const summary = this.#overview.teamSummary(teamId);
    const revision = this.#overview.revision(teamId);
    if (!summary || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    if (summary.deletedAt !== null) return err({ type: 'TeamDeleted' });
    return ok({ summary, revision });
  }

  /** Die Änderung ist gespeichert; übrig gebliebene Dateien holt der Aufräumjob nach (5.4.3). */
  #logCleanup(error: FileStoreError, teamId: TeamId): void {
    this.#log.error({ error, teamId }, 'Dateien eines Teams konnten nicht gelöscht werden');
  }

  /** Wiederholt einen Schreibversuch einmal, wenn ein anderer Trainer dazwischen gespeichert hat. */
  async #retryOnConflict(attempt: () => Promise<Result<Revision, TeamWriteError>>): Promise<Result<Revision, TeamWriteError>> {
    const first = await attempt();
    if (first.isErr() && first.error.type === 'ConcurrencyConflict') return attempt();
    return first;
  }

  async #waitFor(teamId: TeamId, revision: Revision): Promise<TeamWritten> {
    const reached = await this.#waitForRevision(teamId, revision);
    return { revision, projectionPending: !reached };
  }
}
