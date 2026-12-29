import type { ReactNode } from 'react';
import type { SquadPlayer } from '../../api/types.ts';
import { fullName } from '../../lib/format.ts';
import { PlayerPhoto } from '../../ui/images.tsx';

/** Rückennummer, Foto und Name; in Kader, Bewertungsansicht und Kaderübernahme gleich. */
export function PlayerIdentity({ player, children }: { player: SquadPlayer; children?: ReactNode }) {
  return (
    <>
      <span className="shirt-number">{player.shirtNumber}</span>
      <PlayerPhoto player={player} />
      <span className="player-text">
        <span className="player-name">{fullName(player)}</span>
        {children && <span className="player-meta">{children}</span>}
      </span>
    </>
  );
}
