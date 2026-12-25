import { Link, useNavigate } from 'react-router';
import type { Average } from '../../api/types.ts';
import { formatAverage, formatDay, formatGrade, formatPercent, formatShortDate, fullName } from '../../lib/format.ts';
import { ATTENDANCES, ATTRIBUTES, ATTRIBUTES_SHORT, keysOf, PARTICIPATIONS, POSITIONS } from '../../lib/labels.ts';
import type { PlayerStatistics } from '../../lib/rankings.ts';
import { dateScale, Fact, Facts, LineChart, RadarChart } from '../../ui/charts.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { PlayerPhoto } from '../../ui/images.tsx';
import { edgeLabels } from './TrainingBalance.tsx';

type Values = { grade: Average; fairness: Average; attributes: Record<keyof typeof ATTRIBUTES, Average> };

function AverageFacts({ values }: { values: Values }) {
  return (
    <>
      <Fact label="Ø-Note" value={formatAverage(values.grade)} />
      <Fact label="Ø-Fairness" value={formatAverage(values.fairness)} />
      {keysOf(ATTRIBUTES).map((attribute) => (
        <Fact key={attribute} label={`★ ${ATTRIBUTES_SHORT[attribute]}`} value={formatAverage(values.attributes[attribute])} />
      ))}
    </>
  );
}

function GradeHistory({ player }: { player: PlayerStatistics }) {
  const graded = player.appointments.flatMap((appointment) => (appointment.grade === null ? [] : [{ ...appointment, grade: appointment.grade }]));
  if (graded.length === 0) return <p className="none">Noch keine Noten im Zeitraum.</p>;
  const dates = graded.map(({ date }) => date);
  const scale = dateScale(dates);
  const points = (type: 'match' | 'training') =>
    graded
      .filter((appointment) => appointment.type === type)
      .map(({ appointmentId, date, grade }) => ({ key: appointmentId, x: scale(date), y: grade, label: `${formatShortDate(date)}: ${formatGrade(grade)}` }));
  return (
    <LineChart
      title="Notenverlauf"
      yMin={1}
      yMax={6}
      yTicks={[1, 2, 3, 4, 5, 6]}
      inverted
      formatY={String}
      xLabels={edgeLabels(dates, scale)}
      series={[
        { name: 'Spiel', tone: 'first', points: points('match') },
        { name: 'Training', tone: 'second', points: points('training') },
      ]}
    />
  );
}

/** Gestapelter Balken mit den Anteilen aller Trainings mit erfasster Anwesenheit (4.4.6). */
function AttendanceBar({ training }: { training: PlayerStatistics['training'] }) {
  const total = keysOf(ATTENDANCES).reduce((sum, key) => sum + training[key], 0);
  const percent = (count: number) => (total === 0 ? 0 : Math.round((count / total) * 100));
  return (
    <figure className="chart">
      <figcaption>Anwesenheit</figcaption>
      {total > 0 && (
        <div className="stack" aria-hidden="true">
          {keysOf(ATTENDANCES).map((key) => training[key] > 0 && <span key={key} className={key} style={{ flexGrow: training[key] }} />)}
        </div>
      )}
      <dl className="stack-legend">
        {keysOf(ATTENDANCES).map((key) => (
          <div key={key} className={key}>
            <dt>{ATTENDANCES[key]}</dt>
            <dd>
              {training[key]} ({percent(training[key])} %)
            </dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}

export function PlayerDetail({ player }: { player: PlayerStatistics }) {
  const navigate = useNavigate();
  const { match, training } = player;
  const stars = (values: Values) => keysOf(ATTRIBUTES).map((attribute) => values.attributes[attribute].value);
  return (
    <>
      <button type="button" className="back-link" onClick={() => void navigate(-1)}>
        <Icon name="back" />
        Zurück
      </button>
      <header className="player-head">
        <PlayerPhoto player={player} large />
        <div>
          <h2>{fullName(player)}</h2>
          <p className="sub">{[player.position && POSITIONS[player.position], player.active ? 'aktiv' : 'inaktiv'].filter(Boolean).join(' · ')}</p>
        </div>
        <span className="shirt-number big">{player.shirtNumber}</span>
      </header>
      <section className="panel">
        <h3>Spiel</h3>
        <Facts>
          <Fact label="Einsätze" value={match.appearances} note={`${match.starts} Startelf`} />
          <Fact label="Tore" value={match.goals} />
          <Fact label="Vorlagen" value={match.assists} />
          <Fact label="Paraden" value={match.saves} />
          <Fact label="Gelb / Gelb-Rot / Rot" value={`${match.yellow} / ${match.yellowRed} / ${match.red}`} />
          <AverageFacts values={match} />
        </Facts>
      </section>
      <section className="panel">
        <h3>Training</h3>
        <Facts>
          <Fact label="Beteiligung" value={formatPercent(training.participationPercent)} />
          <AverageFacts values={training} />
        </Facts>
        <AttendanceBar training={training} />
      </section>
      <div className="chart-grid">
        <section className="panel">
          <GradeHistory player={player} />
        </section>
        <section className="panel">
          <RadarChart
            title="Eigenschaften (Ø-Sterne)"
            axes={keysOf(ATTRIBUTES).map((attribute) => ATTRIBUTES_SHORT[attribute])}
            max={5}
            areas={[
              { name: 'Spiel', tone: 'first', values: stars(match) },
              { name: 'Training', tone: 'second', values: stars(training) },
            ]}
          />
        </section>
      </div>
      <section className="panel">
        <h3>Termine</h3>
        {player.appointments.length === 0 && <p className="none">Noch keine Bewertung im Zeitraum.</p>}
        <ul className="rows">
          {player.appointments.toReversed().map((appointment) => (
            <li key={appointment.appointmentId}>
              <Link className="row" to={`/termine/${appointment.type === 'match' ? 'spieltage' : 'trainings'}/${appointment.appointmentId}`}>
                <span className="player-text">
                  <span className="date">{formatDay(appointment.date)}</span>
                  <span className="player-name">
                    {appointment.type === 'match' ? (appointment.opponent ?? 'Spieltag') : (appointment.topic ?? 'Training')}
                  </span>
                  <span className="player-meta">
                    {appointment.type === 'match' ? PARTICIPATIONS[appointment.participation] : ATTENDANCES[appointment.attendance]}
                  </span>
                </span>
                <span className="grade">{formatGrade(appointment.grade)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
