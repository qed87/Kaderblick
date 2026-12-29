import { useState } from 'react';
import { useSquad } from '../../api/queries.ts';
import { STRONG_FEET } from '../../lib/labels.ts';
import { duplicateNumbers, groupSquad } from '../../lib/squad.ts';
import { Empty, Loaded } from '../../ui/View.tsx';
import { AddPlayerDialog } from './AddPlayerDialog.tsx';
import { ImportSquadDialog } from './ImportSquadDialog.tsx';
import { PlayerDialog } from './PlayerDialog.tsx';
import { PlayerIdentity } from './PlayerRow.tsx';

/** Reiter „Kader“ (4.2). */
export function SquadView({ teamId }: { teamId: number }) {
  const squad = useSquad(teamId);
  const [open, setOpen] = useState<'add' | 'import' | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <Loaded query={squad}>
      {(players) => {
        const activeCount = players.filter((player) => player.active).length;
        const duplicates = duplicateNumbers(players);
        const player = players.find(({ playerId }) => playerId === selected);
        return (
          <>
            <div className="view-head">
              <div>
                <h1>Kader</h1>
                <p className="sub">
                  {players.length} Spieler ({activeCount} aktiv)
                </p>
              </div>
              <div className="actions">
                <button type="button" className="button primary" onClick={() => setOpen('add')}>
                  Spieler hinzufügen
                </button>
                <button type="button" className="button" onClick={() => setOpen('import')}>
                  Aus anderem Team übernehmen
                </button>
              </div>
            </div>

            {players.length === 0 && (
              <Empty title="Noch keine Spieler">
                <p>Füge Spieler einzeln hinzu oder übernimm den Kader der letzten Saison.</p>
              </Empty>
            )}

            <div className="squad-groups">
              {groupSquad(players).map((group) => (
                <section key={group.key} className={group.key === 'inactive' ? 'group inactive' : 'group'}>
                  <h2>
                    {group.title} <span className="count">{group.players.length}</span>
                  </h2>
                  <ul className="rows">
                    {group.players.map((entry) => (
                      <li key={entry.playerId}>
                        <button type="button" className="row" onClick={() => setSelected(entry.playerId)}>
                          <PlayerIdentity player={entry}>
                            {[entry.birthDate && `Jg. ${entry.birthDate.slice(0, 4)}`, entry.strongFoot && `Fuß: ${STRONG_FEET[entry.strongFoot].toLowerCase()}`]
                              .filter(Boolean)
                              .join(' · ')}
                            {entry.shirtNumber !== null && duplicates.has(entry.shirtNumber) && <span className="tag warn">Nummer doppelt vergeben</span>}
                            {entry.profileStatus === 'unreadable' && <span className="tag bad">Profil neu eingeben</span>}
                          </PlayerIdentity>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>

            {open === 'add' && <AddPlayerDialog teamId={teamId} onClose={() => setOpen(null)} />}
            {open === 'import' && <ImportSquadDialog teamId={teamId} squad={players} onClose={() => setOpen(null)} />}
            {player && <PlayerDialog key={player.playerId} teamId={teamId} player={player} onClose={() => setSelected(null)} />}
          </>
        );
      }}
    </Loaded>
  );
}
