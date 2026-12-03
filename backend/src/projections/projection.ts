import type { FastifyBaseLogger } from 'fastify';
import { parseTeamEvent, type UncheckedTeamEvent } from '../domain/events.ts';
import type { Revision } from '../repositories/teamRepository.ts';
import { type TeamId, teamIdSchema } from '../schemas/ids.ts';
import type { ReadModels } from './readModels.ts';

/** Position eines Events in `$all`; ab hier setzt eine neue Subscription fort. */
export type GlobalPosition = { commit: bigint; prepare: bigint };

/** Ein Event aus `$all`, wie es die Subscription liefert: noch ungeprüft. */
export type TeamEventRecord = UncheckedTeamEvent & {
  streamId: string;
  revision: Revision;
  recordedAt: Date;
  position: GlobalPosition;
};

/** Höchstens so lange wartet ein Schreibvorgang auf die Read-Models (7.1). */
export const MAX_WAIT_MS = 2000;

type Waiter = { revision: Revision; resolve: (reached: boolean) => void };

/** Nur, was die Projektion protokolliert. */
export type ProjectionLog = Pick<FastifyBaseLogger, 'info' | 'error'>;

/** `team-7` → 7; andere Streams mit demselben Präfix sind keine Teams. */
function teamIdOf(streamId: string): TeamId | undefined {
  const parsed = teamIdSchema.safeParse(Number(/^team-(\d+)$/.exec(streamId)?.[1]));
  return parsed.success ? parsed.data : undefined;
}

/**
 * Speist die Read-Models aus den Events der Subscription (5.5.1): prüft jedes Event mit seinem
 * Schema, merkt sich die globale Position und meldet, wann der Aufbau beim Start abgeschlossen ist
 * und wann ein Team eine Revision erreicht hat.
 */
export class Projection {
  readonly #readModels: ReadModels;
  readonly #log: ProjectionLog;
  #ready = false;
  #position: GlobalPosition | undefined;
  readonly #waiters = new Map<TeamId, Waiter[]>();

  constructor(readModels: ReadModels, log: ProjectionLog) {
    this.#readModels = readModels;
    this.#log = log;
  }

  /** Ob der Aufbau beim Start abgeschlossen ist; danach bleibt es dabei. */
  get ready(): boolean {
    return this.#ready;
  }

  /** Position des zuletzt verarbeiteten Events, `undefined` vor dem ersten. */
  get position(): GlobalPosition | undefined {
    return this.#position;
  }

  handle(record: TeamEventRecord): void {
    this.#position = record.position;
    // Systemevents wie `$streamDeleted` nach einem Tombstone gehören zu keinem Team.
    if (record.type.startsWith('$')) return;

    const teamId = teamIdOf(record.streamId);
    const skip = (reason: string) => {
      // Nur Stream, Revision und Typ: Die Daten eines fehlerhaften Events werden nie protokolliert.
      this.#log.error(
        { streamId: record.streamId, revision: String(record.revision), eventType: record.type },
        `Ungültiges Event übersprungen${reason}`,
      );
    };
    if (teamId === undefined) {
      skip('');
      return;
    }

    parseTeamEvent(record).match(
      (event) => {
        this.#readModels.apply({ teamId, revision: record.revision, recordedAt: record.recordedAt, event });
        this.#resolveWaiters(teamId, record.revision);
      },
      (message) => {
        skip(`: ${message}`);
      },
    );
  }

  /** Die Subscription hat alle bis zum Start gespeicherten Events geliefert. */
  markCaughtUp(): void {
    if (!this.#ready) this.#log.info('Read-Models aufgebaut');
    this.#ready = true;
  }

  /**
   * Wartet, bis die Read-Models die Revision des Teams verarbeitet haben (7.1). Liefert `false`,
   * wenn das nicht innerhalb von `timeoutMs` geschieht; gespeichert ist die Änderung trotzdem.
   */
  waitForRevision(teamId: TeamId, revision: Revision, timeoutMs = MAX_WAIT_MS): Promise<boolean> {
    if (this.#reached(teamId, revision)) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#removeWaiter(teamId, waiter);
        resolve(false);
      }, timeoutMs);
      // Ein wartender Schreibvorgang hält den Prozess beim Beenden nicht auf.
      timer.unref();
      const waiter: Waiter = {
        revision,
        resolve: (reached) => {
          clearTimeout(timer);
          resolve(reached);
        },
      };
      this.#waiters.set(teamId, [...(this.#waiters.get(teamId) ?? []), waiter]);
    });
  }

  #reached(teamId: TeamId, revision: Revision): boolean {
    const current = this.#readModels.revision(teamId);
    return current !== undefined && current >= revision;
  }

  #resolveWaiters(teamId: TeamId, revision: Revision): void {
    const waiters = this.#waiters.get(teamId) ?? [];
    const reached = waiters.filter((waiter) => waiter.revision <= revision);
    const pending = waiters.filter((waiter) => waiter.revision > revision);
    if (pending.length > 0) this.#waiters.set(teamId, pending);
    else this.#waiters.delete(teamId);
    for (const waiter of reached) waiter.resolve(true);
  }

  #removeWaiter(teamId: TeamId, removed: Waiter): void {
    const pending = (this.#waiters.get(teamId) ?? []).filter((waiter) => waiter !== removed);
    if (pending.length > 0) this.#waiters.set(teamId, pending);
    else this.#waiters.delete(teamId);
  }
}
