import type { Attendance, FocusArea, Participation, Position, StrongFoot } from '../src/api/types.ts';
import { type Api, dataForm } from './backend.ts';

type DemoPlayer = [firstName: string, lastName: string, birthDate: string, foot: StrongFoot | null, shirtNumber: number, position: Position | null];

const PLAYERS: readonly DemoPlayer[] = [
  ['Jonas', 'Albers', '2014-02-11', 'right', 1, 'TW'],
  ['Mika', 'Behrens', '2014-08-23', 'left', 22, 'TW'],
  ['Emil', 'Carstens', '2014-05-02', 'right', 2, 'AB'],
  ['Noah', 'Dierks', '2014-11-19', 'right', 3, 'AB'],
  ['Finn', 'Ehlers', '2015-01-07', 'left', 4, 'AB'],
  ['Ben', 'Friedrichs', '2014-03-30', 'both', 5, 'AB'],
  ['Luca', 'Gerdes', '2014-09-14', 'right', 6, 'MF'],
  ['Paul', 'Hinrichs', '2014-12-01', 'right', 8, 'MF'],
  ['Theo', 'Iversen', '2014-06-26', 'left', 10, 'MF'],
  ['Oskar', 'Jessen', '2015-03-18', 'right', 14, 'MF'],
  ['Matteo', 'Kröger', '2014-07-05', 'right', 9, 'ST'],
  ['Leo', 'Lüders', '2014-10-28', 'left', 11, 'ST'],
  ['Anton', 'Matthiesen', '2015-02-22', 'both', 10, 'AR'],
  ['Jakob', 'Nissen', '2014-04-09', null, 17, null],
];

const OPPONENTS = [
  ['TSV Beispielstedt', 'home', 3, 1],
  ['SV Musterdorf', 'away', 1, 1],
  ['FC Probeheim', 'home', 4, 0],
  ['SG Testmoor', 'away', 1, 2],
  ['VfL Demoburg', 'home', 2, 0],
] as const;

const TOPICS: readonly [string, FocusArea[]][] = [
  ['Passspiel unter Druck', ['technique', 'smallSidedGames']],
  ['Pressing im Mittelfeld', ['tactics']],
  ['Abschluss aus der Drehung', ['shooting', 'technique']],
  ['Sprint und Ausdauer', ['fitness', 'athletics']],
  ['Ecken und Freistöße', ['setPieces']],
];

/** Fester Ablauf statt Zufall: Demo und Tests sehen bei jedem Start dieselben Werte. */
function sequence(seed: number): (max: number) => number {
  let state = seed;
  return (max) => {
    state = (state * 48271) % 2147483647;
    return state % max;
  };
}

function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

/** Legt eine kleine Saison an: zwei Teams, Kader, Spieltage und Trainings mit Bewertungen. */
export async function createSeason(api: Api): Promise<void> {
  const next = sequence(1926);
  await api('POST', '/teams', dataForm({ name: 'E1-Junioren', season: '2025_26', tier: 'Kreisklasse' }));
  const { teamId } = await api<{ teamId: number }>(
    'POST',
    '/teams',
    dataForm({ name: 'D1-Junioren', season: '2026_27', tier: 'Kreisliga', coaches: 'Max Muster, Erika Beispiel' }),
  );

  const playerIds: string[] = [];
  for (const [firstName, lastName, birthDate, strongFoot, shirtNumber, position] of PLAYERS) {
    const created = await api<{ playerId: string }>(
      'POST',
      `/teams/${teamId}/squad/player`,
      dataForm({ firstName, lastName, birthDate, strongFoot, shirtNumber, position }),
    );
    playerIds.push(created.playerId);
  }

  const rate = async (path: string, field: string, value: unknown, previous: unknown = null) => {
    await api('PATCH', path, { field, value, previous });
  };
  const performance = async (path: string) => {
    await rate(path, 'grade', 1.5 + next(6) / 2);
    await rate(path, 'fairness', 1 + next(3));
    for (const attribute of ['effort', 'technique', 'gameIntelligence', 'duels', 'teamSpirit']) {
      await rate(path, `attributes.${attribute}`, 2 + next(4));
    }
  };

  for (const [index, [opponent, venue, goalsFor, goalsAgainst]] of OPPONENTS.entries()) {
    const { matchId } = await api<{ matchId: string }>('POST', `/teams/${teamId}/matches`, {
      date: daysAgo(66 - index * 14),
      matchday: index + 1,
      opponent,
      venue,
      competition: index === 2 ? 'cup' : 'league',
      result: { goalsFor, goalsAgainst },
      notes: index === 4 ? 'Starke zweite Halbzeit.\nNächstes Mal früher warm machen.' : null,
    });
    let goals = goalsFor as number;
    for (const [number, playerId] of playerIds.entries()) {
      const path = `/teams/${teamId}/matches/${matchId}/ratings/${playerId}`;
      const participation: Participation = number === 1 || next(9) === 0 ? 'absent' : number > 9 ? 'substitute' : 'starting';
      await rate(path, 'participation', participation);
      if (participation === 'absent') continue;
      await performance(path);
      if (number > 6 && goals > 0) {
        const scored = 1 + next(Math.min(2, goals));
        goals -= scored;
        await rate(path, 'goals', scored, 0);
      }
      if (number > 4 && next(4) === 0) await rate(path, 'assists', 1, 0);
      if (number === 0) await rate(path, 'saves', 2 + next(5), 0);
      if (number > 2 && next(12) === 0) await rate(path, 'cards.yellow', true, false);
    }
  }

  for (const [index, [topic, focus]] of [...TOPICS, ...TOPICS].entries()) {
    const { trainingId } = await api<{ trainingId: string }>('POST', `/teams/${teamId}/trainings`, {
      date: daysAgo(70 - index * 7),
      duration: index % 3 === 0 ? 75 : 90,
      topic,
      focus,
    });
    for (const [number, playerId] of playerIds.entries()) {
      const path = `/teams/${teamId}/trainings/${trainingId}/ratings/${playerId}`;
      const roll = (next(20) + number) % 20;
      const attendance: Attendance = roll < 14 ? 'present' : roll < 16 ? 'late' : roll < 19 ? 'excused' : 'unexcused';
      await rate(path, 'attendance', attendance);
      if (attendance === 'present' || attendance === 'late') await performance(path);
    }
  }
  // Ein Spieler pausiert; seine Werte bleiben in den Teamwerten.
  await rate(`/teams/${teamId}/squad/${playerIds[13] ?? ''}`, 'active', false, true);
}
