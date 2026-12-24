import type { AppointmentDetail, MatchDetail, TrainingDetail } from '../projections/teamReadModel.ts';
import { attributeSchema, type Card, type FocusArea, focusAreaSchema } from '../schemas/fieldValues.ts';
import type { PlayerId } from '../schemas/ids.ts';
import type { Average, PlayerStatistics, Statistics } from '../schemas/statistics.ts';
import { isMatchDetail, isTrainingDetail } from './appointmentDetail.ts';
import type { Performance } from './rating.ts';

export type StatisticsFilter = { from?: string | undefined; to?: string | undefined };

type Rated = Performance & { counts: boolean };

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** Arithmetisches Mittel der erfassten Werte; nicht erfasste zählen nicht als 0 (4.4.1). */
function average(values: readonly (number | null | undefined)[]): Average {
  const recorded = values.filter((value) => value !== null && value !== undefined);
  return { value: recorded.length === 0 ? null : sum(recorded) / recorded.length, count: recorded.length };
}

function percent(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 100);
}

/** Durchschnitte über die Bewertungen, deren Leistung zählt (4.4.1). */
function averages(ratings: readonly Rated[]) {
  const counting = ratings.filter((rating) => rating.counts);
  const stars = (attribute: (typeof attributeSchema.options)[number]) =>
    average(counting.map((rating) => rating.attributes[attribute]));
  return {
    grade: average(counting.map((rating) => rating.grade)),
    fairness: average(counting.map((rating) => rating.fairness)),
    attributes: {
      effort: stars('effort'),
      technique: stars('technique'),
      gameIntelligence: stars('gameIntelligence'),
      duels: stars('duels'),
      teamSpirit: stars('teamSpirit'),
    },
  };
}

function teamBalance(matches: readonly MatchDetail[]): Statistics['teamBalance'] {
  const outcomes = (outcome: 'win' | 'draw' | 'loss' | null) =>
    matches.filter(({ appointment }) => appointment.outcome === outcome).length;
  const goalsFor = sum(matches.map(({ appointment }) => appointment.goalsFor ?? 0));
  const goalsAgainst = sum(matches.map(({ appointment }) => appointment.goalsAgainst ?? 0));
  return {
    matches: matches.length,
    wins: outcomes('win'),
    draws: outcomes('draw'),
    losses: outcomes('loss'),
    withoutResult: outcomes(null),
    goalsFor,
    goalsAgainst,
    goalDifference: goalsFor - goalsAgainst,
    grade: averages(matches.flatMap(({ ratings }) => ratings)).grade,
  };
}

/** Anwesenheiten der übergebenen Trainingsbewertungen, gezählt je Art. */
function attendances(ratings: TrainingDetail['ratings']) {
  const count = (attendance: 'present' | 'late' | 'excused' | 'unexcused') =>
    ratings.filter((rating) => rating.attendance === attendance).length;
  const [present, late, excused, unexcused] = [count('present'), count('late'), count('excused'), count('unexcused')];
  const recorded = present + late + excused + unexcused;
  return { present, late, excused, unexcused, recorded, participants: present + late };
}

function trainingBalance(trainings: readonly TrainingDetail[]): Statistics['trainingBalance'] {
  const total = attendances(trainings.flatMap(({ ratings }) => ratings));
  // Ø-Teilnehmer und Ø-Unentschuldigt über Trainings mit mindestens einer erfassten Anwesenheit (4.4.3).
  const recorded = trainings.map(({ ratings }) => attendances(ratings)).filter((training) => training.recorded > 0);
  const withFocus = (area: FocusArea) => trainings.filter(({ appointment }) => appointment.focus.includes(area)).length;
  const minutes = sum(trainings.map(({ appointment }) => appointment.duration));

  return {
    units: trainings.length,
    totalHours: Math.round((minutes / 60) * 10) / 10,
    participationPercent: percent(total.participants, total.recorded),
    averageParticipants: average(recorded.map((training) => training.participants)).value,
    averageUnexcused: average(recorded.map((training) => training.unexcused)).value,
    grade: averages(trainings.flatMap(({ ratings }) => ratings)).grade,
    focus: Object.fromEntries(focusAreaSchema.options.map((area) => [area, withFocus(area)])) as Record<FocusArea, number>,
    timeline: trainings.map(({ appointment, ratings }) => {
      const { participants, recorded: attended } = attendances(ratings);
      return {
        trainingId: appointment.appointmentId,
        date: appointment.date,
        participationPercent: percent(participants, attended),
        grade: averages(ratings).grade,
      };
    }),
  };
}

function playerStatistics(playerId: PlayerId, details: readonly AppointmentDetail[]): PlayerStatistics {
  const matchRatings: MatchDetail['ratings'] = [];
  const trainingRatings: TrainingDetail['ratings'] = [];
  const appointments: PlayerStatistics['appointments'] = [];

  for (const detail of details) {
    const { appointmentId, date } = detail.appointment;
    if (isMatchDetail(detail)) {
      const rating = detail.ratings.find((candidate) => candidate.playerId === playerId);
      if (!rating?.participation) continue;
      const { participation, grade } = rating;
      matchRatings.push(rating);
      appointments.push({ type: 'match', appointmentId, date, opponent: detail.appointment.opponent, participation, grade });
    } else {
      const rating = detail.ratings.find((candidate) => candidate.playerId === playerId);
      if (!rating?.attendance) continue;
      const { attendance, grade } = rating;
      trainingRatings.push(rating);
      appointments.push({ type: 'training', appointmentId, date, topic: detail.appointment.topic, attendance, grade });
    }
  }

  const played = matchRatings.filter((rating) => rating.counts);
  const cards = (card: Card) => played.filter((rating) => rating.cards.includes(card)).length;
  const { present, late, excused, unexcused, recorded, participants } = attendances(trainingRatings);
  return {
    playerId,
    match: {
      appearances: played.length,
      starts: played.filter((rating) => rating.participation === 'starting').length,
      goals: sum(played.map((rating) => rating.goals)),
      assists: sum(played.map((rating) => rating.assists)),
      saves: sum(played.map((rating) => rating.saves)),
      yellow: cards('yellow'),
      yellowRed: cards('yellowRed'),
      red: cards('red'),
      ...averages(matchRatings),
    },
    // Für die Beteiligung zählt jede erfasste Anwesenheit, auch Entschuldigt und Unentschuldigt (4.4.1).
    training: {
      present,
      late,
      excused,
      unexcused,
      participationPercent: percent(participants, recorded),
      ...averages(trainingRatings),
    },
    appointments,
  };
}

/**
 * Alle Kennzahlen aus 4.4 für die Termine im Zeitraum. Reine Funktion ohne I/O (5.5.8); Namen
 * ergänzt der Service. Ausblenden inaktiver Spieler, Sortieren und Ranglisten übernimmt das
 * Frontend (4.4.7).
 */
export function calculateStatistics(
  details: readonly AppointmentDetail[],
  playerIds: readonly PlayerId[],
  { from, to }: StatisticsFilter = {},
): Statistics {
  const relevant = details.filter(
    ({ appointment: { date } }) => (from === undefined || date >= from) && (to === undefined || date <= to),
  );
  return {
    teamBalance: teamBalance(relevant.filter(isMatchDetail)),
    trainingBalance: trainingBalance(relevant.filter(isTrainingDetail)),
    players: playerIds.map((playerId) => playerStatistics(playerId, relevant)),
  };
}
