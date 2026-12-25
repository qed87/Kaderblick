import { err, ok, type Result } from 'neverthrow';
import type { SquadEntry } from '../projections/teamReadModel.ts';
import {
  type DisplayedProfile,
  type PlayerFiles,
  profileOrDeletedPlayer,
  UNREADABLE_PLAYER,
} from '../repositories/playerFiles.ts';
import type { FileStoreError } from '../repositories/fileStore.ts';
import type { PlayerId } from '../schemas/ids.ts';
import type { ServiceLog } from './serviceLog.ts';

/** Kaderspieler mit aufgelöstem Profil (6.2.3). */
export type SquadPlayerView = SquadEntry & DisplayedProfile & { hasPhoto: boolean };

/**
 * Ergänzt Spieler um ihre Profildaten (5.5.5). Eine beschädigte Profildatei macht nicht die ganze
 * Ansicht unlesbar: Der Spieler erscheint als „Profil nicht lesbar“ (5.4.6), protokolliert wird nur
 * die ID.
 */
export async function readPlayers<Entry extends { playerId: PlayerId }>(
  entries: readonly Entry[],
  files: PlayerFiles,
  log: ServiceLog,
): Promise<Result<(Entry & DisplayedProfile & { hasPhoto: boolean })[], FileStoreError>> {
  const players: (Entry & DisplayedProfile & { hasPhoto: boolean })[] = [];
  for (const entry of entries) {
    const profile = await files.readProfile(entry.playerId);
    if (profile.isErr()) {
      const { error } = profile;
      if (error.type !== 'InvalidProfile') return err(error);
      log.error({ playerId: entry.playerId }, 'Profildatei ist nicht lesbar');
    }
    const hasPhoto = await files.hasPhoto(entry.playerId);
    if (hasPhoto.isErr()) return err(hasPhoto.error);
    const displayed = profile.isOk() ? profileOrDeletedPlayer(profile.value) : UNREADABLE_PLAYER;
    players.push({ ...entry, ...displayed, hasPhoto: hasPhoto.value });
  }
  return ok(players);
}
