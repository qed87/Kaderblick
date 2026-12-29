import { useState } from 'react';
import { isApiError } from '../../api/client.ts';
import { save, useSquad, useTeams } from '../../api/queries.ts';
import type { SquadPlayer, TeamListEntry } from '../../api/types.ts';
import { formatSeason } from '../../lib/format.ts';
import { messageFor } from '../../lib/messages.ts';
import { groupSquad } from '../../lib/squad.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Crest } from '../../ui/images.tsx';
import { toast } from '../../ui/toast.ts';
import { Loaded } from '../../ui/View.tsx';
import { PlayerIdentity } from './PlayerRow.tsx';

type Props = { teamId: number; squad: readonly SquadPlayer[]; onClose: () => void };

function SelectPlayers({ teamId, squad, onClose, source, onBack }: Props & { source: TeamListEntry; onBack: () => void }) {
  const query = useSquad(source.teamId);
  /** Abweichungen von der Vorauswahl: aktive Spieler sind gewählt, inaktive nicht (4.2.2). */
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const present = new Set(squad.map(({ playerId }) => playerId));
  const isSelected = (player: SquadPlayer) => !present.has(player.playerId) && player.active !== toggled.has(player.playerId);
  const selected = (query.data ?? []).filter(isSelected);

  const toggle = (playerId: string) => {
    const next = new Set(toggled);
    if (!next.delete(playerId)) next.add(playerId);
    setToggled(next);
  };
  const takeOver = async () => {
    setBusy(true);
    setError(null);
    try {
      const { added } = await save<{ added: number }>('POST', `/teams/${teamId}/squad/import`, {
        sourceTeamId: source.teamId,
        playerIds: selected.map(({ playerId }) => playerId),
      });
      toast(`${added} Spieler übernommen.`);
      onClose();
    } catch (caught) {
      setError(isApiError(caught, 'PlayerNotInSquad') ? 'Der Kader des anderen Teams hat sich geändert. Bitte Auswahl prüfen.' : messageFor(caught));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={`Kader von ${source.name} ${formatSeason(source.season)}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button" onClick={onBack}>
            Zurück
          </button>
          <button type="button" className="button primary" disabled={busy || selected.length === 0} onClick={takeOver}>
            {selected.length === 1 ? '1 Spieler übernehmen' : `${selected.length} Spieler übernehmen`}
          </button>
        </>
      }
    >
      <p className="hint">Rückennummer und Position werden übernommen, Bewertungen nicht.</p>
      <Loaded query={query}>
        {(players) => (
          <ul className="rows">
            {groupSquad(players)
              .flatMap((group) => group.players)
              .map((player) => {
                const already = present.has(player.playerId);
                return (
                  <li key={player.playerId}>
                    <label className={already ? 'row disabled' : 'row'}>
                      <input type="checkbox" checked={isSelected(player)} disabled={already} onChange={() => toggle(player.playerId)} />
                      <PlayerIdentity player={player}>
                        {already ? 'bereits im Kader' : [player.position, !player.active && 'inaktiv'].filter(Boolean).join(' · ')}
                      </PlayerIdentity>
                    </label>
                  </li>
                );
              })}
            {players.length === 0 && <li className="none">Dieses Team hat keine Spieler.</li>}
          </ul>
        )}
      </Loaded>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

/** Kader zum Saisonwechsel ganz oder teilweise übernehmen (4.2.2). */
export function ImportSquadDialog(props: Props) {
  const teams = useTeams();
  const [source, setSource] = useState<TeamListEntry | null>(null);
  if (source) return <SelectPlayers {...props} source={source} onBack={() => setSource(null)} />;

  return (
    <Dialog title="Aus anderem Team übernehmen" onClose={props.onClose}>
      <Loaded query={teams}>
        {(all) => {
          const others = all.filter(({ teamId }) => teamId !== props.teamId);
          return (
            <ul className="rows">
              {others.map((team) => (
                <li key={team.teamId}>
                  <button type="button" className="row" onClick={() => setSource(team)}>
                    <Crest team={team} />
                    <span className="player-text">
                      <span className="player-name">{team.name}</span>
                      <span className="player-meta">{formatSeason(team.season)}</span>
                    </span>
                  </button>
                </li>
              ))}
              {others.length === 0 && <li className="none">Es gibt kein anderes Team.</li>}
            </ul>
          );
        }}
      </Loaded>
    </Dialog>
  );
}
