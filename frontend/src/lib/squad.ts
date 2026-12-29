import type { Position, SquadPlayer } from '../api/types.ts';
import { keysOf, POSITIONS } from './labels.ts';

type Named = Pick<SquadPlayer, 'firstName' | 'lastName'>;

/** Nach Name, dann Vorname; ohne Nachnamen steht ein Spieler unter seinem Vornamen (4.2). */
export function byName(a: Named, b: Named): number {
  return (a.lastName || a.firstName).localeCompare(b.lastName || b.firstName, 'de') || a.firstName.localeCompare(b.firstName, 'de');
}

export type SquadGroup<P> = { key: Position | 'none' | 'inactive'; title: string; players: P[] };

/** Gruppen der Kaderliste und der Bewertungsansicht: nach Position, dann ohne Position, dann inaktiv (4.2). */
export function groupSquad<P extends SquadPlayer>(players: readonly P[]): SquadGroup<P>[] {
  const active = players.filter((player) => player.active);
  const groups: SquadGroup<P>[] = [
    ...keysOf(POSITIONS).map((position) => ({
      key: position,
      title: POSITIONS[position],
      players: active.filter((player) => player.position === position),
    })),
    { key: 'none', title: 'Ohne Position', players: active.filter((player) => player.position === null) },
    { key: 'inactive', title: 'Inaktiv', players: players.filter((player) => !player.active) },
  ];
  return groups
    .filter((group) => group.players.length > 0)
    .map((group) => ({ ...group, players: group.players.toSorted(byName) }));
}

/** Rückennummern, die mehr als ein Spieler trägt; erlaubt, aber mit Hinweis (Abschnitt 3). */
export function duplicateNumbers(players: readonly SquadPlayer[]): Set<number> {
  const numbers = players.flatMap(({ shirtNumber }) => (shirtNumber === null ? [] : [shirtNumber]));
  return new Set(numbers.filter((number, index) => numbers.indexOf(number) !== index));
}
