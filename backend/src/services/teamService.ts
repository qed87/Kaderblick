import { errAsync, type Result, ResultAsync } from 'neverthrow';
import type { DomainError } from '../domain/errors.ts';
import type { Team } from '../domain/team.ts';
import type { Revision, TeamRepository, TeamRepositoryError } from '../repositories/teamRepository.ts';
import type { TeamId } from '../schemas/ids.ts';

export type TeamWriteError = DomainError | TeamRepositoryError;

/** Ergebnis eines Schreibvorgangs: die Revision danach und ob die Read-Models sie schon kennen. */
export type TeamWritten = { revision: Revision; projectionPending: boolean };

/** Wartet, bis die Read-Models die Revision verarbeitet haben; `false` nach Ablauf der Höchstdauer. */
export type WaitForRevision = (teamId: TeamId, revision: Revision) => Promise<boolean>;

/** Eine Änderung am Team, z. B. `(team) => team.rename(name, previous)`. */
export type TeamChange = (team: Team) => Result<void, DomainError>;

/**
 * Gemeinsamer Ablauf aller Änderungen an einem bestehenden Team (5.1.4, 7.1): Team laden,
 * Geschäftsmethode aufrufen, mit der gelesenen Revision speichern. Hat ein anderer Trainer
 * dazwischen gespeichert (`ConcurrencyConflict`), wird einmal neu geladen und die Geschäftsmethode
 * erneut gegen den aktuellen Stand aufgerufen. Danach wartet der Ablauf, bis die Read-Models die
 * neue Revision verarbeitet haben, damit der Trainer seine Änderung sofort sieht.
 *
 * Regeln prüft allein das Team; der Ablauf reicht seine Fehler unverändert weiter.
 */
export class TeamService {
  readonly #repository: TeamRepository;
  readonly #waitForRevision: WaitForRevision;

  constructor(repository: TeamRepository, waitForRevision: WaitForRevision) {
    this.#repository = repository;
    this.#waitForRevision = waitForRevision;
  }

  change(teamId: TeamId, change: TeamChange): ResultAsync<TeamWritten, TeamWriteError> {
    return this.#loadChangeSave(teamId, change)
      .orElse((error) =>
        error.type === 'ConcurrencyConflict' ? this.#loadChangeSave(teamId, change) : errAsync(error),
      )
      .andThen((revision) =>
        ResultAsync.fromSafePromise(this.#waitForRevision(teamId, revision)).map((reached) => ({
          revision,
          projectionPending: !reached,
        })),
      );
  }

  /** Ohne neue Events schreibt `save` nichts und liefert die gelesene Revision. */
  #loadChangeSave(teamId: TeamId, change: TeamChange): ResultAsync<Revision, TeamWriteError> {
    return this.#repository
      .load(teamId)
      .andThen(({ team, revision }) =>
        change(team).asyncAndThen(() => this.#repository.save(teamId, team, revision)),
      );
  }
}
