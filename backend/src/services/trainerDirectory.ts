import { createHash, timingSafeEqual } from 'node:crypto';
import type { Trainer } from '../config.ts';
import type { TrainerId } from '../schemas/ids.ts';

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** Die Trainer aus der Trainer-Konfiguration (4.1); Änderungen wirken erst nach einem Neustart. */
export class TrainerDirectory {
  readonly #trainers: readonly Trainer[];

  constructor(trainers: readonly Trainer[]) {
    this.#trainers = trainers;
  }

  /**
   * Der Trainer mit diesem Zugangsschlüssel (4.1.1). Verglichen wird zeitkonstant mit allen
   * Schlüsseln, ohne vorzeitigen Abbruch: Die Dauer verrät weder einen Schlüssel noch, welcher
   * Trainer passt. Die Hashes gleichen die Längen an, die `timingSafeEqual` sonst verlangt.
   */
  byAccessKey(accessKey: string): Trainer | undefined {
    const given = digest(accessKey);
    let found: Trainer | undefined;
    for (const trainer of this.#trainers) {
      if (timingSafeEqual(given, digest(trainer.accessKey))) found = trainer;
    }
    return found;
  }

  /** Der Trainer einer Sitzung; `undefined`, wenn er aus der Konfiguration entfernt wurde (4.1.3). */
  byId(trainerId: TrainerId): Trainer | undefined {
    return this.#trainers.find((trainer) => trainer.trainerId === trainerId);
  }
}
