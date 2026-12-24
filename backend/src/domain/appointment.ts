import { err, ok, type Result } from 'neverthrow';
import type { Competition, Focus, Venue } from '../schemas/fieldValues.ts';
import type { AppointmentId, PlayerId } from '../schemas/ids.ts';
import type { DomainError } from './errors.ts';
import type { AppointmentEvent, MatchEvent, MatchScheduled, TrainingEvent, TrainingScheduled } from './events.ts';
import { MatchRating, type Rating, type RatingChange, TrainingRating } from './rating.ts';
import { unlessEditConflict, wholeNumber } from './values.ts';

type AppointmentChange = AppointmentEvent | MatchEvent | TrainingEvent | RatingChange;

/** Erzeugt ein Event im Team (`Team.#raise`): anwenden und als Pending Event vormerken. */
export type RaiseEvent = (event: AppointmentChange) => void;

export const MAX_TRAINING_MINUTES = 600;

export type ScheduleMatch = {
  matchId: AppointmentId;
  date: string;
  matchday?: number | null;
  opponent?: string | null;
  venue?: Venue | null;
  competition?: Competition | null;
};

export type ScheduleTraining = {
  trainingId: AppointmentId;
  date: string;
  duration: number;
  topic?: string | null;
  focus?: Focus;
};

/** Gegner: ohne Leerzeichen am Rand und nicht leer. */
function validOpponent(opponent: string): Result<string, DomainError> {
  const trimmed = opponent.trim();
  return trimmed.length > 0 ? ok(trimmed) : err({ type: 'InvalidValue', field: 'opponent' });
}

function validTrainingDuration(minutes: number): Result<number, DomainError> {
  return wholeNumber('duration', minutes, 1, MAX_TRAINING_MINUTES);
}

/** Thema: ohne Leerzeichen am Rand; ein leeres Thema heißt „kein Thema“. */
function normalizeTopic(topic: string | null): string | null {
  const trimmed = topic?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

/** Schwerpunkte: jeder höchstens einmal, in der angegebenen Reihenfolge. */
function normalizeFocus(focus: Focus): Focus {
  return [...new Set(focus)];
}

function sameFocus(a: Focus, b: Focus): boolean {
  return a.length === b.length && a.every((area) => b.includes(area));
}

/**
 * Ein Termin des Teams (Spezifikation 3, „Termin als Basisklasse“). Enthält, was Spieltage und
 * Trainings gemeinsam haben, darunter je Spieler höchstens eine Bewertung. Termine sind Teil des
 * Team-Aggregates: Ihre Geschäftsmethoden prüfen die Regeln des Termins und erzeugen Events über
 * `raise`, das auf `Team.#raise` zeigt. Das Team merkt die Events vor und gibt sie über `apply` an
 * den Termin zurück.
 *
 * `R` ist die Bewertungsart des Termins; jede Unterklasse erzeugt sie über `createRating`.
 *
 * Änderungsmethoden nehmen als letzten Parameter `previous`, den Wert, den der Trainer zuletzt
 * gesehen hat (siehe `unlessEditConflict`). `null` heißt „war leer“, ohne Angabe wird nicht verglichen.
 */
export abstract class Appointment<R extends Rating> {
  readonly id: AppointmentId;
  protected readonly raise: RaiseEvent;
  #date: string;
  #hasNotes = false;
  /** Nur Bewertungen, für die schon etwas erfasst ist. */
  #ratings = new Map<PlayerId, R>();

  protected constructor(id: AppointmentId, date: string, raise: RaiseEvent) {
    this.id = id;
    this.#date = date;
    this.raise = raise;
  }

  protected abstract createRating(playerId: PlayerId): R;

  /**
   * Die Bewertung eines Spielers. Ist noch nichts erfasst, ist es eine leere Bewertung, die erst
   * mit ihrem ersten Event über `apply` in den Termin übernommen wird.
   */
  rating(playerId: PlayerId): R {
    return this.#ratings.get(playerId) ?? this.createRating(playerId);
  }

  /** Folge eines entfernten Spielers (Regel 10): Seine Bewertung verfällt. Prüft nichts. */
  dropRating(playerId: PlayerId): void {
    this.#ratings.delete(playerId);
  }

  reschedule(date: string, previous?: string): Result<void, DomainError> {
    return unlessEditConflict({ field: 'date', current: this.#date, value: date, previous }, () => {
      if (date !== this.#date) this.raise({ type: 'AppointmentRescheduled', data: { appointmentId: this.id, date } });
      return ok(undefined);
    });
  }

  /** Die Notiz liegt als Datei vor; jedes Schreiben ist eine Änderung. */
  writeNotes(): Result<void, DomainError> {
    this.raise({ type: 'AppointmentNotesWritten', data: { appointmentId: this.id } });
    return ok(undefined);
  }

  removeNotes(): Result<void, DomainError> {
    if (this.#hasNotes) this.raise({ type: 'AppointmentNotesRemoved', data: { appointmentId: this.id } });
    return ok(undefined);
  }

  /** Übernimmt ein Event in den Zustand. Unterklassen behandeln ihre eigenen Events zuerst. */
  apply(event: AppointmentChange): void {
    switch (event.type) {
      case 'AppointmentRescheduled':
        this.#date = event.data.date;
        break;
      case 'AppointmentNotesWritten':
        this.#hasNotes = true;
        break;
      case 'AppointmentNotesRemoved':
        this.#hasNotes = false;
        break;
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
        this.#storedRating(event.data.playerId).apply(event);
        break;
      default:
        // Events der anderen Termin-Art betreffen diesen Termin nicht.
        break;
    }
  }

  #storedRating(playerId: PlayerId): R {
    let rating = this.#ratings.get(playerId);
    if (!rating) {
      rating = this.createRating(playerId);
      this.#ratings.set(playerId, rating);
    }
    return rating;
  }
}

export type MatchResult = { goalsFor: number; goalsAgainst: number };

export class Match extends Appointment<MatchRating> {
  #matchday: number | null;
  #opponent: string | null;
  #venue: Venue | null;
  #competition: Competition | null;
  #result: MatchResult | null = null;

  constructor(scheduled: MatchScheduled, raise: RaiseEvent) {
    super(scheduled.appointmentId, scheduled.date, raise);
    this.#matchday = scheduled.matchday;
    this.#opponent = scheduled.opponent;
    this.#venue = scheduled.venue;
    this.#competition = scheduled.competition;
  }

  /** Prüft die Angaben eines neuen Spieltags (Regel 8) und liefert die Daten für `MatchScheduled`. */
  static schedule(input: ScheduleMatch): Result<MatchScheduled, DomainError> {
    const matchday = input.matchday == null ? ok(null) : wholeNumber('matchday', input.matchday, 1);
    if (matchday.isErr()) return err(matchday.error);
    const opponent = input.opponent == null ? ok(null) : validOpponent(input.opponent);
    if (opponent.isErr()) return err(opponent.error);
    return ok({
      appointmentId: input.matchId,
      date: input.date,
      matchday: matchday.value,
      opponent: opponent.value,
      venue: input.venue ?? null,
      competition: input.competition ?? null,
    });
  }

  protected createRating(playerId: PlayerId): MatchRating {
    return new MatchRating(this.id, playerId, this.raise);
  }

  /** „Alle Startelf“ für die übergebenen aktiven Kaderspieler ohne erfassten Einsatz (5.3.7). */
  markAllStarting(activePlayerIds: Iterable<PlayerId>): void {
    for (const playerId of activePlayerIds) this.rating(playerId).markStarting();
  }

  changeMatchday(matchday: number, previous?: number | null): Result<void, DomainError> {
    return unlessEditConflict({ field: 'matchday', current: this.#matchday, value: matchday, previous }, () =>
      wholeNumber('matchday', matchday, 1).map((valid) => {
        if (valid !== this.#matchday) {
          this.raise({ type: 'MatchdayChanged', data: { appointmentId: this.id, matchday: valid } });
        }
      }),
    );
  }

  removeMatchday(previous?: number | null): Result<void, DomainError> {
    return unlessEditConflict({ field: 'matchday', current: this.#matchday, value: null, previous }, () => {
      if (this.#matchday !== null) this.raise({ type: 'MatchdayRemoved', data: { appointmentId: this.id } });
      return ok(undefined);
    });
  }

  changeOpponent(opponent: string, previous?: string | null): Result<void, DomainError> {
    // Verglichen wird der Gegner, wie er gespeichert würde: ohne Leerzeichen am Rand.
    return unlessEditConflict({ field: 'opponent', current: this.#opponent, value: opponent.trim(), previous }, () =>
      validOpponent(opponent).map((valid) => {
        if (valid !== this.#opponent) {
          this.raise({ type: 'OpponentChanged', data: { appointmentId: this.id, opponent: valid } });
        }
      }),
    );
  }

  removeOpponent(previous?: string | null): Result<void, DomainError> {
    return unlessEditConflict({ field: 'opponent', current: this.#opponent, value: null, previous }, () => {
      if (this.#opponent !== null) this.raise({ type: 'OpponentRemoved', data: { appointmentId: this.id } });
      return ok(undefined);
    });
  }

  changeVenue(venue: Venue, previous?: Venue | null): Result<void, DomainError> {
    return unlessEditConflict({ field: 'venue', current: this.#venue, value: venue, previous }, () => {
      if (venue !== this.#venue) this.raise({ type: 'VenueChanged', data: { appointmentId: this.id, venue } });
      return ok(undefined);
    });
  }

  removeVenue(previous?: Venue | null): Result<void, DomainError> {
    return unlessEditConflict({ field: 'venue', current: this.#venue, value: null, previous }, () => {
      if (this.#venue !== null) this.raise({ type: 'VenueRemoved', data: { appointmentId: this.id } });
      return ok(undefined);
    });
  }

  changeCompetition(competition: Competition, previous?: Competition | null): Result<void, DomainError> {
    return unlessEditConflict({ field: 'competition', current: this.#competition, value: competition, previous }, () => {
      if (competition !== this.#competition) {
        this.raise({ type: 'CompetitionChanged', data: { appointmentId: this.id, competition } });
      }
      return ok(undefined);
    });
  }

  removeCompetition(previous?: Competition | null): Result<void, DomainError> {
    return unlessEditConflict({ field: 'competition', current: this.#competition, value: null, previous }, () => {
      if (this.#competition !== null) this.raise({ type: 'CompetitionRemoved', data: { appointmentId: this.id } });
      return ok(undefined);
    });
  }

  recordResult(goalsFor: number, goalsAgainst: number, previous?: MatchResult | null): Result<void, DomainError> {
    const value = { goalsFor, goalsAgainst };
    return unlessEditConflict({ field: 'result', current: this.#result, value, previous }, () => {
      const validFor = wholeNumber('goalsFor', goalsFor, 0);
      if (validFor.isErr()) return err(validFor.error);
      const validAgainst = wholeNumber('goalsAgainst', goalsAgainst, 0);
      if (validAgainst.isErr()) return err(validAgainst.error);

      const unchanged = this.#result?.goalsFor === goalsFor && this.#result.goalsAgainst === goalsAgainst;
      if (!unchanged) {
        this.raise({ type: 'MatchResultRecorded', data: { appointmentId: this.id, goalsFor, goalsAgainst } });
      }
      return ok(undefined);
    });
  }

  clearResult(previous?: MatchResult | null): Result<void, DomainError> {
    return unlessEditConflict({ field: 'result', current: this.#result, value: null, previous }, () => {
      if (this.#result !== null) this.raise({ type: 'MatchResultCleared', data: { appointmentId: this.id } });
      return ok(undefined);
    });
  }

  override apply(event: AppointmentChange): void {
    switch (event.type) {
      case 'MatchdayChanged':
        this.#matchday = event.data.matchday;
        break;
      case 'MatchdayRemoved':
        this.#matchday = null;
        break;
      case 'OpponentChanged':
        this.#opponent = event.data.opponent;
        break;
      case 'OpponentRemoved':
        this.#opponent = null;
        break;
      case 'VenueChanged':
        this.#venue = event.data.venue;
        break;
      case 'VenueRemoved':
        this.#venue = null;
        break;
      case 'CompetitionChanged':
        this.#competition = event.data.competition;
        break;
      case 'CompetitionRemoved':
        this.#competition = null;
        break;
      case 'MatchResultRecorded':
        this.#result = { goalsFor: event.data.goalsFor, goalsAgainst: event.data.goalsAgainst };
        break;
      case 'MatchResultCleared':
        this.#result = null;
        break;
      default:
        super.apply(event);
    }
  }
}

export class Training extends Appointment<TrainingRating> {
  #duration: number;
  #topic: string | null;
  #focus: Focus;

  constructor(scheduled: TrainingScheduled, raise: RaiseEvent) {
    super(scheduled.appointmentId, scheduled.date, raise);
    this.#duration = scheduled.duration;
    this.#topic = scheduled.topic;
    this.#focus = scheduled.focus;
  }

  /** Prüft die Angaben eines neuen Trainings (Regel 8) und liefert die Daten für `TrainingScheduled`. */
  static schedule(input: ScheduleTraining): Result<TrainingScheduled, DomainError> {
    return validTrainingDuration(input.duration).map((duration) => ({
      appointmentId: input.trainingId,
      date: input.date,
      duration,
      topic: normalizeTopic(input.topic ?? null),
      focus: normalizeFocus(input.focus ?? []),
    }));
  }

  protected createRating(playerId: PlayerId): TrainingRating {
    return new TrainingRating(this.id, playerId, this.raise);
  }

  /** „Alle anwesend“ für die übergebenen aktiven Kaderspieler ohne erfasste Anwesenheit (5.3.8). */
  markAllPresent(activePlayerIds: Iterable<PlayerId>): void {
    for (const playerId of activePlayerIds) this.rating(playerId).markPresent();
  }

  changeDuration(minutes: number, previous?: number): Result<void, DomainError> {
    return unlessEditConflict({ field: 'duration', current: this.#duration, value: minutes, previous }, () =>
      validTrainingDuration(minutes).map((valid) => {
        if (valid !== this.#duration) {
          this.raise({ type: 'TrainingDurationChanged', data: { appointmentId: this.id, minutes: valid } });
        }
      }),
    );
  }

  /** `null` oder ein leeres Thema entfernt das Thema. */
  changeTopic(topic: string | null, previous?: string | null): Result<void, DomainError> {
    const normalized = normalizeTopic(topic);
    return unlessEditConflict({ field: 'topic', current: this.#topic, value: normalized, previous }, () => {
      if (normalized !== this.#topic) {
        this.raise({ type: 'TrainingTopicChanged', data: { appointmentId: this.id, topic: normalized } });
      }
      return ok(undefined);
    });
  }

  /** Die Reihenfolge der Schwerpunkte zählt nicht, auch nicht beim Vergleich mit `previous`. */
  changeFocus(focus: Focus, previous?: Focus): Result<void, DomainError> {
    const normalized = normalizeFocus(focus);
    return unlessEditConflict(
      { field: 'focus', current: this.#focus, value: normalized, previous },
      () => {
        if (!sameFocus(normalized, this.#focus)) {
          this.raise({ type: 'TrainingFocusChanged', data: { appointmentId: this.id, focus: normalized } });
        }
        return ok(undefined);
      },
      sameFocus,
    );
  }

  override apply(event: AppointmentChange): void {
    switch (event.type) {
      case 'TrainingDurationChanged':
        this.#duration = event.data.minutes;
        break;
      case 'TrainingTopicChanged':
        this.#topic = event.data.topic;
        break;
      case 'TrainingFocusChanged':
        this.#focus = event.data.focus;
        break;
      default:
        super.apply(event);
    }
  }
}
