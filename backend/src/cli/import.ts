import { readFile } from 'node:fs/promises';
import { text } from 'node:stream/consumers';
import { KurrentDBClient } from '@kurrent/kurrentdb-client';
import { err, ok, Result, ResultAsync } from 'neverthrow';
import { describeConfigError, type Env, parseEnv } from '../config.ts';
import type { DomainError } from '../domain/errors.ts';
import { currentReadModels } from '../projections/currentReadModels.ts';
import type { ProjectionLog } from '../projections/projection.ts';
import { AppointmentFiles } from '../repositories/appointmentFiles.ts';
import { NodeFileStore } from '../repositories/fileStore.ts';
import { kurrentTeamEventSubscriber } from '../repositories/kurrentTeamEventSubscriber.ts';
import { KurrentTeamRepository } from '../repositories/kurrentTeamRepository.ts';
import { PlayerFiles } from '../repositories/playerFiles.ts';
import { TeamFiles } from '../repositories/teamFiles.ts';
import { type ExportFile, MISSING_LAST_NAME, parseExportFile } from '../schemas/exportFile.ts';
import { type ImportedTeam, type ImportIncomplete, type ImportRejected, ImportService } from '../services/importService.ts';

// Import der Exportdatei der bisherigen App (Spezifikation 8.3): `node dist/cli/import.js <Datei>`,
// mit `-` von der Standardeingabe. Keine Ausgabe enthält Werte aus der Datei, nur IDs und Feldnamen.

const USAGE = 'Aufruf: node dist/cli/import.js <Exportdatei> (oder - für die Standardeingabe)';

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** Meldungen der Projektion; nur Fehler sind hier von Belang. */
const log: ProjectionLog = {
  info: () => undefined,
  error: (context: unknown, message?: string) => {
    process.stderr.write(`${message ?? ''} ${JSON.stringify(context)}\n`);
  },
};

function describeError(error: DomainError | ImportIncomplete['error']): string {
  if ('field' in error) return `${error.type} (${error.field})`;
  if ('code' in error) return `${error.type} (${error.operation}, ${error.code})`;
  if ('message' in error) return `${error.type}: ${error.message}`;
  return error.type;
}

function describeTeam({ teamId, players, matches, trainings, ratings }: ImportedTeam): string {
  return `Team ${teamId}: ${players} Spieler, ${matches} Spieltage, ${trainings} Trainings, ${ratings} Bewertungen`;
}

function describeFailure(failure: ImportRejected | ImportIncomplete): string {
  switch (failure.type) {
    case 'DuplicateTeam':
      return `Team ${failure.oldTeamId} der Datei gibt es mit gleichem Namen und gleicher Saison schon. Nichts wurde importiert.`;
    case 'RuleViolation': {
      const where = [
        `Team ${failure.oldTeamId}`,
        ...(failure.oldAppointmentId === undefined ? [] : [`Termin ${failure.oldAppointmentId}`]),
        ...(failure.oldPlayerId === undefined ? [] : [`Spieler ${failure.oldPlayerId}`]),
      ].join(', ');
      return `Regelverstoß bei ${where} (IDs der alten App): ${describeError(failure.error)}. Nichts wurde importiert.`;
    }
    case 'ImportIncomplete':
      return [
        `Der Import von Team ${failure.oldTeamId} der Datei ist gescheitert: ${describeError(failure.error)}`,
        ...(failure.teamId === undefined ? [] : [`Das neue Team ${failure.teamId} ist unvollständig.`]),
        ...failure.imported.map((team) => `Vollständig importiert: ${describeTeam(team)}`),
        'Vor einem neuen Versuch alle genannten neuen Teams in der App löschen.',
      ].join('\n');
  }
}

async function readExportFile(path: string): Promise<Result<ExportFile, string>> {
  const content = await ResultAsync.fromPromise(
    path === '-' ? text(process.stdin) : readFile(path, 'utf8'),
    () => 'Die Exportdatei kann nicht gelesen werden.',
  );
  if (content.isErr()) return err(content.error);

  // Die Meldung von `JSON.parse` zitiert den Inhalt und bleibt deshalb weg.
  const json = Result.fromThrowable(
    (): unknown => JSON.parse(content.value.replace(/^\uFEFF/, '')),
    () => 'Die Exportdatei enthält kein gültiges JSON.',
  )();
  if (json.isErr()) return err(json.error);
  return parseExportFile(json.value).mapErr((issues) => `Ungültige Exportdatei, nichts wurde importiert:\n${issues}`);
}

async function importInto(env: Env, file: ExportFile): Promise<Result<ImportedTeam[], string>> {
  const client = KurrentDBClient.connectionString(env.kurrentDbUrl);
  try {
    const overview = await currentReadModels(kurrentTeamEventSubscriber(client), log);
    if (overview.isErr()) return err(`KurrentDB kann nicht gelesen werden: ${overview.error.message}`);

    const files = new NodeFileStore(env.dataDir);
    const service = new ImportService({
      repository: new KurrentTeamRepository(client),
      overview: overview.value,
      teamFiles: new TeamFiles(files),
      playerFiles: new PlayerFiles(files),
      appointmentFiles: new AppointmentFiles(files),
    });
    return (await service.importTeams(file.teams)).mapErr(describeFailure);
  } finally {
    await client.dispose();
  }
}

async function main(args: readonly string[]): Promise<Result<void, string>> {
  const [path] = args;
  if (path === undefined || args.length !== 1) return err(USAGE);
  const env = parseEnv(process.env);
  if (env.isErr()) return err(describeConfigError(env.error));

  const file = await readExportFile(path);
  if (file.isErr()) return err(file.error);
  const imported = await importInto(env.value, file.value);
  if (imported.isErr()) return err(imported.error);

  for (const team of imported.value) print(describeTeam(team));
  if (file.value.playersWithoutLastName > 0) {
    print(`Ohne Nachnamen: ${file.value.playersWithoutLastName} Spieler, importiert mit „${MISSING_LAST_NAME}“. Bitte in der App nachtragen.`);
  }
  if (file.value.orphanedRatings > 0) {
    print(`Nicht übernommen: ${file.value.orphanedRatings} Bewertungen zu Terminen oder Spielern, die es in der Datei nicht gibt`);
  }
  print('Import abgeschlossen. Die Exportdatei jetzt überall löschen: Sie enthält personenbezogene Daten.');
  return ok(undefined);
}

const result = await main(process.argv.slice(2));
if (result.isErr()) {
  process.stderr.write(`${result.error}\n`);
  process.exitCode = 1;
}
