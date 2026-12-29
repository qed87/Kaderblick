import type { MatchSummary, TrainingSummary } from '../../api/types.ts';
import { COMPETITIONS, FOCUS_AREAS, VENUES } from '../../lib/labels.ts';

const OUTCOMES = { win: 'Sieg', draw: 'Unentschieden', loss: 'Niederlage' };

export function Result({ match }: { match: MatchSummary }) {
  const score = match.goalsFor === null || match.goalsAgainst === null ? '–:–' : `${match.goalsFor}:${match.goalsAgainst}`;
  return (
    <span className={`result ${match.outcome ?? 'open'}`} title={match.outcome ? OUTCOMES[match.outcome] : 'ohne Ergebnis'}>
      {score}
      {match.outcome && <span className="visually-hidden"> {OUTCOMES[match.outcome]}</span>}
    </span>
  );
}

/** Ohne Gegner heißt der Eintrag „Spieltag“ (4.3.1). */
export const matchTitle = (match: Pick<MatchSummary, 'opponent'>): string => match.opponent ?? 'Spieltag';
export const trainingTitle = (training: Pick<TrainingSummary, 'topic'>): string => training.topic ?? 'Training';

export function matchFacts(match: MatchSummary): string {
  return [
    match.matchday !== null && `${match.matchday}. Spieltag`,
    match.competition && COMPETITIONS[match.competition],
    match.venue && VENUES[match.venue],
  ]
    .filter(Boolean)
    .join(' · ');
}

export function trainingFacts(training: TrainingSummary): string {
  return [`${training.duration} min`, ...training.focus.map((area) => FOCUS_AREAS[area])].join(' · ');
}
