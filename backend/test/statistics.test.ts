import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { calculateStatistics } from '../src/domain/statistics.ts';
import { emptyMatchRating, emptyTrainingRating, type MatchDetail, type TrainingDetail } from '../src/projections/teamReadModel.ts';

const ANNA = '11111111-1111-4111-8111-111111111111';
const BEN = '22222222-2222-4222-8222-222222222222';

function match(day: string, result: [number, number] | null, ratings: Partial<MatchDetail['ratings'][number]>[]): MatchDetail {
  const [goalsFor, goalsAgainst] = result ?? [null, null];
  const outcome = result === null ? null : result[0] > result[1] ? 'win' : result[0] === result[1] ? 'draw' : 'loss';
  return {
    appointment: {
      type: 'match', appointmentId: `m-${day}`, date: `2026-09-${day}`, ratedCount: 0, hasNotes: false,
      matchday: null, opponent: 'SV Beispiel', venue: null, competition: null, goalsFor, goalsAgainst, outcome,
    },
    ratings: ratings.map((rating) => ({ ...emptyMatchRating(ANNA), ...rating })),
  };
}

function training(day: string, ratings: Partial<TrainingDetail['ratings'][number]>[], focus: TrainingDetail['appointment']['focus'] = []): TrainingDetail {
  return {
    appointment: {
      type: 'training', appointmentId: `t-${day}`, date: `2026-09-${day}`, ratedCount: 0, hasNotes: false,
      duration: 100, topic: null, focus, participantCount: 0,
    },
    ratings: ratings.map((rating) => ({ ...emptyTrainingRating(ANNA), ...rating })),
  };
}

const present = { attendance: 'present', counts: true } as const;
const unexcused = { attendance: 'unexcused', counts: false } as const;

// Von Hand nachgerechnet (4.4).
const details = [
  match('01', [3, 1], [
    { participation: 'starting', counts: true, grade: 2, fairness: 1, attributes: { effort: 4 }, goals: 2, cards: ['yellow'] },
    { playerId: BEN, participation: 'substitute', counts: true, grade: 3, saves: 5 },
  ]),
  training('02', [{ ...present, grade: 1.5 }, { ...unexcused, playerId: BEN }], ['technique', 'tactics']),
  training('03', [unexcused, { ...unexcused, playerId: BEN }], ['technique']),
  match('04', null, [{ participation: 'substitute', counts: true, grade: 3, goals: 1, assists: 1 }, { playerId: BEN, participation: 'absent' }]),
  training('05', []),
];

describe('Auswertung', () => {
  const { teamBalance, trainingBalance, players } = calculateStatistics(details, [ANNA, BEN]);

  it('berechnet die Teambilanz und weist Spiele ohne Ergebnis aus', () => {
    assert.deepEqual(teamBalance, {
      matches: 2, wins: 1, draws: 0, losses: 0, withoutResult: 1,
      goalsFor: 3, goalsAgainst: 1, goalDifference: 2, grade: { value: 8 / 3, count: 3 },
    });
  });

  it('mittelt Teilnehmer über alle Trainings mit erfasster Anwesenheit, auch wenn alle fehlten', () => {
    assert.equal(trainingBalance.units, 3);
    assert.equal(trainingBalance.totalHours, 5);
    assert.equal(trainingBalance.participationPercent, 25);
    assert.equal(trainingBalance.averageParticipants, 0.5);
    assert.equal(trainingBalance.averageUnexcused, 1.5);
    assert.deepEqual(trainingBalance.grade, { value: 1.5, count: 1 });
    assert.equal(trainingBalance.focus.technique, 2);
    assert.equal(trainingBalance.focus.fitness, 0);
    assert.deepEqual(trainingBalance.timeline.map((entry) => entry.participationPercent), [50, 0, null]);
  });

  it('berechnet die Werte je Spieler', () => {
    const [anna, ben] = players;
    assert.ok(anna && ben);
    const { attributes, ...matchValues } = anna.match;
    assert.deepEqual(matchValues, {
      appearances: 2, starts: 1, goals: 3, assists: 1, saves: 0, yellow: 1, yellowRed: 0, red: 0,
      grade: { value: 2.5, count: 2 }, fairness: { value: 1, count: 1 },
    });
    assert.deepEqual(attributes.effort, { value: 4, count: 1 });
    assert.deepEqual(attributes.duels, { value: null, count: 0 });
    assert.equal(anna.training.participationPercent, 50);
    assert.deepEqual(anna.appointments.map((entry) => entry.date), ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04']);
    assert.equal(ben.match.appearances, 1);
    assert.equal(ben.training.unexcused, 2);
  });

  it('berücksichtigt nur Termine im Zeitraum, Grenzen eingeschlossen', () => {
    const period = calculateStatistics(details, [ANNA], { from: '2026-09-02', to: '2026-09-04' });
    assert.equal(period.teamBalance.matches, 1);
    assert.equal(period.trainingBalance.units, 2);
  });
});
