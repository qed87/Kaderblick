import { useState } from 'react';
import { switchTeam } from '../../activeTeam.ts';
import { useTeam, useTeams } from '../../api/queries.ts';
import { formatSeason } from '../../lib/format.ts';
import { messageFor } from '../../lib/messages.ts';
import { Fact, Facts } from '../../ui/charts.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { Crest } from '../../ui/images.tsx';
import { toast } from '../../ui/toast.ts';
import { Loaded } from '../../ui/View.tsx';
import { EditTeamDialog } from './EditTeamDialog.tsx';
import { ExportDialog } from './ExportDialog.tsx';
import { NewTeamDialog } from './NewTeamDialog.tsx';
import { ShareDialog } from './ShareDialog.tsx';

/** Reiter „Team“ (4.5). */
export function TeamView({ teamId }: { teamId: number }) {
  const team = useTeam(teamId);
  const teams = useTeams();
  const [open, setOpen] = useState<'edit' | 'export' | 'share' | 'new' | null>(null);
  const close = () => setOpen(null);

  const activate = async (id: number) => {
    try {
      await switchTeam(id);
    } catch (error) {
      toast(messageFor(error), 'error');
    }
  };

  return (
    <>
      <Loaded query={team}>
        {(active) => (
          <section className="panel team-card">
            <div className="team-title">
              <Crest team={active} large />
              <div>
                <h1>{active.name}</h1>
                <p className="sub">{[`Saison ${formatSeason(active.season)}`, active.tier].filter(Boolean).join(' · ')}</p>
                {active.coaches && <p className="sub">Trainer: {active.coaches}</p>}
              </div>
            </div>
            <Facts>
              <Fact label="Spieler" value={active.playerCount} />
              <Fact label="Spieltage" value={active.matchCount} />
              <Fact label="Trainings" value={active.trainingCount} />
            </Facts>
            <div className="actions">
              <button type="button" className="button" onClick={() => setOpen('edit')}>
                Bearbeiten
              </button>
              <button type="button" className="button" onClick={() => setOpen('export')}>
                Bewertungen als CSV
              </button>
              <button type="button" className="button" onClick={() => setOpen('share')}>
                Saisonbilanz teilen
              </button>
            </div>
            {open === 'edit' && <EditTeamDialog team={active} onClose={close} />}
            {open === 'export' && <ExportDialog teamId={teamId} onClose={close} />}
            {open === 'share' && <ShareDialog team={active} onClose={close} />}
          </section>
        )}
      </Loaded>

      <div className="view-head">
        <h2>Alle Teams</h2>
        <button type="button" className="button primary" onClick={() => setOpen('new')}>
          Team anlegen
        </button>
      </div>
      <Loaded query={teams}>
        {(all) => (
          <ul className="rows card">
            {all.map((entry) => {
              const isActive = entry.teamId === teamId;
              return (
                <li key={entry.teamId}>
                  <button type="button" className={isActive ? 'row current' : 'row'} aria-current={isActive} disabled={isActive} onClick={() => activate(entry.teamId)}>
                    <Crest team={entry} />
                    <span className="player-text">
                      <span className="player-name">{entry.name}</span>
                      <span className="player-meta">{[formatSeason(entry.season), entry.tier].filter(Boolean).join(' · ')}</span>
                    </span>
                    {isActive && (
                      <span className="tag active">
                        <Icon name="check" />
                        aktiv
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Loaded>
      {open === 'new' && <NewTeamDialog onClose={close} />}
    </>
  );
}
