import { describe, expect, it } from 'vitest';
import type { SquadPlayer } from '../src/api/types.ts';
import { currentSeason, formatAverage, formatDate, formatPercent, toFilename } from '../src/lib/format.ts';
import { type PlayerStatistics, rank, SCORERS, topThree } from '../src/lib/rankings.ts';
import { duplicateNumbers, groupSquad } from '../src/lib/squad.ts';
import { durationCheck, seasonCheck, shirtNumberCheck } from '../src/lib/validation.ts';
import { sortRows } from '../src/ui/SortableTable.tsx';

function player(lastName: string, changes: Partial<SquadPlayer> = {}): SquadPlayer {
  return {
    playerId: lastName,
    profileStatus: 'ok',
    firstName: 'Test',
    lastName,
    birthDate: null,
    strongFoot: null,
    hasPhoto: false,
    shirtNumber: null,
    position: null,
    active: true,
    ...changes,
  };
}

const scorer = (lastName: string, goals: number, changes: Partial<SquadPlayer> = {}) =>
  ({ ...player(lastName, changes), match: { goals } }) as PlayerStatistics;

describe('Kaderliste', () => {
  it('gruppiert nach Position, dann ohne Position, dann inaktiv, sortiert nach Name', () => {
    const groups = groupSquad([
      player('Zander', { position: 'ST' }),
      player('Öhler', { position: 'ST' }),
      player('Albers', { position: 'TW', active: false }),
      player('Meyer'),
      player('Berg', { position: 'TW' }),
    ]);
    expect(groups.map(({ title, players }) => [title, players.map(({ lastName }) => lastName)])).toEqual([
      ['Torwart', ['Berg']],
      ['Sturm', ['Öhler', 'Zander']],
      ['Ohne Position', ['Meyer']],
      ['Inaktiv', ['Albers']],
    ]);
  });

  it('erkennt doppelte Rückennummern, nicht aber mehrere Spieler ohne Nummer', () => {
    expect(duplicateNumbers([player('A', { shirtNumber: 7 }), player('B', { shirtNumber: 7 }), player('C'), player('D')])).toEqual(new Set([7]));
  });
});

describe('Ranglisten', () => {
  it('vergibt bei gleichen Werten den gleichen Platz und überspringt danach', () => {
    const ranked = rank(SCORERS, [scorer('D', 1), scorer('B', 3), scorer('A', 5), scorer('C', 3), scorer('E', 0)]);
    expect(ranked.map((entry) => [entry.rank, entry.player.lastName])).toEqual([[1, 'A'], [2, 'B'], [2, 'C'], [4, 'D']]);
  });

  it('zeigt in der Saisonbilanz höchstens fünf Namen und keine gelöschten Spieler', () => {
    const tied = ['A', 'B', 'C', 'D', 'E', 'F'].map((name) => scorer(name, 2));
    const top = topThree(SCORERS, [scorer('Gelöschter Spieler', 9, { profileStatus: 'deleted' }), ...tied]);
    expect(top.entries.map((entry) => entry.player.lastName)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(top.more).toBe(true);
  });
});

describe('Anzeige', () => {
  it('zeigt Durchschnitte mit einer Nachkommastelle und der Anzahl, ohne Grundlage einen Strich', () => {
    expect(formatAverage({ value: 2.333, count: 7 })).toBe('2,3 (7)');
    expect(formatAverage({ value: null, count: 0 })).toBe('–');
    expect(formatPercent(null)).toBe('–');
  });

  it('verschiebt ein Datum nicht durch die Zeitzone', () => {
    expect(formatDate('2026-09-12')).toBe('12.09.2026');
  });

  it('wechselt die Saison am 1. Juli', () => {
    expect(currentSeason(new Date(2026, 5, 30))).toBe('2025_26');
    expect(currentSeason(new Date(2026, 6, 1))).toBe('2026_27');
    expect(currentSeason(new Date(2099, 11, 1))).toBe('2099_00');
  });

  it('ersetzt in Dateinamen unzulässige Zeichen', () => {
    expect(toFilename('D1/D2 "Mix"')).toBe('D1_D2__Mix_');
  });
});

describe('Prüfungen am Feld', () => {
  it.each(['2026_27', '2026/27', '2099_00'])('nimmt die Saison %s an', (season) => expect(seasonCheck(season)).toBeNull());
  it.each(['2026', '2026_28', '26_27', ''])('lehnt die Saison „%s“ ab', (season) => expect(seasonCheck(season)).not.toBeNull());

  it('lässt die Rückennummer leer, die Dauer nicht', () => {
    expect(shirtNumberCheck('')).toBeNull();
    expect(shirtNumberCheck('100')).not.toBeNull();
    expect(shirtNumberCheck('7,5')).not.toBeNull();
    expect(durationCheck('')).not.toBeNull();
  });
});

it('sortiert Werte ohne Grundlage in beide Richtungen ans Ende', () => {
  const column = { key: 'grade', label: 'Note', value: (row: { grade: number | null }) => row.grade };
  const rows = [{ grade: null }, { grade: 3 }, { grade: 1 }];
  expect(sortRows(rows, column, true).map(({ grade }) => grade)).toEqual([1, 3, null]);
  expect(sortRows(rows, column, false).map(({ grade }) => grade)).toEqual([3, 1, null]);
});
