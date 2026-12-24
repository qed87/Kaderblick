import { err, ok, type Result } from 'neverthrow';
import type { SquadEntry } from '../projections/teamReadModel.ts';
import {
  type DisplayedProfile,
  type PlayerFiles,
  type PlayerFilesError,
  profileOrDeletedPlayer,
  UNREADABLE_PLAYER,
} from '../repositories/playerFiles.ts';
import type { ServiceLog } from './serviceLog.ts';

/** Kaderspieler mit aufgelöstem Profil (6.2.3). */
export type SquadPlayerView = SquadEntry & DisplayedProfile & { hasPhoto: boolean };

/**
 * Ergänzt Kaderspieler um ihre Profildaten (5.5.5). Eine beschädigte Profildatei macht nicht die
 * ganze Ansicht unlesbar: Der Spieler erscheint als „Profil nicht lesbar“ (5.4.6), protokolliert wird nur die ID.
 */
export async function readSquadPlayers(
  entries: readonly SquadEntry[],
  files: PlayerFiles,
  log: ServiceLog,
): Promise<Result<SquadPlayerView[], PlayerFilesError>> {
  const players: SquadPlayerView[] = [];
  for (const entry of entries) {
    const profile = await files.readProfile(entry.playerId);
    if (profile.isErr()) {
      if (profile.error.type !== 'InvalidProfile') return err(profile.error);
      log.error({ playerId: entry.playerId }, 'Profildatei ist nicht lesbar');
    }
    const hasPhoto = await files.hasPhoto(entry.playerId);
    if (hasPhoto.isErr()) return err(hasPhoto.error);
    const displayed = profile.isOk() ? profileOrDeletedPlayer(profile.value) : UNREADABLE_PLAYER;
    players.push({ ...entry, ...displayed, hasPhoto: hasPhoto.value });
  }
  return ok(players);
}
