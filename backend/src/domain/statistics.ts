import type { AppointmentSummary, MatchRatingView, TrainingRatingView } from '../projections/teamReadModel.ts';
import type { SquadEntry } from '../projections/teamReadModel.ts';

export type StatisticsFilter = { from?: string; to?: string };

export type TeamBalance = {
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  averageGrade: number | null;
  gradeCount: number;
};

export type TrainingBalance = {
  units: number;
  totalHours: number;
  participationPercent: number | null;
  averageParticipants: number | null;
};

export type PlayerStatistics = {
  playerId: string;
  matches: number;
  goals: number;
  assists: number;
  averageMatchGrade: number | null;
  matchGradeCount: number;
  trainings: number;
  averageTrainingGrade: number | null;
  trainingGradeCount: number;
  participationPercent: number | null;
};

export type Statistics = {
  teamBalance: TeamBalance;
  trainingBalance: TrainingBalance;
  players: PlayerStatistics[];
};

function inPeriod(date: string, filter: StatisticsFilter): boolean {
  if (filter.from && date < filter.from) return false;
  if (filter.to && date > filter.to) return false;
  return true;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * Reine Funktion für die Kennzahlen aus 4.4 (Schritt 13).
 * Zählt nur Bewertungen mit counts = true.
 */
export function calculateStatistics(
  appointments: AppointmentSummary[],
  details: Map<string, { ratings: (MatchRatingView | TrainingRatingView)[] }>,
  squad: SquadEntry[],
  filter: StatisticsFilter = {},
): Statistics {
  const relevant = appointments.filter((a) => inPeriod(a.date, filter));

  // Teambilanz
  const matches = relevant.filter((a) => a.type === 'match');
  let wins = 0, draws = 0, losses = 0, goalsFor = 0, goalsAgainst = 0;
  const matchGrades: number[] = [];

  for (const match of matches) {
    if (match.goalsFor !== null && match.goalsAgainst !== null) {
      goalsFor += match.goalsFor;
      goalsAgainst += match.goalsAgainst;
      if (match.outcome === 'win') wins++;
      else if (match.outcome === 'draw') draws++;
      else if (match.outcome === 'loss') losses++;
    }
    const detail = details.get(match.appointmentId);
    if (detail) {
      for (const rating of detail.ratings) {
        if (rating.counts && 'grade' in rating && rating.grade !== null) {
          matchGrades.push(rating.grade);
        }
      }
    }
  }

  const teamBalance: TeamBalance = {
    matches: matches.length,
    wins,
    draws,
    losses,
    goalsFor,
    goalsAgainst,
    goalDifference: goalsFor - goalsAgainst,
    averageGrade: average(matchGrades),
    gradeCount: matchGrades.length,
  };

  // Trainingsbilanz
  const trainings = relevant.filter((a) => a.type === 'training');
  let totalMinutes = 0;
  let presentOrLate = 0;
  let totalAttendances = 0;
  const participantsPerTraining: number[] = [];

  for (const training of trainings) {
    totalMinutes += training.duration;
    const detail = details.get(training.appointmentId);
    if (detail) {
      let participants = 0;
      for (const rating of detail.ratings) {
        if ('attendance' in rating && rating.attendance !== null) {
          totalAttendances++;
          if (rating.attendance === 'present' || rating.attendance === 'late') {
            presentOrLate++;
            participants++;
          }
        }
      }
      if (participants > 0) participantsPerTraining.push(participants);
    }
  }

  const trainingBalance: TrainingBalance = {
    units: trainings.length,
    totalHours: Math.round((totalMinutes / 60) * 10) / 10,
    participationPercent: totalAttendances > 0 ? Math.round((presentOrLate / totalAttendances) * 100) : null,
    averageParticipants: average(participantsPerTraining),
  };

  // Spielertabelle (Basis)
  const players: PlayerStatistics[] = squad.map((player) => {
    let matchesPlayed = 0;
    let goals = 0;
    let assists = 0;
    const matchGrades: number[] = [];
    let trainingsAttended = 0;
    const trainingGrades: number[] = [];
    let attendanceRecorded = 0;
    let presentOrLate = 0;

    for (const appointment of relevant) {
      const detail = details.get(appointment.appointmentId);
      if (!detail) continue;
      const rating = detail.ratings.find((r) => r.playerId === player.playerId);
      if (!rating) continue;
      // Für die Beteiligung zählt jede erfasste Anwesenheit, auch Entschuldigt und Unentschuldigt (4.4.1).
      if ('attendance' in rating && rating.attendance !== null) attendanceRecorded++;
      if (!rating.counts) continue;

      if (appointment.type === 'match' && 'goals' in rating) {
        matchesPlayed++;
        goals += rating.goals ?? 0;
        assists += rating.assists ?? 0;
        if (rating.grade !== null) matchGrades.push(rating.grade);
      }
      if (appointment.type === 'training' && 'attendance' in rating) {
        if (rating.attendance === 'present' || rating.attendance === 'late') trainingsAttended++;
        if (rating.grade !== null) trainingGrades.push(rating.grade);
        if (rating.attendance === 'present' || rating.attendance === 'late') presentOrLate++;
      }
    }

    return {
      playerId: player.playerId,
      matches: matchesPlayed,
      goals,
      assists,
      averageMatchGrade: average(matchGrades),
      matchGradeCount: matchGrades.length,
      trainings: trainingsAttended,
      averageTrainingGrade: average(trainingGrades),
      trainingGradeCount: trainingGrades.length,
      participationPercent: attendanceRecorded > 0 ? Math.round((presentOrLate / attendanceRecorded) * 100) : null,
    };
  });

  return { teamBalance, trainingBalance, players };
}
