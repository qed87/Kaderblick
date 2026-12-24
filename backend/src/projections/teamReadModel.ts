import type { TeamEvent } from '../domain/events.ts';
import {
  attendanceCounts,
  type MatchStatistics,
  NO_MATCH_STATISTICS,
  NO_PERFORMANCE,
  participationCounts,
  type Performance,
  withoutAttribute,
} from '../domain/rating.ts';
import type { Attendance, Competition, Focus, Participation, Position, Venue } from '../schemas/fieldValues.ts';
import type { AppointmentId, PlayerId, TeamId } from '../schemas/ids.ts';

// Ausgaben: Kopien des Zustands, die Aufrufer nicht verändern können.

/** Eintrag der Team-Übersicht (5.5.3). */
export type TeamSummary = {
  teamId: TeamId;
  name: string;
  season: string;
  tier: string | null;
  hasCrest: boolean;
  playerCount: number;
  matchCount: number;
  trainingCount: number;
  deletedAt: Date | null;
};

/** Kaderspieler ohne Profildaten (5.5.5). */
export type SquadEntry = { playerId: PlayerId; shirtNumber: number | null; position: Position | null; active: boolean };

export type Outcome = 'win' | 'draw' | 'loss';

type AppointmentBase = { appointmentId: AppointmentId; date: string; ratedCount: number; hasNotes: boolean };

/** Spieltag in der Terminliste (5.5.6). */
export type MatchSummary = AppointmentBase & {
  type: 'match';
  matchday: number | null;
  opponent: string | null;
  venue: Venue | null;
  competition: Competition | null;
  goalsFor: number | null;
  goalsAgainst: number | null;
  outcome: Outcome | null;
};

/** Training in der Terminliste (5.5.6). */
export type TrainingSummary = AppointmentBase & {
  type: 'training';
  duration: number;
  topic: string | null;
  focus: Focus;
  /** Anwesend und Verspätet, für „14 von 16 anwesend“ (4.3.2). */
  participantCount: number;
};

export type AppointmentSummary = MatchSummary | TrainingSummary;

type RatingBase = Performance & { playerId: PlayerId; counts: boolean; hasComment: boolean };

/** Spielbewertung, um verfallene Werte bereinigt (5.5.7). */
export type MatchRatingView = RatingBase & MatchStatistics & { participation: Participation | null };

/** Trainingsbewertung, um verfallene Werte bereinigt (5.5.7). */
export type TrainingRatingView = RatingBase & { attendance: Attendance | null };

/** Termin mit den Bewertungen, für die etwas erfasst ist (5.5.7). */
export type MatchDetail = { appointment: MatchSummary; ratings: MatchRatingView[] };
export type TrainingDetail = { appointment: TrainingSummary; ratings: TrainingRatingView[] };
export type AppointmentDetail = MatchDetail | TrainingDetail;

// Zustand

type RatingState = { performance: Performance; hasComment: boolean };
type MatchRatingState = RatingState & { participation: Participation | null; statistics: MatchStatistics };
type TrainingRatingState = RatingState & { attendance: Attendance | null };

type AppointmentState = { appointmentId: AppointmentId; date: string; hasNotes: boolean };

type MatchState = AppointmentState & {
  type: 'match';
  matchday: number | null;
  opponent: string | null;
  venue: Venue | null;
  competition: Competition | null;
  result: { goalsFor: number; goalsAgainst: number } | null;
  ratings: Map<PlayerId, MatchRatingState>;
};

type TrainingState = AppointmentState & {
  type: 'training';
  duration: number;
  topic: string | null;
  focus: Focus;
  ratings: Map<PlayerId, TrainingRatingState>;
};

type EventOf<Type extends TeamEvent['type']> = Extract<TeamEvent, { type: Type }>;
type CommonRatingEvent = EventOf<
  | 'PerformanceGraded'
  | 'PerformanceGradeWithdrawn'
  | 'FairnessGraded'
  | 'FairnessGradeWithdrawn'
  | 'AttributeRated'
  | 'AttributeRatingWithdrawn'
  | 'RatingCommentWritten'
  | 'RatingCommentRemoved'
>;

function outcome(result: MatchState['result']): Outcome | null {
  if (!result) return null;
  if (result.goalsFor > result.goalsAgainst) return 'win';
  return result.goalsFor === result.goalsAgainst ? 'draw' : 'loss';
}

/** Gemeinsame Bewertungs-Events: verändern nur Leistungswerte und Kommentar. */
function applyCommonRatingEvent<R extends RatingState>(rating: R, event: CommonRatingEvent): R {
  switch (event.type) {
    case 'PerformanceGraded':
      return { ...rating, performance: { ...rating.performance, grade: event.data.grade } };
    case 'PerformanceGradeWithdrawn':
      return { ...rating, performance: { ...rating.performance, grade: null } };
    case 'FairnessGraded':
      return { ...rating, performance: { ...rating.performance, fairness: event.data.grade } };
    case 'FairnessGradeWithdrawn':
      return { ...rating, performance: { ...rating.performance, fairness: null } };
    case 'AttributeRated':
      return {
        ...rating,
        performance: {
          ...rating.performance,
          attributes: { ...rating.performance.attributes, [event.data.attribute]: event.data.stars },
        },
      };
    case 'AttributeRatingWithdrawn':
      return {
        ...rating,
        performance: {
          ...rating.performance,
          attributes: withoutAttribute(rating.performance.attributes, event.data.attribute),
        },
      };
    case 'RatingCommentWritten':
      return { ...rating, hasComment: true };
    case 'RatingCommentRemoved':
      return { ...rating, hasComment: false };
  }
}

const NO_MATCH_RATING: MatchRatingState = {
  performance: NO_PERFORMANCE,
  hasComment: false,
  participation: null,
  statistics: NO_MATCH_STATISTICS,
};

const NO_TRAINING_RATING: TrainingRatingState = { performance: NO_PERFORMANCE, hasComment: false, attendance: null };

/**
 * Read-Model eines Teams: Teamdaten, Kader, Termine und Bewertungen (5.5.3, 5.5.5 bis 5.5.7). Es
 * entsteht nur aus Events und prüft nichts. Wann die Leistung zählt und welche Werte dann
 * verfallen, kommt aus der Domäne, damit Aggregate und Read-Model dieselben Regeln anwenden.
 */
export class TeamReadModel {
  readonly teamId: TeamId;
  #name: string;
  #season: string;
  #tier: string | null;
  #hasCrest = false;
  #deletedAt: Date | null = null;
  #squad = new Map<PlayerId, SquadEntry>();
  /** Nur bestehende Termine; gelöschte werden nicht weiter geführt. */
  #appointments = new Map<AppointmentId, MatchState | TrainingState>();

  constructor(created: EventOf<'TeamCreated'>['data']) {
    this.teamId = created.teamId;
    this.#name = created.name;
    this.#season = created.season;
    this.#tier = created.tier;
  }

  get deletedAt(): Date | null {
    return this.#deletedAt;
  }

  /** `recordedAt` ist der Zeitpunkt, zu dem das Event gespeichert wurde. */
  apply(event: TeamEvent, recordedAt: Date): void {
    switch (event.type) {
      case 'TeamCreated':
      case 'CoachesChanged':
      case 'CoachesRemoved':
      case 'PlayerProfileChanged':
        // Ohne Folgen für das Read-Model; Profil und Trainerangabe liegen als Dateien vor.
        break;
      case 'TeamRenamed':
        this.#name = event.data.name;
        break;
      case 'SeasonChanged':
        this.#season = event.data.season;
        break;
      case 'TierChanged':
        this.#tier = event.data.tier;
        break;
      case 'CrestUploaded':
        this.#hasCrest = true;
        break;
      case 'CrestRemoved':
        this.#hasCrest = false;
        break;
      case 'TeamDeleted':
        this.#deletedAt = recordedAt;
        break;
      case 'PlayerAddedToSquad':
        this.#squad.set(event.data.playerId, {
          playerId: event.data.playerId,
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
        // Regel 10: Die Bewertungen des Spielers in diesem Team verfallen.
        this.#squad.delete(event.data.playerId);
        for (const appointment of this.#appointments.values()) appointment.ratings.delete(event.data.playerId);
        break;
      case 'MatchScheduled':
        this.#appointments.set(event.data.appointmentId, {
          type: 'match',
          ...event.data,
          hasNotes: false,
          result: null,
          ratings: new Map(),
        });
        break;
      case 'TrainingScheduled':
        this.#appointments.set(event.data.appointmentId, {
          type: 'training',
          ...event.data,
          hasNotes: false,
          ratings: new Map(),
        });
        break;
      case 'AppointmentDeleted':
        this.#appointments.delete(event.data.appointmentId);
        break;
      case 'AppointmentRescheduled':
        this.#updateAppointment(event.data.appointmentId, { date: event.data.date });
        break;
      case 'AppointmentNotesWritten':
        this.#updateAppointment(event.data.appointmentId, { hasNotes: true });
        break;
      case 'AppointmentNotesRemoved':
        this.#updateAppointment(event.data.appointmentId, { hasNotes: false });
        break;
      case 'MatchdayChanged':
        this.#updateMatch(event.data.appointmentId, { matchday: event.data.matchday });
        break;
      case 'MatchdayRemoved':
        this.#updateMatch(event.data.appointmentId, { matchday: null });
        break;
      case 'OpponentChanged':
        this.#updateMatch(event.data.appointmentId, { opponent: event.data.opponent });
        break;
      case 'OpponentRemoved':
        this.#updateMatch(event.data.appointmentId, { opponent: null });
        break;
      case 'VenueChanged':
        this.#updateMatch(event.data.appointmentId, { venue: event.data.venue });
        break;
      case 'VenueRemoved':
        this.#updateMatch(event.data.appointmentId, { venue: null });
        break;
      case 'CompetitionChanged':
        this.#updateMatch(event.data.appointmentId, { competition: event.data.competition });
        break;
      case 'CompetitionRemoved':
        this.#updateMatch(event.data.appointmentId, { competition: null });
        break;
      case 'MatchResultRecorded':
        this.#updateMatch(event.data.appointmentId, {
          result: { goalsFor: event.data.goalsFor, goalsAgainst: event.data.goalsAgainst },
        });
        break;
      case 'MatchResultCleared':
        this.#updateMatch(event.data.appointmentId, { result: null });
        break;
      case 'TrainingDurationChanged':
        this.#updateTraining(event.data.appointmentId, { duration: event.data.minutes });
        break;
      case 'TrainingTopicChanged':
        this.#updateTraining(event.data.appointmentId, { topic: event.data.topic });
        break;
      case 'TrainingFocusChanged':
        this.#updateTraining(event.data.appointmentId, { focus: event.data.focus });
        break;
      case 'PerformanceGraded':
      case 'PerformanceGradeWithdrawn':
      case 'FairnessGraded':
      case 'FairnessGradeWithdrawn':
      case 'AttributeRated':
      case 'AttributeRatingWithdrawn':
      case 'RatingCommentWritten':
      case 'RatingCommentRemoved':
        this.#updateRating(event.data.appointmentId, event.data.playerId, {
          match: (rating) => applyCommonRatingEvent(rating, event),
          training: (rating) => applyCommonRatingEvent(rating, event),
        });
        break;
      case 'RatingReset':
        // Zurück auf „nicht erfasst“; der Kommentar bleibt.
        this.#updateRating(event.data.appointmentId, event.data.playerId, {
          match: (rating) => ({ ...NO_MATCH_RATING, hasComment: rating.hasComment }),
          training: (rating) => ({ ...NO_TRAINING_RATING, hasComment: rating.hasComment }),
        });
        break;
      case 'ParticipationRecorded':
        this.#updateRating(event.data.appointmentId, event.data.playerId, {
          match: (rating) =>
            participationCounts(event.data.participation)
              ? { ...rating, participation: event.data.participation }
              : { ...NO_MATCH_RATING, participation: event.data.participation, hasComment: rating.hasComment },
        });
        break;
      case 'GoalsRecorded':
      case 'AssistsRecorded':
      case 'SavesRecorded': {
        const counter = COUNTERS[event.type];
        this.#updateRating(event.data.appointmentId, event.data.playerId, {
          match: (rating) => ({ ...rating, statistics: { ...rating.statistics, [counter]: event.data.count } }),
        });
        break;
      }
      case 'CardShown':
        this.#updateRating(event.data.appointmentId, event.data.playerId, {
          match: (rating) => ({
            ...rating,
            statistics: { ...rating.statistics, cards: [...rating.statistics.cards, event.data.card] },
          }),
        });
        break;
      case 'CardWithdrawn':
        this.#updateRating(event.data.appointmentId, event.data.playerId, {
          match: (rating) => ({
            ...rating,
            statistics: {
              ...rating.statistics,
              cards: rating.statistics.cards.filter((card) => card !== event.data.card),
            },
          }),
        });
        break;
      case 'AttendanceRecorded':
        this.#updateRating(event.data.appointmentId, event.data.playerId, {
          training: (rating) =>
            attendanceCounts(event.data.attendance)
              ? { ...rating, attendance: event.data.attendance }
              : { ...NO_TRAINING_RATING, attendance: event.data.attendance, hasComment: rating.hasComment },
        });
        break;
    }
  }

  summary(): TeamSummary {
    const appointments = [...this.#appointments.values()];
    return {
      teamId: this.teamId,
      name: this.#name,
      season: this.#season,
      tier: this.#tier,
      hasCrest: this.#hasCrest,
      playerCount: this.#squad.size,
      matchCount: appointments.filter((appointment) => appointment.type === 'match').length,
      trainingCount: appointments.filter((appointment) => appointment.type === 'training').length,
      deletedAt: this.#deletedAt,
    };
  }

  squad(): SquadEntry[] {
    return [...this.#squad.values()].map((player) => ({ ...player }));
  }

  hasPlayer(playerId: PlayerId): boolean {
    return this.#squad.has(playerId);
  }

  /** Bestehende Termine, nach Datum sortiert. */
  appointments(): AppointmentSummary[] {
    return [...this.#appointments.values()]
      .sort((a, b) => a.date.localeCompare(b.date) || a.appointmentId.localeCompare(b.appointmentId))
      .map(appointmentSummary);
  }

  /** Bestehende Termine mit ihren Bewertungen, nach Datum sortiert. */
  appointmentDetails(): AppointmentDetail[] {
    return this.appointments().flatMap(({ appointmentId }) => this.appointmentDetail(appointmentId) ?? []);
  }

  appointmentDetail(appointmentId: AppointmentId): AppointmentDetail | undefined {
    return this.matchDetail(appointmentId) ?? this.trainingDetail(appointmentId);
  }

  matchDetail(matchId: AppointmentId): MatchDetail | undefined {
    const match = this.#appointments.get(matchId);
    if (match?.type !== 'match') return undefined;
    return { appointment: matchSummary(match), ratings: [...match.ratings].map(matchRatingView) };
  }

  trainingDetail(trainingId: AppointmentId): TrainingDetail | undefined {
    const training = this.#appointments.get(trainingId);
    if (training?.type !== 'training') return undefined;
    return { appointment: trainingSummary(training), ratings: [...training.ratings].map(trainingRatingView) };
  }

  #updatePlayer(playerId: PlayerId, change: Partial<SquadEntry>): void {
    const player = this.#squad.get(playerId);
    if (player) this.#squad.set(playerId, { ...player, ...change });
  }

  #updateAppointment(appointmentId: AppointmentId, change: Partial<AppointmentState>): void {
    const appointment = this.#appointments.get(appointmentId);
    if (appointment) this.#appointments.set(appointmentId, { ...appointment, ...change });
  }

  #updateMatch(appointmentId: AppointmentId, change: Partial<MatchState>): void {
    const appointment = this.#appointments.get(appointmentId);
    if (appointment?.type === 'match') this.#appointments.set(appointmentId, { ...appointment, ...change });
  }

  #updateTraining(appointmentId: AppointmentId, change: Partial<TrainingState>): void {
    const appointment = this.#appointments.get(appointmentId);
    if (appointment?.type === 'training') this.#appointments.set(appointmentId, { ...appointment, ...change });
  }

  /**
   * Ändert die Bewertung über die Funktion für die Art des Termins. Fehlt die Bewertung noch,
   * entsteht sie mit ihrem ersten Event.
   */
  #updateRating(
    appointmentId: AppointmentId,
    playerId: PlayerId,
    update: {
      match?: (rating: MatchRatingState) => MatchRatingState;
      training?: (rating: TrainingRatingState) => TrainingRatingState;
    },
  ): void {
    const appointment = this.#appointments.get(appointmentId);
    if (appointment?.type === 'match' && update.match) {
      appointment.ratings.set(playerId, update.match(appointment.ratings.get(playerId) ?? NO_MATCH_RATING));
    }
    if (appointment?.type === 'training' && update.training) {
      appointment.ratings.set(playerId, update.training(appointment.ratings.get(playerId) ?? NO_TRAINING_RATING));
    }
  }
}

const COUNTERS = { GoalsRecorded: 'goals', AssistsRecorded: 'assists', SavesRecorded: 'saves' } as const;

/** Erfasst ist eine Bewertung mit Einsatz bzw. Anwesenheit (Erfassungsstand). */
function ratedCount(appointment: MatchState | TrainingState): number {
  if (appointment.type === 'match') {
    return [...appointment.ratings.values()].filter((rating) => rating.participation !== null).length;
  }
  return [...appointment.ratings.values()].filter((rating) => rating.attendance !== null).length;
}

function matchSummary(match: MatchState): MatchSummary {
  return {
    type: 'match',
    appointmentId: match.appointmentId,
    date: match.date,
    matchday: match.matchday,
    opponent: match.opponent,
    venue: match.venue,
    competition: match.competition,
    goalsFor: match.result?.goalsFor ?? null,
    goalsAgainst: match.result?.goalsAgainst ?? null,
    outcome: outcome(match.result),
    ratedCount: ratedCount(match),
    hasNotes: match.hasNotes,
  };
}

function trainingSummary(training: TrainingState): TrainingSummary {
  return {
    type: 'training',
    appointmentId: training.appointmentId,
    date: training.date,
    duration: training.duration,
    topic: training.topic,
    focus: [...training.focus],
    participantCount: [...training.ratings.values()].filter((rating) => attendanceCounts(rating.attendance)).length,
    ratedCount: ratedCount(training),
    hasNotes: training.hasNotes,
  };
}

function appointmentSummary(appointment: MatchState | TrainingState): AppointmentSummary {
  return appointment.type === 'match' ? matchSummary(appointment) : trainingSummary(appointment);
}

function performanceView(performance: Performance): Performance {
  return { ...performance, attributes: { ...performance.attributes } };
}

function matchRatingView([playerId, rating]: [PlayerId, MatchRatingState]): MatchRatingView {
  return {
    playerId,
    participation: rating.participation,
    counts: participationCounts(rating.participation),
    ...performanceView(rating.performance),
    ...rating.statistics,
    cards: [...rating.statistics.cards],
    hasComment: rating.hasComment,
  };
}

function trainingRatingView([playerId, rating]: [PlayerId, TrainingRatingState]): TrainingRatingView {
  return {
    playerId,
    attendance: rating.attendance,
    counts: attendanceCounts(rating.attendance),
    ...performanceView(rating.performance),
    hasComment: rating.hasComment,
  };
}

/** Spielbewertung, für die noch nichts erfasst ist. */
export function emptyMatchRating(playerId: PlayerId): MatchRatingView {
  return matchRatingView([playerId, NO_MATCH_RATING]);
}

/** Trainingsbewertung, für die noch nichts erfasst ist. */
export function emptyTrainingRating(playerId: PlayerId): TrainingRatingView {
  return trainingRatingView([playerId, NO_TRAINING_RATING]);
}
