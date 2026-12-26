import { type KurrentDBClient, START, streamNameFilter } from '@kurrent/kurrentdb-client';
import type { GlobalPosition, TeamEventRecord } from '../projections/projection.ts';
import { TEAM_STREAM_PREFIX } from './teamRepository.ts';

export type TeamEventHandlers = {
  onEvent(record: TeamEventRecord): void;
  /** Alle bis jetzt gespeicherten Events sind geliefert; ab hier folgen neue. */
  onCaughtUp(): void;
  /** Die Subscription ist beendet, z. B. weil die Verbindung abgebrochen ist. */
  onError(error: unknown): void;
};

export type TeamEventSubscription = { stop(): Promise<void> };

/** Liefert alle Team-Events ab `from` (ausschließlich), ohne `from` von Anfang an. */
export type SubscribeToTeamEvents = (
  from: GlobalPosition | undefined,
  handlers: TeamEventHandlers,
) => TeamEventSubscription;

/** Subscription auf `$all`, gefiltert auf Streams mit dem Präfix `team-` (5.5.1). */
export function kurrentTeamEventSubscriber(client: KurrentDBClient): SubscribeToTeamEvents {
  return (from, handlers) => {
    let stopped = false;
    const subscription = client.subscribeToAll({
      fromPosition: from ?? START,
      filter: streamNameFilter({ prefixes: [TEAM_STREAM_PREFIX] }),
    });
    subscription.on('data', (resolved) => {
      const event = resolved.event;
      if (!event) return;
      handlers.onEvent({
        streamId: event.streamId,
        type: event.type,
        data: event.data,
        metadata: event.metadata,
        revision: event.revision,
        recordedAt: event.created,
        position: event.position,
      });
    });
    subscription.on('caughtUp', () => {
      handlers.onCaughtUp();
    });
    // Ein Abbruch wird nur einmal gemeldet, auch wenn nach dem Fehler noch `end` folgt.
    const fail = (error: unknown) => {
      if (stopped) return;
      stopped = true;
      handlers.onError(error);
    };
    subscription.on('error', fail);
    // Endet die Subscription, ohne dass sie beendet wurde, gilt das ebenfalls als Abbruch.
    subscription.on('end', () => {
      fail(new Error('Die Subscription wurde vom Server beendet.'));
    });
    return {
      stop: () => {
        stopped = true;
        return subscription.unsubscribe();
      },
    };
  };
}
