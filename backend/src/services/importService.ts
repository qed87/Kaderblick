import { randomUUID } from 'node:crypto';
import { err, ok, type Result } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import { attendanceCounts, participationCounts } from '../domain/rating.ts';
import { Team } from '../domain/team.ts';
import type { ReadModels } from '../projections/readModels.ts';
import type { AppointmentFiles } from '../repositories/appointmentFiles.ts';
import type { FileStoreError } from '../repositories/fileStore.ts';
import type { PlayerFiles } from '../repositories/playerFiles.ts';
import type { TeamFiles } from '../repositories/teamFiles.ts';
import type { TeamRepository, TeamRepositoryError } from '../repositories/teamRepository.ts';
import type {
  ExportedMatch,
  ExportedMatchRating,
  ExportedPerformance,
  ExportedTeam,
  ExportedTraining,
  ExportedTrainingRating,
} from '../schemas/exportFile.ts';
import type { AppointmentId, PlayerId, TeamId } from '../schemas/ids.ts';
import { saveNewTeam } from './teamWrites.ts';

/** Ein Datensatz verstößt gegen eine Regel des Teams. Genannt werden nur die IDs der alten App (8.3.3). */
export type RuleViolation = {
  type: 'RuleViolation';
  oldTeamId: string;
  oldAppointmentId?: string;
  oldPlayerId?: string;
  error: DomainError;
};

/** Danach ist nichts gespeichert. */
export type ImportRejected = RuleViolation | { type: 'DuplicateTeam'; oldTeamId: string };

/** Das Speichern ist mittendrin gescheitert; mit `teamId` besteht das Team schon, aber unvollständig. */
export type ImportIncomplete = {
  type: 'ImportIncomplete';
  oldTeamId: string;
  teamId?: TeamId;
  imported: ImportedTeam[];
  error: DomainError | TeamRepositoryError | FileStoreError;
};

export type ImportedTeam = { teamId: TeamId; players: number; matches: number; trainings: number; ratings: number };

export type ImportServiceDependencies = {
  repository: TeamRepository;
  overview: Pick<ReadModels, 'hasActiveTeamNamed' | 'lastTeamId'>;
  teamFiles: TeamFiles;
  playerFiles: PlayerFiles;
  appointmentFiles: AppointmentFiles;
};

/** Neue IDs zu den IDs der alten App; beim Prüfen und beim Speichern dieselben. */
type NewIds = { players: Map<string, PlayerId>; appointments: Map<string, AppointmentId> };

function newIds(team: ExportedTeam): NewIds {
  return {
    players: new Map(team.players.map(({ oldId }) => [oldId, randomUUID()])),
    appointments: new Map(team.appointments.map(({ oldId }) => [oldId, randomUUID()])),
  };
}

/** Die Exportdatei ist geprüft: Jede genannte ID hat einen Eintrag, alles andere ist ein Programmierfehler. */
function idOf<Id>(ids: ReadonlyMap<string, Id>, oldId: string): Id {
  const id = ids.get(oldId);
  if (id === undefined) throw new Error('Unbekannte ID der alten App');
  return id;
}

/** Führt die Schritte der Reihe nach aus, bis einer scheitert. */
function inOrder(steps: readonly (() => Result<void, DomainError>)[]): Result<void, DomainError> {
  for (const step of steps) {
    const result = step();
    if (result.isErr()) return result;
  }
  return ok(undefined);
}

function schedule(team: Team, id: AppointmentId, appointment: ExportedMatch | ExportedTraining): Result<void, DomainError> {
  const { date, notes } = appointment;
  return inOrder([
    () => {
      if (appointment.type === 'training') {
        const { duration, topic, focus } = appointment;
        return team.scheduleTraining({ trainingId: id, date, duration, topic, focus });
      }
      const { matchday, opponent, venue, competition } = appointment;
      return team.scheduleMatch({ matchId: id, date, matchday, opponent, venue, competition });
    },
    () => {
      if (appointment.type === 'training' || appointment.result === null) return ok(undefined);
      return team.recordResult(id, appointment.result.goalsFor, appointment.result.goalsAgainst);
    },
    () => (notes === null ? ok(undefined) : team.writeAppointmentNotes(id)),
  ]);
}

function ratePerformance(
  team: Team,
  id: AppointmentId,
  playerId: PlayerId,
  { grade, fairness, attributes }: ExportedPerformance,
): Result<void, DomainError> {
  return inOrder([
    () => (grade === null ? ok(undefined) : team.gradePerformance(id, playerId, grade)),
    () => (fairness === null ? ok(undefined) : team.gradeFairness(id, playerId, fairness)),
    ...attributes.map(
      ([attribute, stars]) =>
        () =>
          team.rateAttribute(id, playerId, attribute, stars),
    ),
  ]);
}

/** Leistungswerte nur, wenn die Leistung zählt; andere verwirft der Import (8.3.2). */
function rateMatch(team: Team, id: AppointmentId, playerId: PlayerId, rating: ExportedMatchRating): Result<void, DomainError> {
  const { participation, goals, assists, saves, cards } = rating;
  if (participation === null) return ok(undefined);
  const recorded = team.recordParticipation(id, playerId, participation);
  if (recorded.isErr() || !participationCounts(participation)) return recorded;
  return inOrder([
    () => ratePerformance(team, id, playerId, rating),
    // Ein Wert von 0 ändert nichts und erzeugt kein Event (Regel 12).
    () => team.recordGoals(id, playerId, goals),
    () => team.recordAssists(id, playerId, assists),
    () => team.recordSaves(id, playerId, saves),
    ...cards.map((card) => () => team.showCard(id, playerId, card)),
  ]);
}

function rateTraining(
  team: Team,
  id: AppointmentId,
  playerId: PlayerId,
  rating: ExportedTrainingRating,
): Result<void, DomainError> {
  if (rating.attendance === null) return ok(undefined);
  const recorded = team.recordAttendance(id, playerId, rating.attendance);
  if (recorded.isErr() || !attendanceCounts(rating.attendance)) return recorded;
  return ratePerformance(team, id, playerId, rating);
}

/** Erzeugt über die normalen Geschäftsmethoden alles nach `TeamCreated`; ohne I/O. */
function fillTeam(team: Team, source: ExportedTeam, ids: NewIds): Result<void, RuleViolation> {
  const violation = (error: DomainError, where: Pick<RuleViolation, 'oldAppointmentId' | 'oldPlayerId'> = {}) =>
    err({ type: 'RuleViolation' as const, oldTeamId: source.oldId, ...where, error });

  const described = inOrder([
    () => (source.crest === null ? ok(undefined) : team.uploadCrest()),
    () => (source.coaches === null ? ok(undefined) : team.changeCoaches()),
  ]);
  if (described.isErr()) return violation(described.error);

  for (const { oldId, shirtNumber, position } of source.players) {
    const added = team.addPlayer({ playerId: idOf(ids.players, oldId), shirtNumber, position });
    if (added.isErr()) return violation(added.error, { oldPlayerId: oldId });
  }

  for (const appointment of source.appointments) {
    const { oldId: oldAppointmentId } = appointment;
    const id = idOf(ids.appointments, oldAppointmentId);
    const scheduled = schedule(team, id, appointment);
    if (scheduled.isErr()) return violation(scheduled.error, { oldAppointmentId });

    const ratings =
      appointment.type === 'training'
        ? appointment.ratings.map((rating) => ({
            rating,
            rate: (playerId: PlayerId) => rateTraining(team, id, playerId, rating),
          }))
        : appointment.ratings.map((rating) => ({
            rating,
            rate: (playerId: PlayerId) => rateMatch(team, id, playerId, rating),
          }));
    for (const { rating, rate } of ratings) {
      const { oldPlayerId, comment } = rating;
      const playerId = idOf(ids.players, oldPlayerId);
      const rated = inOrder([
        () => rate(playerId),
        () => (comment === null ? ok(undefined) : team.writeRatingComment(id, playerId)),
      ]);
      if (rated.isErr()) return violation(rated.error, { oldAppointmentId, oldPlayerId });
    }
  }

  // Erst jetzt: Inaktive Spieler können nicht bewertet werden (Regel 4).
  for (const { oldId, active } of source.players) {
    if (active) continue;
    const deactivated = team.deactivatePlayer(idOf(ids.players, oldId));
    if (deactivated.isErr()) return violation(deactivated.error, { oldPlayerId: oldId });
  }
  return ok(undefined);
}

function summary(teamId: TeamId, { players, appointments }: ExportedTeam): ImportedTeam {
  const matches = appointments.filter((appointment) => appointment.type === 'match').length;
  return {
    teamId,
    players: players.length,
    matches,
    trainings: appointments.length - matches,
    ratings: appointments.reduce((sum, appointment) => sum + appointment.ratings.length, 0),
  };
}

/**
 * Übernimmt die Teams einer Exportdatei der bisherigen App (8.3). Zuerst durchlaufen alle Teams die
 * Geschäftsmethoden, ohne dass etwas gespeichert wird: Ein Regelverstoß lässt so kein halbes Team
 * zurück. Danach wird Team für Team gespeichert, Dateien vor den Events, die auf sie verweisen (5.4.3).
 */
export class ImportService {
  readonly #deps: ImportServiceDependencies;

  constructor(deps: ImportServiceDependencies) {
    this.#deps = deps;
  }

  async importTeams(teams: readonly ExportedTeam[]): Promise<Result<ImportedTeam[], ImportRejected | ImportIncomplete>> {
    const checked = this.#check(teams);
    if (checked.isErr()) return err(checked.error);

    const imported: ImportedTeam[] = [];
    let lastTeamId = this.#deps.overview.lastTeamId();
    for (const { source, ids } of checked.value) {
      const incomplete = (error: ImportIncomplete['error'], teamId?: TeamId) =>
        err({
          type: 'ImportIncomplete' as const,
          oldTeamId: source.oldId,
          ...(teamId === undefined ? {} : { teamId }),
          imported,
          error,
        });

      const { name, season, tier } = source;
      const created = await saveNewTeam(this.#deps.repository, lastTeamId, { name, season, tier });
      if (created.isErr()) return incomplete(created.error);
      const { teamId } = created.value;

      const saved = await this.#save(teamId, source, ids);
      if (saved.isErr()) return incomplete(saved.error, teamId);
      imported.push(summary(teamId, source));
      lastTeamId = teamId;
    }
    return ok(imported);
  }

  #check(teams: readonly ExportedTeam[]): Result<{ source: ExportedTeam; ids: NewIds }[], ImportRejected> {
    const names = new Set<string>();
    const checked: { source: ExportedTeam; ids: NewIds }[] = [];
    for (const source of teams) {
      const { oldId: oldTeamId, name, season, tier } = source;
      const key = JSON.stringify([name, season]);
      if (names.has(key) || this.#deps.overview.hasActiveTeamNamed(name, season)) {
        return err({ type: 'DuplicateTeam', oldTeamId });
      }
      names.add(key);

      // Die Nummer steht erst beim Speichern fest; für die Regeln spielt sie keine Rolle.
      const team = Team.create({ teamId: 1, name, season, tier });
      if (team.isErr()) return err({ type: 'RuleViolation', oldTeamId, error: team.error });
      const ids = newIds(source);
      const filled = fillTeam(team.value, source, ids);
      if (filled.isErr()) return err(filled.error);
      checked.push({ source, ids });
    }
    return ok(checked);
  }

  async #save(teamId: TeamId, source: ExportedTeam, ids: NewIds): Promise<Result<void, ImportIncomplete['error']>> {
    const written = await this.#writeFiles(teamId, source, ids);
    if (written.isErr()) return err(written.error);

    const loaded = await this.#deps.repository.load(teamId);
    if (loaded.isErr()) return err(loaded.error);
    const { team, revision } = loaded.value;
    const filled = fillTeam(team, source, ids);
    if (filled.isErr()) return err(filled.error.error);
    return this.#deps.repository.save(teamId, team, revision).map(() => undefined);
  }

  async #writeFiles(teamId: TeamId, source: ExportedTeam, ids: NewIds): Promise<Result<void, FileStoreError>> {
    const { teamFiles, playerFiles, appointmentFiles } = this.#deps;
    if (source.crest !== null) {
      const crest = await teamFiles.writeCrest(teamId, source.crest);
      if (crest.isErr()) return err(crest.error);
    }
    if (source.coaches !== null) {
      const coaches = await teamFiles.writeCoaches(teamId, source.coaches);
      if (coaches.isErr()) return err(coaches.error);
    }
    for (const player of source.players) {
      const playerId = idOf(ids.players, player.oldId);
      const profile = await playerFiles.writeProfile(playerId, player.profile);
      if (profile.isErr()) return err(profile.error);
      if (player.photo === null) continue;
      const photo = await playerFiles.writePhoto(playerId, player.photo);
      if (photo.isErr()) return err(photo.error);
    }
    for (const appointment of source.appointments) {
      const id = idOf(ids.appointments, appointment.oldId);
      if (appointment.notes !== null) {
        const notes = await appointmentFiles.writeNotes(teamId, id, appointment.notes);
        if (notes.isErr()) return err(notes.error);
      }
      for (const { oldPlayerId, comment } of appointment.ratings) {
        if (comment === null) continue;
        const written = await appointmentFiles.writeComment(teamId, id, idOf(ids.players, oldPlayerId), comment);
        if (written.isErr()) return err(written.error);
      }
    }
    return ok(undefined);
  }
}
