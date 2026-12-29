import { useState } from 'react';
import { Link } from 'react-router';
import { fullName } from '../../lib/format.ts';
import { type PlayerStatistics, rank, type Ranking, RANKINGS } from '../../lib/rankings.ts';

const SHOWN = 5;

function RankingList({ ranking, players }: { ranking: Ranking; players: readonly PlayerStatistics[] }) {
  const [all, setAll] = useState(false);
  const ranked = rank(ranking, players);
  // „Die ersten 5 Plätze“: Bei Gleichstand gehören alle auf diesen Plätzen dazu.
  const top = ranked.filter((entry) => entry.rank <= SHOWN);
  return (
    <section className="panel ranking">
      <h2>{ranking.title}</h2>
      {ranked.length === 0 ? (
        <p className="none">Noch nichts erfasst.</p>
      ) : (
        <ol>
          {(all ? ranked : top).map((entry) => (
            <li key={entry.player.playerId}>
              <Link to={`/auswertungen/spieler/${entry.player.playerId}`}>
                <span className={entry.rank === 1 ? 'rank first' : 'rank'}>{entry.rank}</span>
                <span className="ranked-name">{fullName(entry.player)}</span>
                <span className="ranked-value">{entry.label}</span>
              </Link>
            </li>
          ))}
        </ol>
      )}
      {ranked.length > top.length && (
        <button type="button" className="button" onClick={() => setAll(!all)}>
          {all ? 'Weniger anzeigen' : 'Alle anzeigen'}
        </button>
      )}
    </section>
  );
}

export function Rankings({ players }: { players: readonly PlayerStatistics[] }) {
  return (
    <div className="ranking-grid">
      {RANKINGS.map((ranking) => (
        <RankingList key={ranking.key} ranking={ranking} players={players} />
      ))}
    </div>
  );
}
