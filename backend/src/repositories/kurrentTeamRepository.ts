import {
  jsonEvent,
  type KurrentDBClient,
  NO_STREAM,
  StreamDeletedError,
  StreamNotFoundError,
  StreamTombstonedError,
  WrongExpectedVersionError,
} from '@kurrent/kurrentdb-client';
import { okAsync, ResultAsync } from 'neverthrow';
import { type TeamEvent, teamEventMetadata } from '../domain/events.ts';
import type { Team } from '../domain/team.ts';
import type { TeamId } from '../schemas/ids.ts';
import {
  type LoadedTeam,
  type Revision,
  type StoredEvent,
  teamFromStoredEvents,
  type TeamRepository,
  type TeamRepositoryError,
  teamStreamName,
} from './teamRepository.ts';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readStoredEvents(client: KurrentDBClient, streamName: string): Promise<StoredEvent[]> {
  const stored: StoredEvent[] = [];
  for await (const resolved of client.readStream(streamName)) {
    if (resolved.event) {
      const { type, data, metadata, revision } = resolved.event;
      stored.push({ type, data, metadata, revision });
    }
  }
  return stored;
}

/** Ein nicht vorhandener oder endgültig gelöschter Stream ist beim Lesen ein unbekanntes Team. */
function readError(teamId: TeamId, error: unknown): TeamRepositoryError {
  if (error instanceof StreamNotFoundError || error instanceof StreamDeletedError) {
    return { type: 'TeamNotFound', teamId };
  }
  return { type: 'EventStoreError', message: messageOf(error) };
}

function appendError(teamId: TeamId, error: unknown): TeamRepositoryError {
  if (error instanceof WrongExpectedVersionError) return { type: 'ConcurrencyConflict', teamId };
  if (error instanceof StreamDeletedError || error instanceof StreamTombstonedError) {
    return { type: 'StreamDeleted', teamId };
  }
  return { type: 'EventStoreError', message: messageOf(error) };
}

/**
 * Höchstens so viele Events je Schreibvorgang. KurrentDB nimmt höchstens 1 MB auf einmal an
 * (`MaxAppendSize`); ein Event hat mit Metadaten einige hundert Byte. Darüber kommt nur der Import
 * (8.3): Er schreibt eine ganze Saison.
 */
export const MAX_EVENTS_PER_APPEND = 1000;

/** `TeamRepository` auf KurrentDB: ein Stream `team-{teamId}` je Team (5.1.2). */
export class KurrentTeamRepository implements TeamRepository {
  readonly #client: KurrentDBClient;

  constructor(client: KurrentDBClient) {
    this.#client = client;
  }

  load(teamId: TeamId): ResultAsync<LoadedTeam, TeamRepositoryError> {
    return ResultAsync.fromPromise(readStoredEvents(this.#client, teamStreamName(teamId)), (error) =>
      readError(teamId, error),
    ).andThen((stored) => teamFromStoredEvents(teamId, stored));
  }

  save(teamId: TeamId, team: Team, expectedRevision: Revision | null): ResultAsync<Revision, TeamRepositoryError> {
    const events = team.pendingEvents;
    if (events.length === 0 && expectedRevision !== null) return okAsync(expectedRevision);
    return ResultAsync.fromPromise(this.#append(teamId, events, expectedRevision), (error) => appendError(teamId, error));
  }

  /** Schreibt in Teilen; jeder erwartet die Revision, die der vorige hinterlassen hat. */
  async #append(teamId: TeamId, events: readonly TeamEvent[], expectedRevision: Revision | null): Promise<Revision> {
    // Optimistisches Sperren: nie ANY für den Stream eines Aggregates.
    let streamState: Revision | typeof NO_STREAM = expectedRevision ?? NO_STREAM;
    let start = 0;
    for (;;) {
      const part = events.slice(start, start + MAX_EVENTS_PER_APPEND);
      const { nextExpectedRevision } = await this.#client.appendToStream(
        teamStreamName(teamId),
        part.map((event) => jsonEvent({ type: event.type, data: event.data, metadata: teamEventMetadata })),
        { streamState },
      );
      start += part.length;
      if (start >= events.length) return nextExpectedRevision;
      streamState = nextExpectedRevision;
    }
  }
}
