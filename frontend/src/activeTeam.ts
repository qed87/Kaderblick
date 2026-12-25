import { save } from './api/queries.ts';
import type { Settings } from './api/types.ts';
import { createStore } from './lib/store.ts';

/**
 * Das Team, in das der Trainer selbst gewechselt ist. Weicht das aktive Team aus den Einstellungen
 * davon ab, hat ein anderer Trainer das bisherige Team gelöscht (4.1.2).
 */
export const chosenTeam = createStore<number | null>(null);

export async function switchTeam(teamId: number): Promise<void> {
  const previous = chosenTeam.get();
  chosenTeam.set(teamId);
  try {
    await save<Settings>('PATCH', '/me/settings', { field: 'activeTeamId', value: teamId });
  } catch (error) {
    chosenTeam.set(previous);
    throw error;
  }
}
