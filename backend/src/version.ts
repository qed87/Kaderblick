import { readFile } from 'node:fs/promises';
import { err, ok, Result, ResultAsync } from 'neverthrow';
import { z } from 'zod';

// Liegt aus src/ und aus dist/ eine Ebene höher.
const PACKAGE_JSON = new URL('../package.json', import.meta.url);

const packageJsonSchema = z.object({ version: z.string().min(1) });

export type VersionError = { type: 'VersionUnreadable'; message: string };

export function parseVersion(content: string): Result<string, VersionError> {
  const json = Result.fromThrowable(
    (): unknown => JSON.parse(content),
    (): VersionError => ({ type: 'VersionUnreadable', message: 'package.json enthält kein gültiges JSON.' }),
  )();
  if (json.isErr()) return err(json.error);

  const parsed = packageJsonSchema.safeParse(json.value);
  if (!parsed.success) return err({ type: 'VersionUnreadable', message: 'package.json enthält keine Version.' });
  return ok(parsed.data.version);
}

export function loadVersion(file: URL = PACKAGE_JSON): ResultAsync<string, VersionError> {
  return ResultAsync.fromPromise(
    readFile(file, 'utf8'),
    (error): VersionError => ({
      type: 'VersionUnreadable',
      message: error instanceof Error ? error.message : String(error),
    }),
  ).andThen(parseVersion);
}
