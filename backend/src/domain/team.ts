import { err, ok, Result } from 'neverthrow';
import {
  type Attendance,
  type Attribute,
  type Card,
  type Competition,
  type Focus,
  type Participation,
  type Position,
  seasonSchema,
  type Venue,
} from '../schemas/fieldValues.ts';
import type { AppointmentId, PlayerId, TeamId } from '../schemas/ids.ts';
import { Match, type MatchResult, type ScheduleMatch, type ScheduleTraining, Training } from './appointment.ts';
import type { DomainError } from './errors.ts';
import type { TeamEvent } from './events.ts';
import type { Rating } from './rating.ts';
import { type FieldEdit, type FieldValue, unlessEditConflict } from './values.ts';

type SquadPlayer = {
  shirtNumber: number | null;
  position: Position | null;
  active: boolean;
};

type TeamState = {
  name: string;
  season: string;
  tier: string | null;
  hasCrest: boolean;
  hasCoaches: boolean;
  deleted: boolean;
  squad: Map<PlayerId, SquadPlayer>;
  /** Nur bestehende Termine; gelöschte werden nicht weiter geführt (Regel 10). */
  appointments: Map<AppointmentId, Match | Training>;
};

export type CreateTeam = { teamId: TeamId; name: string; season: string; tier: string | null };
export type AddPlayer = { playerId: PlayerId; shirtNumber?: number | null; position?: Position | null };

/** Regel 2: Der Name ist nach Entfernen von Leerzeichen am Rand nicht leer. */
function validName(name: string): Result<string, DomainError> {
  const trimmed = name.trim();
  return trimmed.length > 0 ? ok(trimmed) : err({ type: 'InvalidName' });
}

/** Regel 2: Saison im Format JJJJ_JJ mit dem Folgejahr. */
function validSeason(season: string): Result<string, DomainError> {
  return seasonSchema.safeParse(season).success ? ok(season) : err({ type: 'InvalidSeason' });
}

/**
 * Das Team-Aggregate (Spezifikation 5.1): Teamdaten, Kader, Termine und Bewertungen. Der Zustand entsteht nur aus
 * Events; Geschäftsmethoden prüfen die Regeln aus 5.2 und erzeugen bei Erfolg Events über
 * `#raise`. Im Fehlerfall entsteht kein Event und der Zustand bleibt unverändert.
 *
 * Methoden, die ein bestehendes Feld ändern, nehmen als letzten Parameter `previous`: den Wert,
 * den der Trainer zuletzt gesehen hat. Weicht der aktuelle Wert davon ab, lehnen sie mit
 * `EditConflict` ab (siehe `unlessEditConflict`). `null` heißt „war leer“; ohne Angabe wird nicht
 * verglichen, etwa beim Anlegen, bei „Alle …“ und beim Import.
 */
export class Team {
  #state: TeamState = {
    name: '',
    season: '',
    tier: null,
    hasCrest: false,
    hasCoaches: false,
    deleted: false,
    squad: new Map(),
    appointments: new Map(),
  };

  #pendingEvents: TeamEvent[] = [];

  private constructor() {}

  static create(input: CreateTeam): Result<Team, DomainError> {
    const name = validName(input.name);
    if (name.isErr()) return err(name.error);
    const season = validSeason(input.season);
    if (season.isErr()) return err(season.error);

    const team = new Team();
    team.#raise({
      type: 'TeamCreated',
      data: { teamId: input.teamId, name: name.value, season: season.value, tier: input.tier },
    });
    return ok(team);
  }

  /** Baut ein Team aus den Events seines Streams auf. Der Stream beginnt immer mit `TeamCreated`. */
  static fromEvents(events: readonly TeamEvent[]): Team {
    if (events[0]?.type !== 'TeamCreated') {
      throw new Error('Der Stream eines Teams muss mit TeamCreated beginnen.');
    }
    const team = new Team();
    for (const event of events) {
      team.#apply(event);
    }
    return team;
  }

  /** Events, die seit dem Laden bzw. Anlegen entstanden sind und noch gespeichert werden müssen. */
  get pendingEvents(): readonly TeamEvent[] {
    return this.#pendingEvents;
  }

  // 5.3.1 Team

  rename(name: string, previous?: string): Result<void, DomainError> {
    // Verglichen wird der Name, wie er gespeichert würde: ohne Leerzeichen am Rand.
    const edit = { field: 'name', current: this.#state.name, value: name.trim(), previous };
    const notDeleted = this.#ensureNotDeleted();
    if (notDeleted.isErr()) return notDeleted;

    return unlessEditConflict(edit, () => {
      const trimmed = validName(name);
      if (trimmed.isErr()) return err(trimmed.error);
      if (trimmed.value !== this.#state.name) this.#raise({ type: 'TeamRenamed', data: { name: trimmed.value } });
      return ok(undefined);
    });
  }

  changeSeason(season: string, previous?: string): Result<void, DomainError> {
    const edit = { field: 'season', current: this.#state.season, value: season, previous };
    const notDeleted = this.#ensureNotDeleted();
    if (notDeleted.isErr()) return notDeleted;

    return unlessEditConflict(edit, () => {
      const valid = validSeason(season);
      if (valid.isErr()) return err(valid.error);
      if (valid.value !== this.#state.season) this.#raise({ type: 'SeasonChanged', data: { season: valid.value } });
      return ok(undefined);
    });
  }

  /** `null` entfernt die Spielklasse. */
  changeTier(tier: string | null, previous?: string | null): Result<void, DomainError> {
    const edit = { field: 'tier', current: this.#state.tier, value: tier, previous };
    const notDeleted = this.#ensureNotDeleted();
    if (notDeleted.isErr()) return notDeleted;

    return unlessEditConflict(edit, () => {
      if (tier !== this.#state.tier) this.#raise({ type: 'TierChanged', data: { tier } });
      return ok(undefined);
    });
  }

  /** Das Bild liegt als Datei vor; jedes Hochladen ist eine Änderung. */
  uploadCrest(): Result<void, DomainError> {
    return this.#ensureNotDeleted().map(() => {
      this.#raise({ type: 'CrestUploaded', data: {} });
    });
  }

  removeCrest(): Result<void, DomainError> {
    return this.#ensureNotDeleted().map(() => {
      if (this.#state.hasCrest) this.#raise({ type: 'CrestRemoved', data: {} });
    });
  }

  /** Der Text liegt als Datei vor; jede Änderung erzeugt ein Event. */
  changeCoaches(): Result<void, DomainError> {
    return this.#ensureNotDeleted().map(() => {
      this.#raise({ type: 'CoachesChanged', data: {} });
    });
  }

  removeCoaches(): Result<void, DomainError> {
    return this.#ensureNotDeleted().map(() => {
      if (this.#state.hasCoaches) this.#raise({ type: 'CoachesRemoved', data: {} });
    });
  }

  /** Erneutes Löschen eines gelöschten Teams ist keine Änderung (Regel 1). */
  delete(): Result<void, DomainError> {
    if (!this.#state.deleted) this.#raise({ type: 'TeamDeleted', data: {} });
    return ok(undefined);
  }

  // 5.3.2 Kader

  addPlayer(input: AddPlayer): Result<void, DomainError> {
    const notDeleted = this.#ensureNotDeleted();
    if (notDeleted.isErr()) return notDeleted;
    if (this.#state.squad.has(input.playerId)) return err({ type: 'PlayerAlreadyInSquad', playerId: input.playerId });

    this.#raise({
      type: 'PlayerAddedToSquad',
      data: {
        playerId: input.playerId,
        shirtNumber: input.shirtNumber ?? null,
        position: input.position ?? null,
      },
    });
    return ok(undefined);
  }

  assignShirtNumber(playerId: PlayerId, number: number, previous?: number | null): Result<void, DomainError> {
    return this.#squadPlayer(playerId).andThen((player) =>
      unlessEditConflict({ field: 'shirtNumber', current: player.shirtNumber, value: number, previous }, () => {
        if (player.shirtNumber !== number) this.#raise({ type: 'ShirtNumberAssigned', data: { playerId, number } });
        return ok(undefined);
      }),
    );
  }

  removeShirtNumber(playerId: PlayerId, previous?: number | null): Result<void, DomainError> {
    return this.#squadPlayer(playerId).andThen((player) =>
      unlessEditConflict({ field: 'shirtNumber', current: player.shirtNumber, value: null, previous }, () => {
        if (player.shirtNumber !== null) this.#raise({ type: 'ShirtNumberRemoved', data: { playerId } });
        return ok(undefined);
      }),
    );
  }

  changePosition(playerId: PlayerId, position: Position, previous?: Position | null): Result<void, DomainError> {
    return this.#squadPlayer(playerId).andThen((player) =>
      unlessEditConflict({ field: 'position', current: player.position, value: position, previous }, () => {
        if (player.position !== position) this.#raise({ type: 'PositionChanged', data: { playerId, position } });
        return ok(undefined);
      }),
    );
  }

  removePosition(playerId: PlayerId, previous?: Position | null): Result<void, DomainError> {
    return this.#squadPlayer(playerId).andThen((player) =>
      unlessEditConflict({ field: 'position', current: player.position, value: null, previous }, () => {
        if (player.position !== null) this.#raise({ type: 'PositionRemoved', data: { playerId } });
        return ok(undefined);
      }),
    );
  }

  deactivatePlayer(playerId: PlayerId, previous?: boolean): Result<void, DomainError> {
    return this.#squadPlayer(playerId).andThen((player) =>
      unlessEditConflict({ field: 'active', current: player.active, value: false, previous }, () => {
        if (player.active) this.#raise({ type: 'PlayerDeactivated', data: { playerId } });
        return ok(undefined);
      }),
    );
  }

  reactivatePlayer(playerId: PlayerId, previous?: boolean): Result<void, DomainError> {
    return this.#squadPlayer(playerId).andThen((player) =>
      unlessEditConflict({ field: 'active', current: player.active, value: true, previous }, () => {
        if (!player.active) this.#raise({ type: 'PlayerReactivated', data: { playerId } });
        return ok(undefined);
      }),
    );
  }

  removePlayer(playerId: PlayerId): Result<void, DomainError> {
    return this.#squadPlayer(playerId).map(() => {
      this.#raise({ type: 'PlayerRemovedFromSquad', data: { playerId } });
    });
  }

  /** Vermerkt eine Änderung am Spielerprofil, damit andere Trainer sie über die Revision erkennen. */
  noteProfileChanged(playerId: PlayerId): Result<void, DomainError> {
    return this.#squadPlayer(playerId).map(() => {
      this.#raise({ type: 'PlayerProfileChanged', data: { playerId } });
    });
  }

  // 5.3.3 Termine (gemeinsam)

  rescheduleAppointment(appointmentId: AppointmentId, date: string, previous?: string): Result<void, DomainError> {
    return this.#appointment(appointmentId).andThen((appointment) => appointment.reschedule(date, previous));
  }

  writeAppointmentNotes(appointmentId: AppointmentId): Result<void, DomainError> {
    return this.#appointment(appointmentId).andThen((appointment) => appointment.writeNotes());
  }

  removeAppointmentNotes(appointmentId: AppointmentId): Result<void, DomainError> {
    return this.#appointment(appointmentId).andThen((appointment) => appointment.removeNotes());
  }

  deleteAppointment(appointmentId: AppointmentId): Result<void, DomainError> {
    return this.#appointment(appointmentId).map(() => {
      this.#raise({ type: 'AppointmentDeleted', data: { appointmentId } });
    });
  }

  // 5.3.4 Spieltage

  /** Ob die ID zu einem bestehenden Spieltag gehört; für die gemeinsamen Methoden aus 5.3.3 und 5.3.6. */
  ensureMatch(matchId: AppointmentId): Result<void, DomainError> {
    return this.#match(matchId).map(() => undefined);
  }

  scheduleMatch(input: ScheduleMatch): Result<void, DomainError> {
    const idFree = this.#ensureIdFree(input.matchId);
    if (idFree.isErr()) return err(idFree.error);
    const scheduled = Match.schedule(input);
    if (scheduled.isErr()) return err(scheduled.error);
    this.#raise({ type: 'MatchScheduled', data: scheduled.value });
    return ok(undefined);
  }

  changeMatchday(matchId: AppointmentId, matchday: number, previous?: number | null): Result<void, DomainError> {
    return this.#match(matchId).andThen((match) => match.changeMatchday(matchday, previous));
  }

  removeMatchday(matchId: AppointmentId, previous?: number | null): Result<void, DomainError> {
    return this.#match(matchId).andThen((match) => match.removeMatchday(previous));
  }

  changeOpponent(matchId: AppointmentId, opponent: string, previous?: string | null): Result<void, DomainError> {
    return this.#match(matchId).andThen((match) => match.changeOpponent(opponent, previous));
  }

  removeOpponent(matchId: AppointmentId, previous?: string | null): Result<void, DomainError> {
    return this.#match(matchId).andThen((match) => match.removeOpponent(previous));
  }

  changeVenue(matchId: AppointmentId, venue: Venue, previous?: Venue | null): Result<void, DomainError> {
    return this.#match(matchId).andThen((match) => match.changeVenue(venue, previous));
  }

  removeVenue(matchId: AppointmentId, previous?: Venue | null): Result<void, DomainError> {
    return this.#match(matchId).andThen((match) => match.removeVenue(previous));
  }

  changeCompetition(matchId: AppointmentId, competition: Competition, previous?: Competition | null): Result<void, DomainError> {
    return this.#match(matchId).andThen((match) => match.changeCompetition(competition, previous));
  }

  removeCompetition(matchId: AppointmentId, previous?: Competition | null): Result<void, DomainError> {
    return this.#match(matchId).andThen((match) => match.removeCompetition(previous));
  }

  recordResult(matchId: AppointmentId, goalsFor: number, goalsAgainst: number, previous?: MatchResult | null): Result<void, DomainError> {
    return this.#match(matchId).andThen((match) => match.recordResult(goalsFor, goalsAgainst, previous));
  }

  clearResult(matchId: AppointmentId, previous?: MatchResult | null): Result<void, DomainError> {
    return this.#match(matchId).andThen((match) => match.clearResult(previous));
  }

  // 5.3.5 Trainings

  /** Ob die ID zu einem bestehenden Training gehört; für die gemeinsamen Methoden aus 5.3.3 und 5.3.6. */
  ensureTraining(trainingId: AppointmentId): Result<void, DomainError> {
    return this.#training(trainingId).map(() => undefined);
  }

  scheduleTraining(input: ScheduleTraining): Result<void, DomainError> {
    const idFree = this.#ensureIdFree(input.trainingId);
    if (idFree.isErr()) return err(idFree.error);
    const scheduled = Training.schedule(input);
    if (scheduled.isErr()) return err(scheduled.error);
    this.#raise({ type: 'TrainingScheduled', data: scheduled.value });
    return ok(undefined);
  }

  changeTrainingDuration(trainingId: AppointmentId, minutes: number, previous?: number): Result<void, DomainError> {
    return this.#training(trainingId).andThen((training) => training.changeDuration(minutes, previous));
  }

  /** `null` oder ein leeres Thema entfernt das Thema. */
  changeTrainingTopic(
    trainingId: AppointmentId,
    topic: string | null,
    previous?: string | null,
  ): Result<void, DomainError> {
    return this.#training(trainingId).andThen((training) => training.changeTopic(topic, previous));
  }

  changeTrainingFocus(trainingId: AppointmentId, focus: Focus, previous?: Focus): Result<void, DomainError> {
    return this.#training(trainingId).andThen((training) => training.changeFocus(focus, previous));
  }

  // 5.3.6 Bewertungen (gemeinsam)
  //
  // Geprüft wird in dieser Reihenfolge: Team gelöscht, Termin unbekannt, Spieler nicht im Kader,
  // Bearbeitungskonflikt, Spieler inaktiv (Regel 4), danach in der Bewertung: kein Einsatz
  // (Regel 6), ungültiger Wert. Weil Regel 4 zwischen Konflikt und Bewertung liegt, prüft das Team
  // den Konflikt hier selbst (`#editRating`) statt in der Bewertung.

  gradePerformance(
    appointmentId: AppointmentId,
    playerId: PlayerId,
    grade: number,
    previous?: number | null,
  ): Result<void, DomainError> {
    return this.#editRating(
      this.#appointment(appointmentId).map((found) => found.rating(playerId)),
      playerId,
      (rating) => ({ field: 'grade', current: rating.performance.grade, value: grade, previous }),
      (rating) => rating.gradePerformance(grade),
    );
  }

  withdrawPerformanceGrade(
    appointmentId: AppointmentId,
    playerId: PlayerId,
    previous?: number | null,
  ): Result<void, DomainError> {
    return this.#editRating(
      this.#appointment(appointmentId).map((found) => found.rating(playerId)),
      playerId,
      (rating) => ({ field: 'grade', current: rating.performance.grade, value: null, previous }),
      (rating) => rating.withdrawPerformanceGrade(),
    );
  }

  gradeFairness(
    appointmentId: AppointmentId,
    playerId: PlayerId,
    grade: number,
    previous?: number | null,
  ): Result<void, DomainError> {
    return this.#editRating(
      this.#appointment(appointmentId).map((found) => found.rating(playerId)),
      playerId,
      (rating) => ({ field: 'fairness', current: rating.performance.fairness, value: grade, previous }),
      (rating) => rating.gradeFairness(grade),
    );
  }

  withdrawFairnessGrade(
    appointmentId: AppointmentId,
    playerId: PlayerId,
    previous?: number | null,
  ): Result<void, DomainError> {
    return this.#editRating(
      this.#appointment(appointmentId).map((found) => found.rating(playerId)),
      playerId,
      (rating) => ({ field: 'fairness', current: rating.performance.fairness, value: null, previous }),
      (rating) => rating.withdrawFairnessGrade(),
    );
  }

  /** Eine unbewertete Eigenschaft hat den Wert `null`. */
  rateAttribute(
    appointmentId: AppointmentId,
    playerId: PlayerId,
    attribute: Attribute,
    stars: number,
    previous?: number | null,
  ): Result<void, DomainError> {
    return this.#editRating(
      this.#appointment(appointmentId).map((found) => found.rating(playerId)),
      playerId,
      (rating) => ({
        field: `attributes.${attribute}`,
        current: rating.performance.attributes[attribute] ?? null,
        value: stars,
        previous,
      }),
      (rating) => rating.rateAttribute(attribute, stars),
    );
  }

  withdrawAttribute(
    appointmentId: AppointmentId,
    playerId: PlayerId,
    attribute: Attribute,
    previous?: number | null,
  ): Result<void, DomainError> {
    return this.#editRating(
      this.#appointment(appointmentId).map((found) => found.rating(playerId)),
      playerId,
      (rating) => ({
        field: `attributes.${attribute}`,
        current: rating.performance.attributes[attribute] ?? null,
        value: null,
        previous,
      }),
      (rating) => rating.withdrawAttribute(attribute),
    );
  }

  /**
   * Auch für inaktive Spieler: Der Kommentar ist kein Leistungswert. Er liegt als Datei vor; den
   * Bearbeitungskonflikt prüft deshalb der Service mit dem Text der Datei.
   */
  writeRatingComment(appointmentId: AppointmentId, playerId: PlayerId): Result<void, DomainError> {
    const appointment = this.#appointment(appointmentId);
    if (appointment.isErr()) return err(appointment.error);
    const inSquad = this.#squadPlayer(playerId);
    if (inSquad.isErr()) return err(inSquad.error);
    return appointment.value.rating(playerId).writeComment();
  }

  removeRatingComment(appointmentId: AppointmentId, playerId: PlayerId): Result<void, DomainError> {
    const appointment = this.#appointment(appointmentId);
    if (appointment.isErr()) return err(appointment.error);
    const inSquad = this.#squadPlayer(playerId);
    if (inSquad.isErr()) return err(inSquad.error);
    return appointment.value.rating(playerId).removeComment();
  }

  /** Auch für inaktive Spieler (5.3.6 nennt Regel 4 hier nicht). */
  resetRating(appointmentId: AppointmentId, playerId: PlayerId): Result<void, DomainError> {
    const appointment = this.#appointment(appointmentId);
    if (appointment.isErr()) return err(appointment.error);
    const inSquad = this.#squadPlayer(playerId);
    if (inSquad.isErr()) return err(inSquad.error);
    return appointment.value.rating(playerId).reset();
  }

  // 5.3.7 Spielbewertung

  recordParticipation(
    matchId: AppointmentId,
    playerId: PlayerId,
    participation: Participation,
    previous?: Participation | null,
  ): Result<void, DomainError> {
    return this.#editRating(
      this.#match(matchId).map((found) => found.rating(playerId)),
      playerId,
      (rating) => ({ field: 'participation', current: rating.participation, value: participation, previous }),
      (rating) => rating.recordParticipation(participation),
    );
  }

  recordGoals(matchId: AppointmentId, playerId: PlayerId, count: number, previous?: number): Result<void, DomainError> {
    return this.#editRating(
      this.#match(matchId).map((found) => found.rating(playerId)),
      playerId,
      (rating) => ({ field: 'goals', current: rating.statistics.goals, value: count, previous }),
      (rating) => rating.recordCount('goals', count),
    );
  }

  recordAssists(matchId: AppointmentId, playerId: PlayerId, count: number, previous?: number): Result<void, DomainError> {
    return this.#editRating(
      this.#match(matchId).map((found) => found.rating(playerId)),
      playerId,
      (rating) => ({ field: 'assists', current: rating.statistics.assists, value: count, previous }),
      (rating) => rating.recordCount('assists', count),
    );
  }

  recordSaves(matchId: AppointmentId, playerId: PlayerId, count: number, previous?: number): Result<void, DomainError> {
    return this.#editRating(
      this.#match(matchId).map((found) => found.rating(playerId)),
      playerId,
      (rating) => ({ field: 'saves', current: rating.statistics.saves, value: count, previous }),
      (rating) => rating.recordCount('saves', count),
    );
  }

  /** Das Feld `cards.<karte>` sagt, ob die Karte gezeigt ist. */
  showCard(matchId: AppointmentId, playerId: PlayerId, card: Card, previous?: boolean): Result<void, DomainError> {
    return this.#editRating(
      this.#match(matchId).map((found) => found.rating(playerId)),
      playerId,
      (rating) => ({ field: `cards.${card}`, current: rating.statistics.cards.includes(card), value: true, previous }),
      (rating) => rating.showCard(card),
    );
  }

  withdrawCard(matchId: AppointmentId, playerId: PlayerId, card: Card, previous?: boolean): Result<void, DomainError> {
    return this.#editRating(
      this.#match(matchId).map((found) => found.rating(playerId)),
      playerId,
      (rating) => ({ field: `cards.${card}`, current: rating.statistics.cards.includes(card), value: false, previous }),
      (rating) => rating.withdrawCard(card),
    );
  }

  markAllStarting(matchId: AppointmentId): Result<void, DomainError> {
    return this.#match(matchId).map((match) => {
      match.markAllStarting(this.#activePlayerIds());
    });
  }

  // 5.3.8 Trainingsbewertung

  recordAttendance(
    trainingId: AppointmentId,
    playerId: PlayerId,
    attendance: Attendance,
    previous?: Attendance | null,
  ): Result<void, DomainError> {
    return this.#editRating(
      this.#training(trainingId).map((found) => found.rating(playerId)),
      playerId,
      (rating) => ({ field: 'attendance', current: rating.attendance, value: attendance, previous }),
      (rating) => rating.recordAttendance(attendance),
    );
  }

  markAllPresent(trainingId: AppointmentId): Result<void, DomainError> {
    return this.#training(trainingId).map((training) => {
      training.markAllPresent(this.#activePlayerIds());
    });
  }

  /**
   * Ändert einen Wert der Bewertung eines Spielers; `rating` ist die Bewertung aus dem gefundenen
   * Termin. `Result.combine([a, b])` fasst die Prüfungen von Termin und Spieler zusammen: Sind beide `Ok`, entsteht `Ok([termin, spieler])`, sonst der
   * erste `Err` der Liste. Weil der Termin vorne steht, geht `AppointmentNotFound` vor
   * `PlayerNotInSquad`. Danach folgen Bearbeitungskonflikt, Regel 4 und die Regeln der Bewertung.
   */
  #editRating<R extends Rating, T extends FieldValue>(
    rating: Result<R, DomainError>,
    playerId: PlayerId,
    edit: (rating: R) => FieldEdit<T>,
    change: (rating: R) => Result<void, DomainError>,
  ): Result<void, DomainError> {
    const checked = Result.combine([rating, this.#squadPlayer(playerId)]);
    if (checked.isErr()) return err(checked.error);
    const [found, player] = checked.value;

    return unlessEditConflict(edit(found), () => {
      const active = this.#ensureActive(playerId, player);
      if (active.isErr()) return active;
      return change(found);
    });
  }

  // Prüfungen

  /** Regel 1: Auf ein gelöschtes Team wird keine Geschäftsmethode mehr angewendet. */
  #ensureNotDeleted(): Result<void, DomainError> {
    return this.#state.deleted ? err({ type: 'TeamDeleted' }) : ok(undefined);
  }

  /** Regel 3: Nur Kaderspieler können bearbeitet werden. */
  #squadPlayer(playerId: PlayerId): Result<SquadPlayer, DomainError> {
    const notDeleted = this.#ensureNotDeleted();
    if (notDeleted.isErr()) return err(notDeleted.error);
    const player = this.#state.squad.get(playerId);
    if (!player) return err({ type: 'PlayerNotInSquad', playerId });
    return ok(player);
  }

  /** Regel 4: Nur aktive Kaderspieler können bewertet werden. */
  #ensureActive(playerId: PlayerId, player: SquadPlayer): Result<void, DomainError> {
    return player.active ? ok(undefined) : err({ type: 'PlayerInactive', playerId });
  }

  /** Aktive Kaderspieler in der Reihenfolge des Kaders. */
  #activePlayerIds(): PlayerId[] {
    return [...this.#state.squad].filter(([, player]) => player.active).map(([playerId]) => playerId);
  }

  /** Regel 5: Eine Termin-ID ist unter den bestehenden Terminen eindeutig. */
  #ensureIdFree(appointmentId: AppointmentId): Result<void, DomainError> {
    const notDeleted = this.#ensureNotDeleted();
    if (notDeleted.isErr()) return notDeleted;
    if (this.#state.appointments.has(appointmentId)) return err({ type: 'IdAlreadyUsed', appointmentId });
    return ok(undefined);
  }

  /** Regel 5: Nur bestehende Termine können geändert werden. */
  #appointment(appointmentId: AppointmentId): Result<Match | Training, DomainError> {
    const notDeleted = this.#ensureNotDeleted();
    if (notDeleted.isErr()) return err(notDeleted.error);
    const appointment = this.#state.appointments.get(appointmentId);
    if (!appointment) return err({ type: 'AppointmentNotFound', appointmentId });
    return ok(appointment);
  }

  /** Spieltag-Methoden lehnen die ID eines Trainings wie eine unbekannte ID ab (5.3.4). */
  #match(matchId: AppointmentId): Result<Match, DomainError> {
    const appointment = this.#appointment(matchId);
    if (appointment.isErr()) return err(appointment.error);
    if (!(appointment.value instanceof Match)) return err({ type: 'AppointmentNotFound', appointmentId: matchId });
    return ok(appointment.value);
  }

  /** Trainings-Methoden lehnen die ID eines Spieltags wie eine unbekannte ID ab (5.3.5). */
  #training(trainingId: AppointmentId): Result<Training, DomainError> {
    const appointment = this.#appointment(trainingId);
    if (appointment.isErr()) return err(appointment.error);
    if (!(appointment.value instanceof Training)) return err({ type: 'AppointmentNotFound', appointmentId: trainingId });
    return ok(appointment.value);
  }

  // Events

  #raise(event: TeamEvent): void {
    this.#apply(event);
    this.#pendingEvents.push(event);
  }

  /** Übernimmt ein Event in den Zustand. Prüft nichts: Ein Event ist eine Tatsache. */
  #apply(event: TeamEvent): void {
    const state = this.#state;
    switch (event.type) {
      case 'TeamCreated':
        state.name = event.data.name;
        state.season = event.data.season;
        state.tier = event.data.tier;
        break;
      case 'TeamRenamed':
        state.name = event.data.name;
        break;
      case 'SeasonChanged':
        state.season = event.data.season;
        break;
      case 'TierChanged':
        state.tier = event.data.tier;
        break;
      case 'CrestUploaded':
        state.hasCrest = true;
        break;
      case 'CrestRemoved':
        state.hasCrest = false;
        break;
      case 'CoachesChanged':
        state.hasCoaches = true;
        break;
      case 'CoachesRemoved':
        state.hasCoaches = false;
        break;
      case 'TeamDeleted':
        state.deleted = true;
        break;
      case 'PlayerAddedToSquad':
        state.squad.set(event.data.playerId, {
          shirtNumber: event.data.shirtNumber,
          position: event.data.position,
          active: true,
        });
        break;
      case 'ShirtNumberAssigned':
        this.#updatePlayer(event.data.playerId, { shirtNumber: event.data.number });
        break;
      case 'ShirtNumberRemoved':
        this.#updatePlayer(event.data.playerId, { shirtNumber: null });
        break;
      case 'PositionChanged':
        this.#updatePlayer(event.data.playerId, { position: event.data.position });
        break;
      case 'PositionRemoved':
        this.#updatePlayer(event.data.playerId, { position: null });
        break;
      case 'PlayerDeactivated':
        this.#updatePlayer(event.data.playerId, { active: false });
        break;
      case 'PlayerReactivated':
        this.#updatePlayer(event.data.playerId, { active: true });
        break;
      case 'PlayerRemovedFromSquad':
        state.squad.delete(event.data.playerId);
        // Regel 10: Alle Bewertungen des Spielers in diesem Team verfallen.
        for (const appointment of state.appointments.values()) appointment.dropRating(event.data.playerId);
        break;
      case 'PlayerProfileChanged':
        // Nur ein Hinweis auf die geänderte Profildatei; der Zustand ändert sich nicht.
        break;
      // Termine erzeugen ihre Events über `#raise` des Teams; sie landen dort als Pending Events.
      case 'MatchScheduled':
        state.appointments.set(
          event.data.appointmentId,
          new Match(event.data, (change) => {
            this.#raise(change);
          }),
        );
        break;
      case 'TrainingScheduled':
        state.appointments.set(
          event.data.appointmentId,
          new Training(event.data, (change) => {
            this.#raise(change);
          }),
        );
        break;
      case 'AppointmentDeleted':
        state.appointments.delete(event.data.appointmentId);
        break;
      case 'AppointmentRescheduled':
      case 'AppointmentNotesWritten':
      case 'AppointmentNotesRemoved':
      case 'MatchdayChanged':
      case 'MatchdayRemoved':
      case 'OpponentChanged':
      case 'OpponentRemoved':
      case 'VenueChanged':
      case 'VenueRemoved':
      case 'CompetitionChanged':
      case 'CompetitionRemoved':
      case 'MatchResultRecorded':
      case 'MatchResultCleared':
      case 'TrainingDurationChanged':
      case 'TrainingTopicChanged':
      case 'TrainingFocusChanged':
      case 'PerformanceGraded':
      case 'PerformanceGradeWithdrawn':
      case 'FairnessGraded':
      case 'FairnessGradeWithdrawn':
      case 'AttributeRated':
      case 'AttributeRatingWithdrawn':
      case 'RatingCommentWritten':
      case 'RatingCommentRemoved':
      case 'RatingReset':
      case 'ParticipationRecorded':
      case 'GoalsRecorded':
      case 'AssistsRecorded':
      case 'SavesRecorded':
      case 'CardShown':
      case 'CardWithdrawn':
      case 'AttendanceRecorded':
        // Ein Event zu einem Termin, der nicht (mehr) besteht, ändert nichts.
        state.appointments.get(event.data.appointmentId)?.apply(event);
        break;
      default:
        event satisfies never;
    }
  }

  #updatePlayer(playerId: PlayerId, change: Partial<SquadPlayer>): void {
    const player = this.#state.squad.get(playerId);
    // Ein Event zu einem Spieler, der nicht (mehr) im Kader ist, ändert nichts.
    if (player) this.#state.squad.set(playerId, { ...player, ...change });
  }
}
