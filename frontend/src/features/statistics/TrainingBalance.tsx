import { Link } from 'react-router';
import type { StatisticsResponse } from '../../api/types.ts';
import { formatAverage, formatDecimal, formatPercent, formatShortDate, fullName } from '../../lib/format.ts';
import { FOCUS_AREAS, keysOf } from '../../lib/labels.ts';
import type { PlayerStatistics } from '../../lib/rankings.ts';
import { BarChart, dateScale, Fact, Facts, LineChart } from '../../ui/charts.tsx';
import { type Column, SortableTable } from '../../ui/SortableTable.tsx';
import { Empty } from '../../ui/View.tsx';

const COLUMNS: readonly [Column<PlayerStatistics>, ...Column<PlayerStatistics>[]] = [
  { key: 'name', label: 'Spieler', value: ({ lastName, firstName }) => `${lastName} ${firstName}`.trim(), ascending: true },
  {
    key: 'participation',
    label: 'Beteiligung',
    value: ({ training }) => training.participationPercent,
    show: ({ training }) => formatPercent(training.participationPercent),
  },
  { key: 'present', label: 'Anwesend', value: ({ training }) => training.present },
  { key: 'late', label: 'Verspätet', value: ({ training }) => training.late },
  { key: 'excused', label: 'Entschuldigt', value: ({ training }) => training.excused },
  { key: 'unexcused', label: 'Unentschuldigt', value: ({ training }) => training.unexcused },
  { key: 'grade', label: 'Ø-Note', value: ({ training }) => training.grade.value, show: ({ training }) => formatAverage(training.grade), ascending: true },
  {
    key: 'fairness',
    label: 'Ø-Fairness',
    value: ({ training }) => training.fairness.value,
    show: ({ training }) => formatAverage(training.fairness),
    ascending: true,
  },
];

/** Erster und letzter Tag reichen als Beschriftung; dazwischen wird es auf dem Handy zu eng. */
export function edgeLabels(dates: readonly string[], scale: (date: string) => number) {
  const [first, last] = [dates[0], dates.at(-1)];
  if (first === undefined || last === undefined) return [];
  return [...new Set([first, last])].map((date) => ({ x: scale(date), label: formatShortDate(date) }));
}

export function TrainingBalance({ balance, players }: { balance: StatisticsResponse['trainingBalance']; players: readonly PlayerStatistics[] }) {
  if (balance.units === 0) {
    return (
      <Empty title="Keine Trainings im Zeitraum">
        <p>Die Trainingsbilanz entsteht aus den Anwesenheiten und Noten der Trainings.</p>
      </Empty>
    );
  }
  const dates = balance.timeline.map(({ date }) => date);
  const scale = dateScale(dates);
  const xLabels = edgeLabels(dates, scale);

  return (
    <>
      <section className="panel">
        <h2>Trainingsbilanz</h2>
        <Facts>
          <Fact label="Einheiten" value={balance.units} />
          <Fact label="Stunden insgesamt" value={formatDecimal(balance.totalHours)} />
          <Fact label="Beteiligung" value={formatPercent(balance.participationPercent)} />
          <Fact label="Ø-Teilnehmer" value={formatDecimal(balance.averageParticipants)} />
          <Fact label="Ø-Unentschuldigt" value={formatDecimal(balance.averageUnexcused)} />
          <Fact label="Ø-Trainingsnote" value={formatAverage(balance.grade)} />
        </Facts>
      </section>
      <div className="chart-grid">
        <section className="panel">
          <LineChart
            title="Trainingsbeteiligung"
            yMin={0}
            yMax={100}
            yTicks={[0, 25, 50, 75, 100]}
            formatY={(value) => `${value} %`}
            xLabels={xLabels}
            series={[
              {
                name: 'Beteiligung',
                tone: 'first',
                points: balance.timeline.flatMap(({ trainingId, date, participationPercent: percent }) =>
                  percent === null ? [] : [{ key: trainingId, x: scale(date), y: percent, label: `${formatShortDate(date)}: ${percent} %` }],
                ),
              },
            ]}
          />
        </section>
        <section className="panel">
          <LineChart
            title="Trainingsnote"
            yMin={1}
            yMax={6}
            yTicks={[1, 2, 3, 4, 5, 6]}
            inverted
            formatY={String}
            xLabels={xLabels}
            series={[
              {
                name: 'Ø-Note',
                tone: 'first',
                points: balance.timeline.flatMap(({ trainingId, date, grade }) =>
                  grade.value === null ? [] : [{ key: trainingId, x: scale(date), y: grade.value, label: `${formatShortDate(date)}: ${formatAverage(grade)}` }],
                ),
              },
            ]}
          />
        </section>
        <section className="panel">
          <BarChart title="Trainingsschwerpunkte" bars={keysOf(FOCUS_AREAS).map((area) => ({ label: FOCUS_AREAS[area], value: balance.focus[area] }))} />
        </section>
      </div>
      <section className="panel">
        <h2>Spieler im Training</h2>
        <SortableTable
          caption="Spieler im Training"
          columns={COLUMNS}
          rows={players}
          rowKey={({ playerId }) => playerId}
          initial={{ key: 'participation', ascending: false }}
          rowHeader={(player) => <Link to={`/auswertungen/spieler/${player.playerId}`}>{fullName(player)}</Link>}
        />
      </section>
    </>
  );
}
