import { err, ok, type Result } from 'neverthrow';
import type { Team } from '../domain/team.ts';
import type { Revision, TeamRepository, TeamRepositoryError } from '../repositories/teamRepository.ts';
import type { TeamId } from '../schemas/ids.ts';

/** Ergebnis eines Schreibvorgangs: die Revision danach und ob die Read-Models sie schon kennen. */
export type TeamWritten = { revision: Revision; projectionPending: boolean };

/** Wartet, bis die Read-Models die Revision verarbeitet haben; `false` nach Ablauf der Höchstdauer. */
export type WaitForRevision = (teamId: TeamId, revision: Revision) => Promise<boolean>;

export type TeamWriteDependencies = { repository: TeamRepository; waitForRevision: WaitForRevision };

/** Ob nach dem Aufruf der Geschäftsmethoden etwas zu speichern ist. */
export type Change = 'changed' | 'unchanged';

/**
 * Ein Schreibvorgang auf ein bestehendes Team: laden, ändern, speichern, bei `ConcurrencyConflict`
 * einmal wiederholen und auf die Read-Models warten (7.1). `change` läuft bei der Wiederholung
 * erneut, gegen den neuen Stand. Meldet es `unchanged`, wird nichts geschrieben (Regel 12).
 */
export async function saveTeam<E>(
  { repository, waitForRevision }: TeamWriteDependencies,
  teamId: TeamId,
  change: (team: Team) => Promise<Result<Change, E>>,
): Promise<Result<TeamWritten, E | TeamRepositoryError>> {
  const attempt = async (): Promise<Result<Revision, E | TeamRepositoryError>> => {
    const loaded = await repository.load(teamId);
    if (loaded.isErr()) return err(loaded.error);
    const { team, revision } = loaded.value;

    const changed = await change(team);
    if (changed.isErr()) return err(changed.error);
    if (changed.value === 'unchanged') return ok(revision);
    return repository.save(teamId, team, revision);
  };

  let saved = await attempt();
  if (saved.isErr() && isConcurrencyConflict(saved.error)) saved = await attempt();
  if (saved.isErr()) return err(saved.error);

  const reached = await waitForRevision(teamId, saved.value);
  return ok({ revision: saved.value, projectionPending: !reached });
}

function isConcurrencyConflict(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'type' in error && error.type === 'ConcurrencyConflict';
}
