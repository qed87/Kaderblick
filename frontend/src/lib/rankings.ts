import type { StatisticsResponse } from '../api/types.ts';
import { formatAverage, formatPercent } from './format.ts';
import { byName } from './squad.ts';

export type PlayerStatistics = StatisticsResponse['players'][number];
export type Ranked = { rank: number; player: PlayerStatistics; value: number; label: string };

export type Ranking = {
  key: string;
  title: string;
  /** `null` heißt ohne Grundlage; solche Spieler erscheinen nicht. */
  value: (player: PlayerStatistics) => number | null;
  label: (player: PlayerStatistics) => string;
  /** Bei Schulnoten ist der kleinste Wert der beste. */
  lowestFirst?: true;
};

const positive = (value: number | null): number | null => (value === 0 ? null : value);

export const SCORERS: Ranking = {
  key: 'goals',
  title: 'Torschützen',
  value: ({ match }) => positive(match.goals),
  label: ({ match }) => String(match.goals),
};
export const ASSISTS: Ranking = {
  key: 'assists',
  title: 'Vorlagengeber',
  value: ({ match }) => positive(match.assists),
  label: ({ match }) => String(match.assists),
};
export const PARTICIPATION: Ranking = {
  key: 'participation',
  title: 'Trainingsbeteiligung',
  value: ({ training }) => positive(training.participationPercent),
  label: ({ training }) => formatPercent(training.participationPercent),
};

/** Die Ranglisten aus 4.4.5 in ihrer Reihenfolge. */
export const RANKINGS: readonly Ranking[] = [
  SCORERS,
  ASSISTS,
  {
    key: 'points',
    title: 'Scorer',
    value: ({ match }) => positive(match.goals + match.assists),
    label: ({ match }) => `${match.goals + match.assists} (${match.goals} + ${match.assists})`,
  },
  {
    key: 'matchGrade',
    title: 'Ø-Spielnote',
    value: ({ match }) => match.grade.value,
    label: ({ match }) => formatAverage(match.grade),
    lowestFirst: true,
  },
  {
    key: 'trainingGrade',
    title: 'Ø-Trainingsnote',
    value: ({ training }) => training.grade.value,
    label: ({ training }) => formatAverage(training.grade),
    lowestFirst: true,
  },
  {
    key: 'fairness',
    title: 'Ø-Fairness (Spiel)',
    value: ({ match }) => match.fairness.value,
    label: ({ match }) => formatAverage(match.fairness),
    lowestFirst: true,
  },
  PARTICIPATION,
];

/** Gleiche Werte ergeben den gleichen Platz, danach wird übersprungen: 1, 2, 2, 4 (4.4.5). */
export function rank(ranking: Ranking, players: readonly PlayerStatistics[]): Ranked[] {
  const direction = ranking.lowestFirst ? 1 : -1;
  const entries = players
    .flatMap((player) => {
      const value = ranking.value(player);
      return value === null ? [] : [{ player, value, label: ranking.label(player) }];
    })
    .sort((a, b) => direction * (a.value - b.value) || byName(a.player, b.player));
  return entries.map((entry) => ({ ...entry, rank: entries.findIndex(({ value }) => value === entry.value) + 1 }));
}

const MAX_TOP_NAMES = 5;

/** Plätze 1 bis 3 der Saisonbilanz, höchstens fünf Namen; ohne Spieler mit gelöschtem Profil (4.5.4). */
export function topThree(ranking: Ranking, players: readonly PlayerStatistics[]): { entries: Ranked[]; more: boolean } {
  const top = rank(
    ranking,
    players.filter((player) => player.profileStatus !== 'deleted'),
  ).filter((entry) => entry.rank <= 3);
  return { entries: top.slice(0, MAX_TOP_NAMES), more: top.length > MAX_TOP_NAMES };
}
