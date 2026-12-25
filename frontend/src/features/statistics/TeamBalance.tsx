import type { StatisticsResponse } from '../../api/types.ts';
import { formatAverage } from '../../lib/format.ts';
import { Fact, Facts } from '../../ui/charts.tsx';
import { Empty } from '../../ui/View.tsx';

export function TeamBalance({ balance }: { balance: StatisticsResponse['teamBalance'] }) {
  if (balance.matches === 0) {
    return (
      <Empty title="Keine Spieltage im Zeitraum">
        <p>Die Teambilanz entsteht aus den Ergebnissen der Spieltage.</p>
      </Empty>
    );
  }
  const decided = [
    { key: 'win', label: 'Siege', value: balance.wins },
    { key: 'draw', label: 'Unentschieden', value: balance.draws },
    { key: 'loss', label: 'Niederlagen', value: balance.losses },
  ];
  return (
    <section className="panel">
      <h2>Teambilanz</h2>
      <div className="record">
        {decided.map(({ key, label, value }) => (
          <div key={key} className={key}>
            <strong>{value}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>
      <Facts>
        <Fact label="Spiele" value={balance.matches} note={balance.withoutResult > 0 ? `${balance.withoutResult} ohne Ergebnis` : undefined} />
        <Fact label="Tore" value={balance.goalsFor} />
        <Fact label="Gegentore" value={balance.goalsAgainst} />
        <Fact label="Tordifferenz" value={balance.goalDifference > 0 ? `+${balance.goalDifference}` : balance.goalDifference} />
        <Fact label="Ø-Spielnote" value={formatAverage(balance.grade)} />
      </Facts>
    </section>
  );
}
