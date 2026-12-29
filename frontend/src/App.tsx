import { useEffect } from 'react';
import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router';
import { chosenTeam } from './activeTeam.ts';
import { connection, forgetResponses, session } from './api/client.ts';
import { queryClient, useSettings, useTeam } from './api/queries.ts';
import type { Settings, Theme } from './api/types.ts';
import { AppointmentList } from './features/appointments/AppointmentList.tsx';
import { MatchView, TrainingView } from './features/appointments/AppointmentView.tsx';
import { rememberedKind } from './features/appointments/kind.ts';
import { Login } from './features/login/Login.tsx';
import { SettingsView } from './features/settings/SettingsView.tsx';
import { SquadView } from './features/squad/SquadView.tsx';
import { StatisticsView } from './features/statistics/StatisticsView.tsx';
import { NewTeamDialog } from './features/team/NewTeamDialog.tsx';
import { TeamView } from './features/team/TeamView.tsx';
import { formatSeason } from './lib/format.ts';
import { useStore } from './lib/store.ts';
import { Icon, type IconName } from './ui/Icon.tsx';
import { Crest } from './ui/images.tsx';
import { toast, toasts } from './ui/toast.ts';
import { Loaded } from './ui/View.tsx';

function useTheme(theme: Theme): void {
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    return () => {
      // Die Anmeldeseite nutzt immer das Farbschema des Systems (4.6).
      document.documentElement.dataset.theme = 'system';
    };
  }, [theme]);
}

const TABS: readonly { to: string; label: string; icon: IconName }[] = [
  { to: '/kader', label: 'Kader', icon: 'squad' },
  { to: '/termine', label: 'Termine', icon: 'calendar' },
  { to: '/auswertungen', label: 'Auswertungen', icon: 'chart' },
  { to: '/team', label: 'Team', icon: 'shield' },
  { to: '/einstellungen', label: 'Einstellungen', icon: 'settings' },
];

function Messages() {
  const shown = useStore(toasts);
  const state = useStore(connection);
  return (
    <>
      {state !== 'ok' && (
        <p className="connection" role="alert">
          {state === 'offline'
            ? 'Keine Verbindung zum Backend. Änderungen werden gerade nicht gespeichert.'
            : 'Das Backend startet gerade. Einen Moment bitte.'}
        </p>
      )}
      <div className="toasts" aria-live="polite">
        {shown.map((message) => (
          <p key={message.id} className={`toast ${message.kind}`}>
            {message.text}
          </p>
        ))}
      </div>
    </>
  );
}

/** Kopfzeile, Reiter und Ansichten für das aktive Team. */
function TeamApp({ teamId, settings }: { teamId: number; settings: Settings }) {
  const team = useTeam(teamId);
  const navigate = useNavigate();
  const name = team.data?.name;
  const season = team.data?.season;

  useEffect(() => {
    if (name === undefined || season === undefined) return;
    const chosen = chosenTeam.get();
    if (chosen === teamId) return;
    chosenTeam.set(teamId);
    if (chosen === null) return;
    toast(`Das bisherige Team wurde gelöscht. Aktiv ist jetzt ${name} ${formatSeason(season)}.`);
    void navigate('/kader');
  }, [teamId, name, season, navigate]);

  return (
    <div className="app">
      <header className="masthead">
        <NavLink to="/team" className="masthead-team">
          {team.data && (
            <>
              <Crest team={team.data} />
              <span className="masthead-name">{team.data.name}</span>
              <span className="masthead-season">{formatSeason(team.data.season)}</span>
            </>
          )}
        </NavLink>
      </header>
      <nav className="tabs" aria-label="Bereiche">
        {TABS.map(({ to, label, icon }) => (
          <NavLink key={to} to={to}>
            <Icon name={icon} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
      {/* Mit dem Team wechselt auch der Zustand aller Ansichten. */}
      <main key={teamId}>
        <Routes>
          <Route path="/kader" element={<SquadView teamId={teamId} />} />
          <Route path="/termine" element={<Navigate to={`/termine/${rememberedKind()}`} replace />} />
          <Route path="/termine/spieltage" element={<AppointmentList teamId={teamId} kind="spieltage" defaultDuration={settings.trainingDuration} />} />
          <Route path="/termine/trainings" element={<AppointmentList teamId={teamId} kind="trainings" defaultDuration={settings.trainingDuration} />} />
          <Route path="/termine/spieltage/:id" element={<MatchView teamId={teamId} />} />
          <Route path="/termine/trainings/:id" element={<TrainingView teamId={teamId} />} />
          <Route path="/auswertungen/*" element={<StatisticsView teamId={teamId} />} />
          <Route path="/team" element={<TeamView teamId={teamId} />} />
          <Route path="/einstellungen" element={<SettingsView settings={settings} />} />
          <Route path="*" element={<Navigate to="/kader" replace />} />
        </Routes>
      </main>
    </div>
  );
}

/** Lädt immer zuerst die Einstellungen; sie bestimmen das aktive Team (4.1.2). */
function SignedIn() {
  const settings = useSettings();
  useTheme(settings.data?.theme ?? 'system');
  return (
    <Loaded query={settings}>
      {(loaded) =>
        loaded.activeTeamId === null ? (
          <NewTeamDialog />
        ) : (
          <TeamApp teamId={loaded.activeTeamId} settings={loaded} />
        )
      }
    </Loaded>
  );
}

export function App() {
  const state = useStore(session);

  useEffect(() => {
    if (state === 'active') return;
    // Nach dem Abmelden bleiben keine personenbezogenen Daten im Speicher.
    queryClient.clear();
    forgetResponses();
    chosenTeam.set(null);
  }, [state]);

  return (
    <>
      <Messages />
      {state === 'ended' ? <Login /> : <SignedIn />}
    </>
  );
}
