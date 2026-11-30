import { ResultAsync } from 'neverthrow';
import { type AppointmentId, appointmentIdSchema, type PlayerId, playerIdSchema, type TeamId } from '../schemas/ids.ts';
import type { FilePath, FileStore, FileStoreError } from './fileStore.ts';
import { teamDir } from './teamFiles.ts';

function appointmentDir(teamId: TeamId, appointmentId: AppointmentId): FilePath {
  // Die IDs werden Teil eines Pfades: nur echte UUIDs zulassen.
  return [...teamDir(teamId), 'appointment', appointmentIdSchema.parse(appointmentId)];
}

function notesPath(teamId: TeamId, appointmentId: AppointmentId): FilePath {
  return [...appointmentDir(teamId, appointmentId), 'notes.txt'];
}

function commentPath(teamId: TeamId, appointmentId: AppointmentId, playerId: PlayerId): FilePath {
  return [...appointmentDir(teamId, appointmentId), 'comments', `${playerIdSchema.parse(playerId)}.txt`];
}

function text(content: Buffer | null): string {
  return content?.toString('utf8') ?? '';
}

/** Notizen zu Terminen und Kommentare zu Bewertungen unter `team/{teamId}/appointment/` (5.4.2). */
export class AppointmentFiles {
  readonly #store: FileStore;

  constructor(store: FileStore) {
    this.#store = store;
  }

  /** Leer, wenn keine Notiz gespeichert ist (5.4.6). */
  readNotes(teamId: TeamId, appointmentId: AppointmentId): ResultAsync<string, FileStoreError> {
    return this.#store.read(notesPath(teamId, appointmentId)).map(text);
  }

  writeNotes(teamId: TeamId, appointmentId: AppointmentId, notes: string): ResultAsync<void, FileStoreError> {
    return this.#store.write(notesPath(teamId, appointmentId), notes);
  }

  removeNotes(teamId: TeamId, appointmentId: AppointmentId): ResultAsync<void, FileStoreError> {
    return this.#store.remove(notesPath(teamId, appointmentId));
  }

  /** Leer, wenn kein Kommentar gespeichert ist (5.4.6). */
  readComment(teamId: TeamId, appointmentId: AppointmentId, playerId: PlayerId): ResultAsync<string, FileStoreError> {
    return this.#store.read(commentPath(teamId, appointmentId, playerId)).map(text);
  }

  writeComment(
    teamId: TeamId,
    appointmentId: AppointmentId,
    playerId: PlayerId,
    comment: string,
  ): ResultAsync<void, FileStoreError> {
    return this.#store.write(commentPath(teamId, appointmentId, playerId), comment);
  }

  removeComment(teamId: TeamId, appointmentId: AppointmentId, playerId: PlayerId): ResultAsync<void, FileStoreError> {
    return this.#store.remove(commentPath(teamId, appointmentId, playerId));
  }

  /**
   * Entfernt die Kommentare eines Spielers in den genannten Terminen (nach `PlayerRemovedFromSquad`,
   * 5.4.4). Die Termine liefert das Team; gelöschte Termine haben ohnehin keine Dateien mehr.
   */
  removePlayerComments(
    teamId: TeamId,
    playerId: PlayerId,
    appointmentIds: readonly AppointmentId[],
  ): ResultAsync<void, FileStoreError> {
    return ResultAsync.combine(
      appointmentIds.map((appointmentId) => this.removeComment(teamId, appointmentId, playerId)),
    ).map(() => undefined);
  }

  /** Entfernt Notiz und Kommentare des Termins (nach `AppointmentDeleted`, 5.4.4). */
  removeAppointment(teamId: TeamId, appointmentId: AppointmentId): ResultAsync<void, FileStoreError> {
    return this.#store.remove(appointmentDir(teamId, appointmentId));
  }
}
