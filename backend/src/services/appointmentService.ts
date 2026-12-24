import { randomUUID } from 'node:crypto';
import { err, ok, type Result } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import type { Team } from '../domain/team.ts';
import { unlessEditConflict } from '../domain/values.ts';
import type { ReadModels } from '../projections/readModels.ts';
import type { TeamReadModel } from '../projections/teamReadModel.ts';
import type { AppointmentFiles } from '../repositories/appointmentFiles.ts';
import type { FileStoreError } from '../repositories/fileStore.ts';
import type { PlayerFiles, PlayerFilesError } from '../repositories/playerFiles.ts';
import type { Revision, TeamRepository, TeamRepositoryError } from '../repositories/teamRepository.ts';
import type { PerformanceChange } from '../schemas/appointments.ts';
import type { AppointmentId, PlayerId, TeamId } from '../schemas/ids.ts';
import type { ServiceLog } from './serviceLog.ts';
import { readSquadPlayers, type SquadPlayerView } from './squadPlayers.ts';
import { blankToNull } from './texts.ts';

export type AppointmentServiceError = DomainError | TeamRepositoryError | PlayerFilesError;

export type AppointmentWritten = { revision: Revision; projectionPending: boolean };

export type AppointmentServiceDependencies = {
  repository: TeamRepository;
  waitForRevision: (teamId: TeamId, revision: Revision) => Promise<boolean>;
  readModels: Pick<ReadModels, 'teamSummary' | 'activeTeam' | 'revision'>;
  appointmentFiles: AppointmentFiles;
  playerFiles: PlayerFiles;
  log: ServiceLog;
};

type SummaryBase = { appointmentId: AppointmentId; hasNotes: boolean };
type RatingBase = { playerId: PlayerId; hasComment: boolean };

/** Bewertung eines Spielers mit Profildaten und Kommentar. */
export type PlayerRating<Rating> = Rating & SquadPlayerView & { comment: string | null };
/** Bewertungsansicht eines Termins (4.3.3). */
export type AppointmentView<Summary, Rating> = Summary & { notes: string | null; ratings: PlayerRating<Rating>[] };

/** Notiz oder Kommentar: der Text liegt als Datei vor, das Event ist nur ein Verweis (5.4.3). */
type TextEdit = {
  field: 'notes' | 'comment';
  value: string | null;
  previous: string | null;
  /** Meldet das Schreiben bzw. Entfernen beim Team; prüft dabei Termin und Spieler. */
  record: (team: Team) => Result<void, DomainError>;
  read: () => Promise<Result<string, FileStoreError>>;
  write: (text: string) => Promise<Result<void, FileStoreError>>;
  remove: () => Promise<Result<void, FileStoreError>>;
};

/** Ob nach einer Änderung etwas zu speichern ist. */
type Change = 'changed' | 'unchanged';

const ATTRIBUTES = {
  'attributes.effort': 'effort',
  'attributes.technique': 'technique',
  'attributes.gameIntelligence': 'gameIntelligence',
  'attributes.duels': 'duels',
  'attributes.teamSpirit': 'teamSpirit',
} as const;

/**
 * Was Spieltage und Trainings gemeinsam haben: lesen, löschen, Notiz, Kommentar und Zurücksetzen.
 * Die Unterklassen ergänzen das Anlegen und die Felder ihrer Termin-Art.
 *
 * Änderungen laufen wie im `TeamService` ab: laden, Geschäftsmethode aufrufen, speichern, bei
 * `ConcurrencyConflict` einmal wiederholen, auf die Read-Models warten. Die gemeinsamen Methoden
 * des Teams (5.3.3, 5.3.6) gelten für beide Termin-Arten; `ensureKind` lehnt deshalb vorher die ID
 * der anderen Art wie eine unbekannte ab.
 */
export abstract class AppointmentService<Summary extends SummaryBase, Rating extends RatingBase> {
  readonly #deps: AppointmentServiceDependencies;

  constructor(deps: AppointmentServiceDependencies) {
    this.#deps = deps;
  }

  protected abstract ensureKind(team: Team, appointmentId: AppointmentId): Result<void, DomainError>;
  protected abstract findDetail(
    team: TeamReadModel,
    appointmentId: AppointmentId,
  ): { appointment: Summary; ratings: Rating[] } | undefined;
  /** Bewertung eines Spielers, für den noch nichts erfasst ist. */
  protected abstract emptyRating(playerId: PlayerId): Rating;
  /** Ob Einsatz bzw. Anwesenheit erfasst ist. */
  protected abstract isRecorded(rating: Rating): boolean;

  // Lesen

  /**
   * Bewertungsansicht (4.3.3): alle aktiven Kaderspieler, inaktive nur, wenn für sie schon etwas
   * erfasst ist.
   */
  async read(
    teamId: TeamId,
    appointmentId: AppointmentId,
  ): Promise<Result<{ appointment: AppointmentView<Summary, Rating>; revision: Revision }, AppointmentServiceError>> {
    const found = this.#find(teamId, appointmentId);
    if (found.isErr()) return err(found.error);
    const { team, revision, detail } = found.value;

    const recorded = new Map(detail.ratings.map((rating) => [rating.playerId, rating]));
    const shown = team.squad().filter((player) => {
      const rating = recorded.get(player.playerId);
      return player.active || (rating !== undefined && (this.isRecorded(rating) || rating.hasComment));
    });
    const players = await readSquadPlayers(shown, this.#deps.playerFiles, this.#deps.log);
    if (players.isErr()) return err(players.error);

    const ratings: PlayerRating<Rating>[] = [];
    for (const player of players.value) {
      const rating = await this.#withComment(teamId, appointmentId, player, recorded.get(player.playerId));
      if (rating.isErr()) return err(rating.error);
      ratings.push(rating.value);
    }

    const notes = detail.appointment.hasNotes ? await this.#deps.appointmentFiles.readNotes(teamId, appointmentId) : ok('');
    if (notes.isErr()) return err(notes.error);
    return ok({ appointment: { ...detail.appointment, notes: blankToNull(notes.value), ratings }, revision });
  }

  /** Die Bewertung eines Spielers, wie sie in der Bewertungsansicht steht. */
  async readRating(
    teamId: TeamId,
    appointmentId: AppointmentId,
    playerId: PlayerId,
  ): Promise<Result<PlayerRating<Rating>, AppointmentServiceError>> {
    const found = this.#find(teamId, appointmentId);
    if (found.isErr()) return err(found.error);
    const { team, detail } = found.value;

    const entry = team.squad().filter((player) => player.playerId === playerId);
    const players = await readSquadPlayers(entry, this.#deps.playerFiles, this.#deps.log);
    if (players.isErr()) return err(players.error);
    const [player] = players.value;
    if (!player) return err({ type: 'PlayerNotInSquad', playerId });

    return this.#withComment(teamId, appointmentId, player, detail.ratings.find((rating) => rating.playerId === playerId));
  }

  // Schreiben

  /** Löscht den Termin und danach Notiz und Kommentare (5.4.4). */
  async delete(teamId: TeamId, appointmentId: AppointmentId): Promise<Result<AppointmentWritten, AppointmentServiceError>> {
    const written = await this.edit(teamId, appointmentId, (team) => team.deleteAppointment(appointmentId));
    if (written.isErr()) return err(written.error);

    const removed = await this.#deps.appointmentFiles.removeAppointment(teamId, appointmentId);
    if (removed.isErr()) this.#logCleanup(removed.error, teamId, appointmentId);
    return written;
  }

  async resetRating(
    teamId: TeamId,
    appointmentId: AppointmentId,
    playerId: PlayerId,
  ): Promise<Result<AppointmentWritten, AppointmentServiceError>> {
    return this.edit(teamId, appointmentId, (team) => team.resetRating(appointmentId, playerId));
  }

  protected changeNotes(
    teamId: TeamId,
    appointmentId: AppointmentId,
    change: { value: string | null; previous: string | null },
  ): Promise<Result<AppointmentWritten, AppointmentServiceError>> {
    const files = this.#deps.appointmentFiles;
    const value = blankToNull(change.value);
    return this.#editText(teamId, appointmentId, {
      field: 'notes',
      value,
      previous: blankToNull(change.previous),
      record: (team) =>
        value === null ? team.removeAppointmentNotes(appointmentId) : team.writeAppointmentNotes(appointmentId),
      read: async () => files.readNotes(teamId, appointmentId),
      write: async (text) => files.writeNotes(teamId, appointmentId, text),
      remove: async () => files.removeNotes(teamId, appointmentId),
    });
  }

  protected changeComment(
    teamId: TeamId,
    appointmentId: AppointmentId,
    playerId: PlayerId,
    change: { value: string | null; previous: string | null },
  ): Promise<Result<AppointmentWritten, AppointmentServiceError>> {
    const files = this.#deps.appointmentFiles;
    const value = blankToNull(change.value);
    return this.#editText(teamId, appointmentId, {
      field: 'comment',
      value,
      previous: blankToNull(change.previous),
      record: (team) =>
        value === null
          ? team.removeRatingComment(appointmentId, playerId)
          : team.writeRatingComment(appointmentId, playerId),
      read: async () => files.readComment(teamId, appointmentId, playerId),
      write: async (text) => files.writeComment(teamId, appointmentId, playerId, text),
      remove: async () => files.removeComment(teamId, appointmentId, playerId),
    });
  }

  /** Bildet ein Feld der gemeinsamen Leistungswerte auf seine Geschäftsmethode ab. */
  protected changePerformance(
    team: Team,
    appointmentId: AppointmentId,
    playerId: PlayerId,
    change: PerformanceChange,
  ): Result<void, DomainError> {
    switch (change.field) {
      case 'grade':
        return change.value === null
          ? team.withdrawPerformanceGrade(appointmentId, playerId, change.previous)
          : team.gradePerformance(appointmentId, playerId, change.value, change.previous);
      case 'fairness':
        return change.value === null
          ? team.withdrawFairnessGrade(appointmentId, playerId, change.previous)
          : team.gradeFairness(appointmentId, playerId, change.value, change.previous);
      default:
        return change.value === null
          ? team.withdrawAttribute(appointmentId, playerId, ATTRIBUTES[change.field], change.previous)
          : team.rateAttribute(appointmentId, playerId, ATTRIBUTES[change.field], change.value, change.previous);
    }
  }

  /**
   * Legt einen Termin mit neuer ID an. Alle Events entstehen in einem Schreibvorgang; die Notiz
   * wird vorher als Datei geschrieben (4.3.1, 5.4.3).
   */
  protected async create(
    teamId: TeamId,
    notes: string | null,
    schedule: (team: Team, appointmentId: AppointmentId) => Result<void, DomainError>,
  ): Promise<Result<{ appointmentId: AppointmentId; written: AppointmentWritten }, AppointmentServiceError>> {
    const appointmentId = randomUUID();
    const text = blankToNull(notes);

    const written = await this.#save(teamId, async (team) => {
      const scheduled = schedule(team, appointmentId);
      if (scheduled.isErr()) return err(scheduled.error);
      if (text === null) return ok('changed');

      const noted = team.writeAppointmentNotes(appointmentId);
      if (noted.isErr()) return err(noted.error);
      const saved = await this.#deps.appointmentFiles.writeNotes(teamId, appointmentId, text);
      return saved.map(() => 'changed');
    });
    return written.map((value) => ({ appointmentId, written: value }));
  }

  /** Sammelaktion (5.3.7, 5.3.8): liefert die Anzahl neu erfasster Spieler, je Spieler entsteht ein Event. */
  protected async mark(
    teamId: TeamId,
    appointmentId: AppointmentId,
    markAll: (team: Team) => Result<void, DomainError>,
  ): Promise<Result<{ marked: number; written: AppointmentWritten }, AppointmentServiceError>> {
    let marked = 0;
    const written = await this.edit(teamId, appointmentId, (team) =>
      markAll(team).map(() => {
        marked = team.pendingEvents.length;
      }),
    );
    return written.map((value) => ({ marked, written: value }));
  }

  /** Ändert einen bestehenden Termin dieser Art. */
  protected edit(
    teamId: TeamId,
    appointmentId: AppointmentId,
    change: (team: Team) => Result<void, DomainError>,
  ): Promise<Result<AppointmentWritten, AppointmentServiceError>> {
    return this.#save(teamId, async (team) =>
      this.ensureKind(team, appointmentId)
        .andThen(() => change(team))
        .map(() => 'changed'),
    );
  }

  /** Read-Model eines nicht gelöschten Teams mit seiner Revision. */
  protected activeTeam(teamId: TeamId): Result<{ team: TeamReadModel; revision: Revision }, AppointmentServiceError> {
    const summary = this.#deps.readModels.teamSummary(teamId);
    if (summary && summary.deletedAt !== null) return err({ type: 'TeamDeleted' });
    const team = this.#deps.readModels.activeTeam(teamId);
    const revision = this.#deps.readModels.revision(teamId);
    if (!team || revision === undefined) return err({ type: 'TeamNotFound', teamId });
    return ok({ team, revision });
  }

  #find(teamId: TeamId, appointmentId: AppointmentId) {
    return this.activeTeam(teamId).andThen(({ team, revision }) => {
      const detail = this.findDetail(team, appointmentId);
      if (!detail) return err({ type: 'AppointmentNotFound' as const, appointmentId });
      return ok({ team, revision, detail });
    });
  }

  async #withComment(
    teamId: TeamId,
    appointmentId: AppointmentId,
    player: SquadPlayerView,
    recorded: Rating | undefined,
  ): Promise<Result<PlayerRating<Rating>, FileStoreError>> {
    const rating = recorded ?? this.emptyRating(player.playerId);
    const comment = rating.hasComment
      ? await this.#deps.appointmentFiles.readComment(teamId, appointmentId, player.playerId)
      : ok('');
    return comment.map((text) => ({ ...player, ...rating, comment: blankToNull(text) }));
  }

  /**
   * Ändert einen Text, der als Datei vorliegt. Geprüft wird in der Reihenfolge aus 5.3.9: erst das
   * Team, dann der Bearbeitungskonflikt mit dem Text der Datei. Geschrieben wird erst die Datei,
   * dann das Event; entfernt wird erst nach dem Event (5.4.3).
   */
  async #editText(
    teamId: TeamId,
    appointmentId: AppointmentId,
    edit: TextEdit,
  ): Promise<Result<AppointmentWritten, AppointmentServiceError>> {
    const { field, value, previous } = edit;
    let fileWritten = false;

    const written = await this.#save(teamId, async (team) => {
      const recorded = this.ensureKind(team, appointmentId).andThen(() => edit.record(team));
      if (recorded.isErr()) return err(recorded.error);
      // Beim zweiten Versuch steht schon der eigene Text in der Datei; verglichen wurde beim ersten.
      if (fileWritten) return ok('changed');

      const stored = await edit.read();
      if (stored.isErr()) return err(stored.error);
      const current = blankToNull(stored.value);
      const unchanged = unlessEditConflict({ field, current, value, previous }, () => ok(undefined));
      if (unchanged.isErr()) return err(unchanged.error);
      if (value === null) return ok('changed');
      if (value === current) return ok('unchanged');

      const saved = await edit.write(value);
      fileWritten = saved.isOk();
      return saved.map(() => 'changed');
    });
    if (written.isErr() || value !== null) return written;

    const removed = await edit.remove();
    if (removed.isErr()) this.#logCleanup(removed.error, teamId, appointmentId);
    return written;
  }

  /**
   * Lädt das Team, lässt es ändern und speichert die neuen Events; bei einem `ConcurrencyConflict`
   * einmal erneut. Meldet `change`, dass sich nichts geändert hat, wird nichts geschrieben (Regel 12).
   */
  async #save(
    teamId: TeamId,
    change: (team: Team) => Promise<Result<Change, AppointmentServiceError>>,
  ): Promise<Result<AppointmentWritten, AppointmentServiceError>> {
    const attempt = async (): Promise<Result<Revision, AppointmentServiceError>> => {
      const loaded = await this.#deps.repository.load(teamId);
      if (loaded.isErr()) return err(loaded.error);
      const { team, revision } = loaded.value;

      const changed = await change(team);
      if (changed.isErr()) return err(changed.error);
      if (changed.value === 'unchanged') return ok(revision);
      return this.#deps.repository.save(teamId, team, revision);
    };

    let saved = await attempt();
    if (saved.isErr() && saved.error.type === 'ConcurrencyConflict') saved = await attempt();
    if (saved.isErr()) return err(saved.error);

    const reached = await this.#deps.waitForRevision(teamId, saved.value);
    return ok({ revision: saved.value, projectionPending: !reached });
  }

  /** Die Änderung ist gespeichert; übrig gebliebene Dateien holt der Aufräumjob nach (5.4.3). */
  #logCleanup(error: FileStoreError, teamId: TeamId, appointmentId: AppointmentId): void {
    this.#deps.log.error({ error, teamId, appointmentId }, 'Dateien eines Termins konnten nicht gelöscht werden');
  }
}
