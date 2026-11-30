import { Result, type ResultAsync } from 'neverthrow';
import { z } from 'zod';
import { MAX_TRAINING_MINUTES } from '../domain/appointment.ts';
import { themeSchema } from '../schemas/fieldValues.ts';
import { teamIdSchema, type TrainerId, trainerIdSchema } from '../schemas/ids.ts';
import type { FilePath, FileStore, FileStoreError } from './fileStore.ts';

export const DEFAULT_SETTINGS = { activeTeamId: null, trainingDuration: 90, theme: 'system' } as const;

export const trainerSettingsSchema = z.object({
  activeTeamId: teamIdSchema.nullable(),
  trainingDuration: z.number().int().min(1).max(MAX_TRAINING_MINUTES),
  theme: themeSchema,
});
export type TrainerSettings = z.infer<typeof trainerSettingsSchema>;

/**
 * Fehlt die Datei oder ein Wert darin, gilt der Standardwert (4.6). Dasselbe gilt für einen
 * ungültigen Wert: Die Einstellungen haben keine Historie, und das nächste Speichern repariert sie.
 */
const storedSettingsSchema = z
  .object({
    activeTeamId: trainerSettingsSchema.shape.activeTeamId.catch(DEFAULT_SETTINGS.activeTeamId),
    trainingDuration: trainerSettingsSchema.shape.trainingDuration.catch(DEFAULT_SETTINGS.trainingDuration),
    theme: trainerSettingsSchema.shape.theme.catch(DEFAULT_SETTINGS.theme),
  })
  .catch(DEFAULT_SETTINGS);

function settingsPath(trainerId: TrainerId): FilePath {
  // Die ID wird Teil eines Pfades: nur E-Mail-Adressen zulassen, sie enthalten keine Schrägstriche.
  return ['trainer', trainerIdSchema.parse(trainerId), 'settings.json'];
}

function parseSettings(content: Buffer | null): TrainerSettings {
  if (content === null) return DEFAULT_SETTINGS;
  const json = Result.fromThrowable((): unknown => JSON.parse(content.toString('utf8')))();
  return storedSettingsSchema.parse(json.unwrapOr(undefined));
}

/**
 * Einstellungen eines Trainers unter `trainer/{trainerId}/settings.json` (5.4.2). Sie erzeugen
 * keine Events; es gilt der zuletzt gespeicherte Stand (4.6).
 */
export class TrainerSettingsFiles {
  readonly #store: FileStore;

  constructor(store: FileStore) {
    this.#store = store;
  }

  read(trainerId: TrainerId): ResultAsync<TrainerSettings, FileStoreError> {
    return this.#store.read(settingsPath(trainerId)).map(parseSettings);
  }

  /** Schreibt alle Werte; wer nur einen ändert, liest vorher die übrigen. */
  write(trainerId: TrainerId, settings: TrainerSettings): ResultAsync<void, FileStoreError> {
    return this.#store.write(settingsPath(trainerId), `${JSON.stringify(settings, null, 2)}\n`);
  }
}
