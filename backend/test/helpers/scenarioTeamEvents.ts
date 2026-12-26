import { type TeamEvent, teamEventMetadata } from '../../src/domain/events.ts';
import type { TeamEventRecord } from '../../src/projections/projection.ts';
import type { SubscribeToTeamEvents, TeamEventHandlers } from '../../src/repositories/kurrentTeamEventSubscriber.ts';
import type { Revision } from '../../src/repositories/teamRepository.ts';
import type { TeamId } from '../../src/schemas/ids.ts';

/**
 * Team-Events eines API-Szenarios bzw. Routentests anstelle von KurrentDB. Die App bekommt beim Start alle bisher
 * gespeicherten Events, danach jedes neue sofort, wie über die Subscription.
 */
export class ScenarioTeamEvents {
  readonly #records: TeamEventRecord[] = [];
  readonly #revisions = new Map<TeamId, Revision>();
  #live: TeamEventHandlers | undefined;

  readonly subscribe: SubscribeToTeamEvents = (_from, handlers) => {
    for (const record of this.#records) handlers.onEvent(record);
    handlers.onCaughtUp();
    this.#live = handlers;
    return {
      stop: async () => {
        if (this.#live === handlers) this.#live = undefined;
      },
    };
  };

  record(teamId: TeamId, event: TeamEvent): void {
    const revision = (this.#revisions.get(teamId) ?? -1n) + 1n;
    this.#revisions.set(teamId, revision);
    const position = BigInt(this.#records.length + 1);
    const record: TeamEventRecord = {
      streamId: `team-${teamId}`,
      type: event.type,
      data: event.data,
      metadata: teamEventMetadata,
      revision,
      recordedAt: new Date(),
      position: { commit: position, prepare: position },
    };
    this.#records.push(record);
    this.#live?.onEvent(record);
  }
}
