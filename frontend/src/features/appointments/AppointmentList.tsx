import { type ReactNode, useEffect, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router';
import { useMatches, useSquad, useTrainings } from '../../api/queries.ts';
import { formatDay } from '../../lib/format.ts';
import { Icon } from '../../ui/Icon.tsx';
import { Empty, Loaded } from '../../ui/View.tsx';
import { type Kind, rememberKind } from './kind.ts';
import { NewMatchDialog } from './MatchDialogs.tsx';
import { matchFacts, matchTitle, Result, trainingFacts, trainingTitle } from './summary.tsx';
import { NewTrainingDialog } from './TrainingDialogs.tsx';

type RowProps = { to: string; date: string; title: string; facts: string; progress: string; hasNotes: boolean; children?: ReactNode };

function AppointmentRow({ to, date, title, facts, progress, hasNotes, children }: RowProps) {
  return (
    <li>
      <Link className="row appointment" to={to}>
        <span className="player-text">
          <span className="date">{formatDay(date)}</span>
          <span className="player-name">
            {title}
            {hasNotes && (
              <span className="note-mark" title="Mit Notiz">
                <Icon name="note" />
                <span className="visually-hidden">mit Notiz</span>
              </span>
            )}
          </span>
          {facts && <span className="player-meta">{facts}</span>}
        </span>
        <span className="row-end">
          {children}
          <span className="player-meta">{progress}</span>
        </span>
      </Link>
    </li>
  );
}

/** Reiter „Termine“ mit den Unterreitern Spieltage und Trainings (4.3). */
export function AppointmentList({ teamId, kind, defaultDuration }: { teamId: number; kind: Kind; defaultDuration: number }) {
  useEffect(() => rememberKind(kind), [kind]);
  return (
    <>
      <h1 className="visually-hidden">Termine</h1>
      <nav className="subtabs" aria-label="Termine">
        <NavLink to="/termine/spieltage">Spieltage</NavLink>
        <NavLink to="/termine/trainings">Trainings</NavLink>
      </nav>
      {kind === 'spieltage' ? <Matches teamId={teamId} /> : <Trainings teamId={teamId} defaultDuration={defaultDuration} />}
    </>
  );
}

/** Anzahl aktiver Spieler für „12 von 16 erfasst“. */
function useActiveCount(teamId: number): number | undefined {
  return useSquad(teamId).data?.filter((player) => player.active).length;
}

/** Inaktive mit Bewertung zählen mit; „17 von 16“ wäre sonst möglich. */
const outOf = (count: number, active: number | undefined): string => (active === undefined ? String(count) : `${count} von ${Math.max(count, active)}`);

function Matches({ teamId }: { teamId: number }) {
  const matches = useMatches(teamId);
  const active = useActiveCount(teamId);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  return (
    <>
      <div className="view-head end">
        <button type="button" className="button primary" onClick={() => setCreating(true)}>
          Spieltag anlegen
        </button>
      </div>
      <Loaded query={matches}>
        {(list) =>
          list.length === 0 ? (
            <Empty title="Noch keine Spieltage">
              <p>Lege den ersten Spieltag an und erfasse danach Einsätze und Noten.</p>
            </Empty>
          ) : (
            <ul className="rows card">
              {list.map((match) => (
                <AppointmentRow
                  key={match.appointmentId}
                  to={`/termine/spieltage/${match.appointmentId}`}
                  date={match.date}
                  title={matchTitle(match)}
                  facts={matchFacts(match)}
                  progress={`${outOf(match.ratedCount, active)} erfasst`}
                  hasNotes={match.hasNotes}
                >
                  <Result match={match} />
                </AppointmentRow>
              ))}
            </ul>
          )
        }
      </Loaded>
      {creating && (
        <NewMatchDialog teamId={teamId} onClose={() => setCreating(false)} onCreated={(id) => void navigate(`/termine/spieltage/${id}`)} />
      )}
    </>
  );
}

function Trainings({ teamId, defaultDuration }: { teamId: number; defaultDuration: number }) {
  const trainings = useTrainings(teamId);
  const active = useActiveCount(teamId);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  return (
    <>
      <div className="view-head end">
        <button type="button" className="button primary" onClick={() => setCreating(true)}>
          Training anlegen
        </button>
      </div>
      <Loaded query={trainings}>
        {(list) =>
          list.length === 0 ? (
            <Empty title="Noch keine Trainings">
              <p>Lege das erste Training an und erfasse danach, wer da war.</p>
            </Empty>
          ) : (
            <ul className="rows card">
              {list.map((training) => (
                <AppointmentRow
                  key={training.appointmentId}
                  to={`/termine/trainings/${training.appointmentId}`}
                  date={training.date}
                  title={trainingTitle(training)}
                  facts={trainingFacts(training)}
                  progress={`${outOf(training.participantCount, active)} anwesend`}
                  hasNotes={training.hasNotes}
                />
              ))}
            </ul>
          )
        }
      </Loaded>
      {creating && (
        <NewTrainingDialog
          teamId={teamId}
          trainings={trainings.data ?? []}
          defaultDuration={defaultDuration}
          onClose={() => setCreating(false)}
          onCreated={(id) => void navigate(`/termine/trainings/${id}`)}
        />
      )}
    </>
  );
}
