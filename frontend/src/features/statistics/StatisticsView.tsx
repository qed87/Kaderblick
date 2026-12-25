import { Navigate, NavLink, Route, Routes, useParams } from 'react-router';
import { useState } from 'react';
import { useStatistics } from '../../api/queries.ts';
import type { StatisticsResponse } from '../../api/types.ts';
import { byName } from '../../lib/squad.ts';
import { Switch } from '../../ui/fields.tsx';
import { Empty, Loaded } from '../../ui/View.tsx';
import { PlayerDetail } from './PlayerDetail.tsx';
import { PlayerTable } from './PlayerTable.tsx';
import { Rankings } from './Rankings.tsx';
import { TeamBalance } from './TeamBalance.tsx';
import { TrainingBalance } from './TrainingBalance.tsx';

function PlayerRoute({ statistics }: { statistics: StatisticsResponse }) {
  const { playerId } = useParams();
  const player = statistics.players.find((candidate) => candidate.playerId === playerId);
  if (!player) {
    return (
      <Empty title="Spieler nicht im Kader">
        <p>Der Spieler wurde inzwischen aus dem Kader entfernt.</p>
      </Empty>
    );
  }
  return <PlayerDetail player={player} />;
}

const VIEWS = [
  { to: 'teambilanz', label: 'Teambilanz' },
  { to: 'trainingsbilanz', label: 'Trainingsbilanz' },
  { to: 'spieler', label: 'Spielertabelle' },
  { to: 'ranglisten', label: 'Ranglisten' },
];

/** Reiter „Auswertungen“ (4.4). Die Filter bleiben beim Wechsel zwischen den Ansichten erhalten. */
export function StatisticsView({ teamId }: { teamId: number }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [hideInactive, setHideInactive] = useState(true);
  const reversed = from !== '' && to !== '' && from > to;
  const query = useStatistics(teamId, from, to);

  return (
    <>
      <h1 className="visually-hidden">Auswertungen</h1>
      <nav className="subtabs" aria-label="Auswertungen">
        {VIEWS.map((view) => (
          <NavLink key={view.to} to={`/auswertungen/${view.to}`}>
            {view.label}
          </NavLink>
        ))}
      </nav>
      <div className="filters">
        <label>
          Von
          <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} aria-invalid={reversed} />
        </label>
        <label>
          Bis
          <input type="date" value={to} onChange={(event) => setTo(event.target.value)} aria-invalid={reversed} />
        </label>
        <span className="filter-switch">
          <Switch label="Inaktive ausblenden" checked={hideInactive} onChange={setHideInactive} />
          Inaktive ausblenden
        </span>
        {reversed && (
          <p className="field-error" role="alert">
            Von darf nicht später als Bis sein.
          </p>
        )}
      </div>
      {!reversed && (
        <Loaded query={query}>
          {(statistics) => {
            const players = statistics.players.filter((player) => player.active || !hideInactive).toSorted(byName);
            return (
              <Routes>
                <Route path="teambilanz" element={<TeamBalance balance={statistics.teamBalance} />} />
                <Route path="trainingsbilanz" element={<TrainingBalance balance={statistics.trainingBalance} players={players} />} />
                <Route path="spieler" element={<PlayerTable players={players} />} />
                <Route path="ranglisten" element={<Rankings players={players} />} />
                <Route path="spieler/:playerId" element={<PlayerRoute statistics={statistics} />} />
                <Route path="*" element={<Navigate to="/auswertungen/teambilanz" replace />} />
              </Routes>
            );
          }}
        </Loaded>
      )}
    </>
  );
}
