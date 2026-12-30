import { useState } from 'react';
import { Link } from 'react-router';
import type { Average } from '../../api/types.ts';
import { formatAverage, formatPercent, fullName } from '../../lib/format.ts';
import { ATTRIBUTES_SHORT, keysOf } from '../../lib/labels.ts';
import type { PlayerStatistics } from '../../lib/rankings.ts';
import { Choice } from '../../ui/fields.tsx';
import { type Column, SortableTable } from '../../ui/SortableTable.tsx';
import { Empty } from '../../ui/View.tsx';

type Group = 'match' | 'training';
type PlayerColumn = Column<PlayerStatistics>;

const NAME: PlayerColumn = { key: 'name', label: 'Spieler', value: ({ lastName, firstName }) => `${lastName} ${firstName}`.trim(), ascending: true };

function averageColumn(key: string, label: string, average: (player: PlayerStatistics) => Average, ascending: boolean): PlayerColumn {
  return { key, label, value: (player) => average(player).value, show: (player) => formatAverage(average(player)), ascending };
}

/** Noten: 1 ist die beste, Sterne: 5 sind die besten. */
const averageColumns = (group: Group): PlayerColumn[] => [
  averageColumn('grade', 'Ø-Note', (player) => player[group].grade, true),
  averageColumn('fairness', 'Ø-Fairness', (player) => player[group].fairness, true),
  ...keysOf(ATTRIBUTES_SHORT).map((attribute) =>
    averageColumn(attribute, `★ ${ATTRIBUTES_SHORT[attribute]}`, (player) => player[group].attributes[attribute], false),
  ),
];

const COLUMNS: Record<Group, readonly [PlayerColumn, ...PlayerColumn[]]> = {
  match: [
    NAME,
    { key: 'appearances', label: 'Einsätze', value: ({ match }) => match.appearances },
    { key: 'starts', label: 'Startelf', value: ({ match }) => match.starts },
    { key: 'goals', label: 'Tore', value: ({ match }) => match.goals },
    { key: 'assists', label: 'Vorlagen', value: ({ match }) => match.assists },
    { key: 'saves', label: 'Paraden', value: ({ match }) => match.saves },
    { key: 'yellow', label: 'Gelb', value: ({ match }) => match.yellow },
    { key: 'yellowRed', label: 'Gelb-Rot', value: ({ match }) => match.yellowRed },
    { key: 'red', label: 'Rot', value: ({ match }) => match.red },
    ...averageColumns('match'),
  ],
  training: [
    NAME,
    {
      key: 'participation',
      label: 'Beteiligung',
      value: ({ training }) => training.participationPercent,
      show: ({ training }) => formatPercent(training.participationPercent),
    },
    ...averageColumns('training'),
  ],
};

/** Spielertabelle mit den Spaltengruppen Spiel und Training (4.4.4). */
export function PlayerTable({ players }: { players: readonly PlayerStatistics[] }) {
  const [group, setGroup] = useState<Group>('match');
  if (players.length === 0) return <Empty title="Keine Spieler im Kader" />;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Spielertabelle</h2>
        <Choice name="Werte aus" labels={{ match: 'Spiel', training: 'Training' }} value={group} onChange={(value) => value && setGroup(value)} />
      </div>
      <SortableTable
        key={group}
        caption={`Spielertabelle ${group === 'match' ? 'Spiel' : 'Training'}`}
        columns={COLUMNS[group]}
        rows={players}
        rowKey={({ playerId }) => playerId}
        initial={{ key: 'name', ascending: true }}
        rowHeader={(player) => (
          <Link to={`/auswertungen/spieler/${player.playerId}`}>
            <span className="table-number">{player.shirtNumber}</span>
            {fullName(player)}
          </Link>
        )}
      />
    </section>
  );
}
