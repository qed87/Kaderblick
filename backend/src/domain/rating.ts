import { err, ok, type Result } from 'neverthrow';
import type { Attendance, Attribute, Card, Participation } from '../schemas/fieldValues.ts';
import type { AppointmentId, PlayerId } from '../schemas/ids.ts';
import type { DomainError } from './errors.ts';
import type { MatchRatingEvent, RatingEvent, TrainingRatingEvent } from './events.ts';
import { wholeNumber } from './values.ts';

export type RatingChange = RatingEvent | MatchRatingEvent | TrainingRatingEvent;

/** Erzeugt ein Event im Team (`Team.#raise`): anwenden und als Pending Event vormerken. */
export type RaiseRatingEvent = (event: RatingChange) => void;

/**
 * Regel 8: Leistungsnote von 1 bis 6 in halben Schritten (1, 1,5, 2, …). Eine Note in halben
 * Schritten ergibt verdoppelt eine ganze Zahl: 2,5 · 2 = 5, aber 2,25 · 2 = 4,5.
 */
function validGrade(grade: number): Result<number, DomainError> {
  const valid = Number.isInteger(grade * 2) && grade >= 1 && grade <= 6;
  return valid ? ok(grade) : err({ type: 'InvalidValue', field: 'grade' });
}

/** Leistungswerte jeder Bewertung (Regel 8). Eine Eigenschaft ohne Eintrag ist unbewertet. */
export type Performance = {
  grade: number | null;
  fairness: number | null;
  attributes: Partial<Record<Attribute, number>>;
};

/** Ohne diese Eigenschaft: Sie ist danach unbewertet, nicht mit 0 Sternen bewertet (Regel 8). */
export function withoutAttribute(attributes: Performance['attributes'], attribute: Attribute): Performance['attributes'] {
  return Object.fromEntries(Object.entries(attributes).filter(([rated]) => rated !== attribute));
}

/** Zusätzliche Leistungswerte einer Spielbewertung. */
export type MatchStatistics = { goals: number; assists: number; saves: number; cards: readonly Card[] };

/**
 * Leistungswerte, bevor etwas erfasst ist und nachdem sie verfallen sind (Regel 7). Aggregate und
 * Read-Models setzen beide diese Werte ein.
 */
export const NO_PERFORMANCE: Performance = Object.freeze({ grade: null, fairness: null, attributes: Object.freeze({}) });
export const NO_MATCH_STATISTICS: MatchStatistics = Object.freeze({
  goals: 0,
  assists: 0,
  saves: 0,
  cards: Object.freeze([]),
});

/** Regel 6: Die Leistung an einem Spieltag zählt bei Startelf oder Eingewechselt. */
export function participationCounts(participation: Participation | null): boolean {
  return participation === 'starting' || participation === 'substitute';
}

/** Regel 6: Die Leistung in einem Training zählt bei Anwesend oder Verspätet. */
export function attendanceCounts(attendance: Attendance | null): boolean {
  return attendance === 'present' || attendance === 'late';
}

/**
 * Die Bewertung eines Spielers bei einem Termin (Spezifikation 3, „Bewertung als Basisklasse“).
 * Enthält Leistungsnote, Fairness, Eigenschaften und den Verweis auf den Kommentar. Ob die
 * Leistung zählt, beantwortet jede Unterklasse selbst über `counts()`; die gemeinsamen Regeln
 * (Einsatz zuerst, Werte verfallen) nutzen nur `counts()`.
 *
 * Wie Termine sind Bewertungen Teil des Team-Aggregates: Ihre Methoden prüfen die Regeln der
 * Bewertung und erzeugen Events über `raise`, das auf `Team.#raise` zeigt. Ob der Spieler im
 * Kader und aktiv ist, prüft das Team vorher.
 */
export abstract class Rating {
  protected readonly appointmentId: AppointmentId;
  protected readonly playerId: PlayerId;
  protected readonly raise: RaiseRatingEvent;
  #performance: Performance = NO_PERFORMANCE;
  #hasComment = false;

  constructor(appointmentId: AppointmentId, playerId: PlayerId, raise: RaiseRatingEvent) {
    this.appointmentId = appointmentId;
    this.playerId = playerId;
    this.raise = raise;
  }

  /** Ob die Leistung zählt: bei Startelf oder Eingewechselt bzw. bei Anwesend oder Verspätet. */
  abstract counts(): boolean;

  /** Ob Einsatz bzw. Anwesenheit erfasst ist, gleich welcher Wert. */
  protected abstract isRecorded(): boolean;

  get performance(): Performance {
    return this.#performance;
  }

  gradePerformance(grade: number): Result<void, DomainError> {
    const participating = this.requireParticipation();
    if (participating.isErr()) return err(participating.error);
    const valid = validGrade(grade);
    if (valid.isErr()) return err(valid.error);
    if (valid.value !== this.#performance.grade) {
      this.raise({ type: 'PerformanceGraded', data: { ...this.ids(), grade: valid.value } });
    }
    return ok(undefined);
  }

  withdrawPerformanceGrade(): Result<void, DomainError> {
    return this.requireParticipation().map(() => {
      if (this.#performance.grade !== null) this.raise({ type: 'PerformanceGradeWithdrawn', data: this.ids() });
    });
  }

  gradeFairness(grade: number): Result<void, DomainError> {
    const participating = this.requireParticipation();
    if (participating.isErr()) return err(participating.error);
    const valid = wholeNumber('fairness', grade, 1, 6);
    if (valid.isErr()) return err(valid.error);
    if (valid.value !== this.#performance.fairness) {
      this.raise({ type: 'FairnessGraded', data: { ...this.ids(), grade: valid.value } });
    }
    return ok(undefined);
  }

  withdrawFairnessGrade(): Result<void, DomainError> {
    return this.requireParticipation().map(() => {
      if (this.#performance.fairness !== null) this.raise({ type: 'FairnessGradeWithdrawn', data: this.ids() });
    });
  }

  rateAttribute(attribute: Attribute, stars: number): Result<void, DomainError> {
    const participating = this.requireParticipation();
    if (participating.isErr()) return err(participating.error);
    const valid = wholeNumber('stars', stars, 0, 5);
    if (valid.isErr()) return err(valid.error);
    if (valid.value !== this.#performance.attributes[attribute]) {
      this.raise({ type: 'AttributeRated', data: { ...this.ids(), attribute, stars: valid.value } });
    }
    return ok(undefined);
  }

  withdrawAttribute(attribute: Attribute): Result<void, DomainError> {
    return this.requireParticipation().map(() => {
      if (this.#performance.attributes[attribute] !== undefined) {
        this.raise({ type: 'AttributeRatingWithdrawn', data: { ...this.ids(), attribute } });
      }
    });
  }

  /** Der Kommentar liegt als Datei vor und ist kein Leistungswert; jedes Schreiben ist eine Änderung. */
  writeComment(): Result<void, DomainError> {
    this.raise({ type: 'RatingCommentWritten', data: this.ids() });
    return ok(undefined);
  }

  removeComment(): Result<void, DomainError> {
    if (this.#hasComment) this.raise({ type: 'RatingCommentRemoved', data: this.ids() });
    return ok(undefined);
  }

  /** Zurück auf „nicht erfasst“: Einsatz bzw. Anwesenheit und Leistungswerte verfallen, der Kommentar bleibt. */
  reset(): Result<void, DomainError> {
    if (this.isRecorded()) this.raise({ type: 'RatingReset', data: this.ids() });
    return ok(undefined);
  }

  /** Regel 6: Leistungswerte nur bei Einsatz bzw. Anwesenheit. */
  protected requireParticipation(): Result<void, DomainError> {
    return this.counts()
      ? ok(undefined)
      : err({ type: 'NotParticipating', appointmentId: this.appointmentId, playerId: this.playerId });
  }

  /** Regel 7: Die Leistungswerte verfallen. Unterklassen ergänzen ihre eigenen Werte. */
  protected expirePerformanceValues(): void {
    this.#performance = NO_PERFORMANCE;
  }

  /** Übernimmt ein Event in den Zustand. Unterklassen behandeln ihre eigenen Events zuerst. */
  apply(event: RatingChange): void {
    switch (event.type) {
      case 'PerformanceGraded':
        this.#performance = { ...this.#performance, grade: event.data.grade };
        break;
      case 'PerformanceGradeWithdrawn':
        this.#performance = { ...this.#performance, grade: null };
        break;
      case 'FairnessGraded':
        this.#performance = { ...this.#performance, fairness: event.data.grade };
        break;
      case 'FairnessGradeWithdrawn':
        this.#performance = { ...this.#performance, fairness: null };
        break;
      case 'AttributeRated':
        this.#performance = {
          ...this.#performance,
          attributes: { ...this.#performance.attributes, [event.data.attribute]: event.data.stars },
        };
        break;
      case 'AttributeRatingWithdrawn':
        this.#performance = {
          ...this.#performance,
          attributes: withoutAttribute(this.#performance.attributes, event.data.attribute),
        };
        break;
      case 'RatingCommentWritten':
        this.#hasComment = true;
        break;
      case 'RatingCommentRemoved':
        this.#hasComment = false;
        break;
      case 'RatingReset':
        this.expirePerformanceValues();
        break;
      default:
        // Events der anderen Bewertungsart betreffen diese Bewertung nicht.
        break;
    }
  }

  /** `appointmentId` und `playerId`, die in jedem Bewertungs-Event stehen. */
  protected ids(): { appointmentId: AppointmentId; playerId: PlayerId } {
    return { appointmentId: this.appointmentId, playerId: this.playerId };
  }
}

type Counter = 'goals' | 'assists' | 'saves';

const COUNTER_EVENTS = { goals: 'GoalsRecorded', assists: 'AssistsRecorded', saves: 'SavesRecorded' } as const;

export class MatchRating extends Rating {
  #participation: Participation | null = null;
  #statistics: MatchStatistics = NO_MATCH_STATISTICS;

  counts(): boolean {
    return participationCounts(this.#participation);
  }

  get participation(): Participation | null {
    return this.#participation;
  }

  get statistics(): MatchStatistics {
    return this.#statistics;
  }

  protected isRecorded(): boolean {
    return this.#participation !== null;
  }

  recordParticipation(participation: Participation): Result<void, DomainError> {
    if (participation !== this.#participation) {
      this.raise({ type: 'ParticipationRecorded', data: { ...this.ids(), participation } });
    }
    return ok(undefined);
  }

  /** Für „Alle Startelf“: nur, solange noch kein Einsatz erfasst ist. */
  markStarting(): void {
    if (!this.isRecorded()) {
      this.raise({ type: 'ParticipationRecorded', data: { ...this.ids(), participation: 'starting' } });
    }
  }

  /** Regel 11: Tore, Vorlagen und Paraden werden als absoluter Wert gesetzt. */
  recordCount(counter: Counter, count: number): Result<void, DomainError> {
    const participating = this.requireParticipation();
    if (participating.isErr()) return err(participating.error);
    const valid = wholeNumber(counter, count, 0);
    if (valid.isErr()) return err(valid.error);
    if (valid.value !== this.#statistics[counter]) {
      this.raise({ type: COUNTER_EVENTS[counter], data: { ...this.ids(), count: valid.value } });
    }
    return ok(undefined);
  }

  /** Regel 9: Jede Kartenart höchstens einmal je Spieler und Spieltag. */
  showCard(card: Card): Result<void, DomainError> {
    const participating = this.requireParticipation();
    if (participating.isErr()) return err(participating.error);
    if (this.#statistics.cards.includes(card)) return err({ type: 'CardAlreadyShown', ...this.ids(), card });
    this.raise({ type: 'CardShown', data: { ...this.ids(), card } });
    return ok(undefined);
  }

  withdrawCard(card: Card): Result<void, DomainError> {
    const participating = this.requireParticipation();
    if (participating.isErr()) return err(participating.error);
    if (!this.#statistics.cards.includes(card)) return err({ type: 'CardNotShown', ...this.ids(), card });
    this.raise({ type: 'CardWithdrawn', data: { ...this.ids(), card } });
    return ok(undefined);
  }

  protected override expirePerformanceValues(): void {
    super.expirePerformanceValues();
    this.#statistics = NO_MATCH_STATISTICS;
  }

  override apply(event: RatingChange): void {
    switch (event.type) {
      case 'ParticipationRecorded':
        this.#participation = event.data.participation;
        if (!this.counts()) this.expirePerformanceValues();
        break;
      case 'RatingReset':
        this.#participation = null;
        super.apply(event);
        break;
      case 'GoalsRecorded':
        this.#statistics = { ...this.#statistics, goals: event.data.count };
        break;
      case 'AssistsRecorded':
        this.#statistics = { ...this.#statistics, assists: event.data.count };
        break;
      case 'SavesRecorded':
        this.#statistics = { ...this.#statistics, saves: event.data.count };
        break;
      case 'CardShown':
        this.#statistics = { ...this.#statistics, cards: [...this.#statistics.cards, event.data.card] };
        break;
      case 'CardWithdrawn':
        this.#statistics = {
          ...this.#statistics,
          cards: this.#statistics.cards.filter((card) => card !== event.data.card),
        };
        break;
      default:
        super.apply(event);
    }
  }
}

export class TrainingRating extends Rating {
  #attendance: Attendance | null = null;

  counts(): boolean {
    return attendanceCounts(this.#attendance);
  }

  get attendance(): Attendance | null {
    return this.#attendance;
  }

  protected isRecorded(): boolean {
    return this.#attendance !== null;
  }

  recordAttendance(attendance: Attendance): Result<void, DomainError> {
    if (attendance !== this.#attendance) {
      this.raise({
        type: 'AttendanceRecorded',
        data: { ...this.ids(), attendance },
      });
    }
    return ok(undefined);
  }

  /** Für „Alle anwesend“: nur, solange noch keine Anwesenheit erfasst ist. */
  markPresent(): void {
    if (!this.isRecorded()) {
      this.raise({
        type: 'AttendanceRecorded',
        data: { ...this.ids(), attendance: 'present' },
      });
    }
  }

  override apply(event: RatingChange): void {
    switch (event.type) {
      case 'AttendanceRecorded':
        this.#attendance = event.data.attendance;
        if (!this.counts()) this.expirePerformanceValues();
        break;
      case 'RatingReset':
        this.#attendance = null;
        super.apply(event);
        break;
      default:
        super.apply(event);
    }
  }
}
