import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { KurrentDBClient } from '@kurrent/kurrentdb-client';
import { currentReadModels } from '../../src/projections/currentReadModels.ts';
import { AppointmentFiles } from '../../src/repositories/appointmentFiles.ts';
import { NodeFileStore } from '../../src/repositories/fileStore.ts';
import { kurrentTeamEventSubscriber } from '../../src/repositories/kurrentTeamEventSubscriber.ts';
import { KurrentTeamRepository } from '../../src/repositories/kurrentTeamRepository.ts';
import { PlayerFiles } from '../../src/repositories/playerFiles.ts';
import { TeamFiles } from '../../src/repositories/teamFiles.ts';
import { parseExportFile } from '../../src/schemas/exportFile.ts';
import { ImportService } from '../../src/services/importService.ts';
import { emptyRating, exportFile } from '../helpers/exportFile.ts';

// Läuft gegen eine echte KurrentDB, lokal aus compose.dev.yaml: `npm run test:integration`.
const url = process.env.KADERBLICK_KURRENTDB_URL ?? 'kurrentdb://localhost:2113?tls=false';
/** Eigener Nummernbereich: „höchste Nummer + 1“ träfe die Teams der Tests, die gleichzeitig laufen. */
const lastTeamId = 2_000_000_000 + (Date.now() % 1_000_000_000);
const PLAYERS = 25;
const TRAININGS = 80;

/** Eine ganze Saison: mehr als 16 000 Events und damit mehr, als KurrentDB auf einmal annimmt. */
function season() {
  const file = exportFile();
  const [team] = file.db.teams;
  const [player] = file.db.players;
  const training = file.db.matches[2];
  assert.ok(team && player && training);
  const rating = { ...emptyRating, status: 'present', grade: 2, fair: 1, attrs: { eff: 1, tech: 2, iq: 3, duel: 4, team: 5 } };
  file.db.teams = [{ ...team, name: `Import ${randomUUID()}` }];
  file.db.players = Array.from({ length: PLAYERS }, (_, index) => ({ ...player, id: `p${index}` }));
  file.db.matches = Array.from({ length: TRAININGS }, (_, index) => ({ ...training, id: `m${index}` }));
  const ratings = Object.fromEntries(file.db.players.map(({ id }) => [id, rating]));
  file.db.ratings = Object.fromEntries(file.db.matches.map(({ id }) => [id, ratings]));
  return parseExportFile(file)._unsafeUnwrap().teams;
}

it('importiert eine ganze Saison und lehnt dieselbe Datei danach ab', async () => {
  const client = KurrentDBClient.connectionString(url);
  const dataDir = await mkdtemp(join(tmpdir(), 'kaderblick-import-'));
  const files = new NodeFileStore(dataDir);
  const log = { info: () => undefined, error: () => undefined };
  const readModels = async () => (await currentReadModels(kurrentTeamEventSubscriber(client), log))._unsafeUnwrap();
  const importTeams = async (teams: ReturnType<typeof season>) => {
    const overview = await readModels();
    return new ImportService({
      repository: new KurrentTeamRepository(client),
      overview: { hasActiveTeamNamed: (name, year) => overview.hasActiveTeamNamed(name, year), lastTeamId: () => lastTeamId },
      teamFiles: new TeamFiles(files),
      playerFiles: new PlayerFiles(files),
      appointmentFiles: new AppointmentFiles(files),
    }).importTeams(teams);
  };

  try {
    const teams = season();
    const [imported] = (await importTeams(teams))._unsafeUnwrap();
    assert.ok(imported);
    assert.equal(imported.ratings, PLAYERS * TRAININGS);

    const team = (await readModels()).activeTeam(imported.teamId);
    assert.equal(team?.squad().length, PLAYERS);
    assert.equal(team.appointments().length, TRAININGS);

    assert.equal((await importTeams(teams))._unsafeUnwrapErr().type, 'DuplicateTeam');
  } finally {
    await client.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});
