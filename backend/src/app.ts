import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { jsonSchemaTransform, serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import authentication from './plugins/authentication.ts';
import errorHandler from './plugins/errorHandler.ts';
import kurrentDb from './plugins/kurrentDb.ts';
import readModels from './plugins/readModels.ts';
import { AppointmentFiles } from './repositories/appointmentFiles.ts';
import { type FileStore, NodeFileStore } from './repositories/fileStore.ts';
import type { SubscribeToTeamEvents } from './repositories/kurrentTeamEvents.ts';
import { KurrentTeamRepository } from './repositories/kurrentTeamRepository.ts';
import { PlayerFiles } from './repositories/playerFiles.ts';
import { TeamFiles } from './repositories/teamFiles.ts';
import type { TeamRepository } from './repositories/teamRepository.ts';
import { TrainerSettingsFiles } from './repositories/trainerSettings.ts';
import sessionRoutes from './routes/session.ts';
import settingsRoutes from './routes/settings.ts';
import squadRoutes from './routes/squad.ts';
import matchRoutes from './routes/matches.ts';
import trainingRoutes from './routes/trainings.ts';
import statisticsRoutes from './routes/statistics.ts';
import csvRoutes from './routes/csv.ts';
import systemRoutes from './routes/system.ts';
import teamRoutes from './routes/teams.ts';
import { SettingsService } from './services/settingsService.ts';
import { SquadService } from './services/squadService.ts';
import { MatchService } from './services/matchService.ts';
import { TrainingService } from './services/trainingService.ts';
import { StatisticsService } from './services/statisticsService.ts';
import { CsvService } from './services/csvService.ts';
import { TeamService } from './services/teamService.ts';
import { TrainerDirectory } from './services/trainerDirectory.ts';

const API_PREFIX = '/api/v1';

export type AppOptions = {
  version: string;
  /** Quelle der Team-Events für die Read-Models; ohne Angabe KurrentDB. Tests setzen eine eigene ein. */
  subscribeToTeamEvents?: SubscribeToTeamEvents;
  /** Speicher der Teams; ohne Angabe KurrentDB. Tests setzen einen eigenen ein. */
  teamRepository?: TeamRepository;
  /** Ablage der Dateien; ohne Angabe das Dateisystem unter `DATA_DIR`. Tests setzen eine eigene ein. */
  fileStore?: FileStore;
};

async function app(fastify: FastifyInstance, opts: AppOptions) {
  fastify.setValidatorCompiler(validatorCompiler);
  fastify.setSerializerCompiler(serializerCompiler);

  await fastify.register(errorHandler);

  // Keine Antwort landet im Browser-Cache (Spezifikation 6.1.4), auch keine abgelehnte.
  fastify.addHook('onRequest', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
  });

  await fastify.register(kurrentDb);
  await fastify.register(readModels, { subscribe: opts.subscribeToTeamEvents });

  const trainers = new TrainerDirectory(fastify.config.trainers);
  const fileStore = opts.fileStore ?? new NodeFileStore(fastify.config.dataDir);
  const settings = new SettingsService(new TrainerSettingsFiles(fileStore), fastify.readModels);
  const teams = new TeamService({
    repository: opts.teamRepository ?? new KurrentTeamRepository(fastify.kurrentDb),
    waitForRevision: (teamId, revision) => fastify.projection.waitForRevision(teamId, revision),
    overview: fastify.readModels,
    files: new TeamFiles(fileStore),
    activateTeam: (trainerId, teamId) => settings.activate(trainerId, teamId),
  });
  const squad = new SquadService({
    repository: opts.teamRepository ?? new KurrentTeamRepository(fastify.kurrentDb),
    waitForRevision: (teamId, revision) => fastify.projection.waitForRevision(teamId, revision),
    readModels: fastify.readModels,
    playerFiles: new PlayerFiles(fileStore),
    appointmentFiles: new AppointmentFiles(fileStore),
  });

  const matches = new MatchService({
    repository: opts.teamRepository ?? new KurrentTeamRepository(fastify.kurrentDb),
    waitForRevision: (teamId, revision) => fastify.projection.waitForRevision(teamId, revision),
    readModels: fastify.readModels,
    appointmentFiles: new AppointmentFiles(fileStore),
  });

  await fastify.register(rateLimit, { global: false });
  await fastify.register(authentication, { sessionKey: fastify.config.sessionKey, trainers });

  if (fastify.config.nodeEnv === 'development') {
    await fastify.register(swagger, {
      openapi: { info: { title: 'Kaderblick API', version: opts.version } },
      transform: jsonSchemaTransform,
    });
    // Die Dokumentation gibt es nur in der Entwicklung, dort ohne Anmeldung.
    await fastify.register(async (docs) => {
      docs.addHook('onRoute', (route) => {
        route.config = { ...route.config, public: true };
      });
      await docs.register(swaggerUi, { routePrefix: `${API_PREFIX}/docs` });
    });
  }

  await fastify.register(systemRoutes, { prefix: API_PREFIX, version: opts.version });
  await fastify.register(sessionRoutes, { prefix: API_PREFIX, trainers });
  await fastify.register(settingsRoutes, { prefix: API_PREFIX, settings });
  await fastify.register(teamRoutes, {
    prefix: API_PREFIX,
    teams,
    overview: fastify.readModels,
    projection: fastify.projection,
  });
  await fastify.register(squadRoutes, {
    prefix: API_PREFIX,
    squad,
    projection: fastify.projection,
  });
  await fastify.register(matchRoutes, {
    prefix: API_PREFIX,
    matches,
    projection: fastify.projection,
  });
  const trainings = new TrainingService({
    repository: opts.teamRepository ?? new KurrentTeamRepository(fastify.kurrentDb),
    waitForRevision: (teamId, revision) => fastify.projection.waitForRevision(teamId, revision),
    readModels: fastify.readModels,
    appointmentFiles: new AppointmentFiles(fileStore),
  });
  await fastify.register(trainingRoutes, {
    prefix: API_PREFIX,
    trainings,
    projection: fastify.projection,
  });
  const statistics = new StatisticsService({
    readModels: fastify.readModels,
    playerFiles: new PlayerFiles(fileStore),
  });
  await fastify.register(statisticsRoutes, {
    prefix: API_PREFIX,
    statistics,
  });
  const csv = new CsvService({
    readModels: fastify.readModels,
    playerFiles: new PlayerFiles(fileStore),
    appointmentFiles: new AppointmentFiles(fileStore),
  });
  await fastify.register(csvRoutes, {
    prefix: API_PREFIX,
    csv,
  });
}

export default fp(app, { name: 'kaderblick-app', dependencies: ['kaderblick-config'] });
