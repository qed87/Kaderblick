import { err, ok, type Result } from 'neverthrow';
import type { SubscribeToTeamEvents, TeamEventSubscription } from '../repositories/kurrentTeamEventSubscriber.ts';
import { Projection, type ProjectionLog } from './projection.ts';
import { ReadModels } from './readModels.ts';

/** Baut die Read-Models einmalig aus allen bis jetzt gespeicherten Events auf, ohne sie danach aktuell zu halten. */
export async function currentReadModels(
  subscribe: SubscribeToTeamEvents,
  log: ProjectionLog,
): Promise<Result<ReadModels, { type: 'EventStoreError'; message: string }>> {
  const readModels = new ReadModels();
  const projection = new Projection(readModels, log);

  let subscription: TeamEventSubscription | undefined;
  const failure = await new Promise<{ error: unknown } | undefined>((resolve) => {
    subscription = subscribe(undefined, {
      onEvent: (record) => {
        projection.handle(record);
      },
      onCaughtUp: () => {
        resolve(undefined);
      },
      onError: (error) => {
        resolve({ error });
      },
    });
  });
  if (failure) {
    const { error } = failure;
    return err({ type: 'EventStoreError', message: error instanceof Error ? error.message : String(error) });
  }
  await subscription?.stop();
  return ok(readModels);
}
