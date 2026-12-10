import multipart from '@fastify/multipart';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { Result, type ResultAsync } from 'neverthrow';
import { z } from 'zod';
import { problemDetailsSchema } from '../plugins/errorHandler.ts';
import type { Projection } from '../projections/projection.ts';
import type { ReadModels } from '../projections/readModels.ts';
import { MAX_IMAGE_BYTES } from '../repositories/jpeg.ts';
import { seasonFormatSchema } from '../schemas/fieldValues.ts';
import { teamIdSchema } from '../schemas/ids.ts';
import type { TeamService, TeamWriteError, TeamWritten } from '../services/teamService.ts';
import { positionTag, replyNotModified, revisionTag, sendTeamError, setWritten } from './teamResponses.ts';

// Felder eines Teams (4.5.1). Leerzeichen am Rand zählen nicht mit. Ob Name und Saison den Regeln
// des Teams genügen (nicht leer, Folgejahr), prüft das Team selbst (`422`).
const nameSchema = z.string().trim().max(100);
const tierSchema = z.string().trim().max(50).nullable();
const coachesSchema = z.string().trim().max(500).nullable();

const newTeamSchema = z.strictObject({
  name: nameSchema,
  season: seasonFormatSchema,
  tier: tierSchema.default(null),
  coaches: coachesSchema.default(null),
});

const parseJson = Result.fromThrowable((text: string): unknown => JSON.parse(text));

/** Der Teil `data` eines `multipart/form-data`-Requests: JSON als Text. */
const jsonPartSchema = z.string().transform((text, ctx) =>
  parseJson(text).match(
    (value) => value,
    () => {
      ctx.addIssue({ code: 'custom', message: 'Der Teil enthält kein gültiges JSON.' });
      return z.NEVER;
    },
  ),
);

const createTeamBodySchema = z.object({ data: jsonPartSchema.pipe(newTeamSchema) });

/** Ein Feld je Anfrage, mit dem zuletzt gesehenen Wert (6.1.3). */
const teamChangeSchema = z.discriminatedUnion('field', [
  z.strictObject({ field: z.literal('name'), value: nameSchema, previous: z.string() }),
  z.strictObject({ field: z.literal('season'), value: seasonFormatSchema, previous: z.string() }),
  z.strictObject({ field: z.literal('tier'), value: tierSchema, previous: z.string().nullable() }),
  z.strictObject({ field: z.literal('coaches'), value: coachesSchema, previous: z.string().nullable() }),
]);
type TeamChange = z.infer<typeof teamChangeSchema>;

const teamParamsSchema = z.object({ teamId: z.coerce.number().pipe(teamIdSchema) });

const teamListEntrySchema = z.object({
  teamId: teamIdSchema,
  name: z.string(),
  season: z.string(),
  tier: z.string().nullable(),
  hasCrest: z.boolean(),
});

const teamDetailSchema = teamListEntrySchema.extend({
  coaches: z.string().nullable(),
  playerCount: z.number().int(),
  matchCount: z.number().int(),
  trainingCount: z.number().int(),
});

const createdTeamSchema = z.object({
  teamId: teamIdSchema,
  /** Teile, die nach dem Anlegen nicht gespeichert werden konnten (4.5.1). */
  warnings: z.array(z.enum(['coaches', 'activeTeam'])).optional(),
});

function changeField(teams: TeamService, teamId: number, change: TeamChange): ResultAsync<TeamWritten, TeamWriteError> {
  switch (change.field) {
    case 'name':
      return teams.renameTeam(teamId, change.value, change.previous);
    case 'season':
      return teams.changeSeason(teamId, change.value, change.previous);
    case 'tier':
      return teams.changeTier(teamId, change.value, change.previous);
    case 'coaches':
      return change.value === null
        ? teams.removeCoaches(teamId, change.previous)
        : teams.changeCoaches(teamId, change.value, change.previous);
  }
}

export type TeamRoutesOptions = {
  teams: TeamService;
  overview: Pick<ReadModels, 'activeTeams'>;
  projection: Pick<Projection, 'position'>;
};

const errors = {
  400: problemDetailsSchema,
  401: problemDetailsSchema,
  404: problemDetailsSchema,
  409: problemDetailsSchema,
  422: problemDetailsSchema,
  500: problemDetailsSchema,
};

/** Teams anlegen, lesen, ändern und löschen (6.2.2). */
const teamRoutes: FastifyPluginAsyncZod<TeamRoutesOptions> = async (fastify, opts) => {
  await fastify.register(multipart, { attachFieldsToBody: 'keyValues', limits: { fileSize: MAX_IMAGE_BYTES } });

  fastify.get(
    '/teams',
    {
      schema: {
        summary: 'Alle nicht gelöschten Teams, neueste Saison zuerst',
        response: { 200: z.array(teamListEntrySchema), 304: z.null(), 401: problemDetailsSchema },
      },
    },
    async (request, reply) => {
      if (replyNotModified(request, reply, positionTag(opts.projection.position))) return reply;
      return opts.overview.activeTeams();
    },
  );

  fastify.post(
    '/teams',
    {
      schema: {
        summary: 'Team anlegen',
        description: '`multipart/form-data` mit dem Teil `data` (JSON).',
        consumes: ['multipart/form-data'],
        body: createTeamBodySchema,
        response: { 201: createdTeamSchema, ...errors },
      },
    },
    async (request, reply) =>
      opts.teams.createTeam(request.trainer.trainerId, request.body.data).match(
        ({ teamId, written, warnings }) => {
          for (const { part, error } of warnings) {
            request.log.error({ error, part }, 'Team angelegt, ein Teil konnte nicht gespeichert werden');
          }
          setWritten(reply, written);
          void reply.code(201).header('location', `${fastify.prefix}/teams/${teamId}`);
          return warnings.length === 0 ? { teamId } : { teamId, warnings: warnings.map(({ part }) => part) };
        },
        (error) => sendTeamError(request, reply, error),
      ),
  );

  fastify.get(
    '/teams/:teamId',
    {
      schema: {
        summary: 'Teamdaten mit Trainerangabe und Kennzahlen',
        params: teamParamsSchema,
        response: { 200: teamDetailSchema, 304: z.null(), ...errors },
      },
    },
    async (request, reply) =>
      opts.teams.readTeam(request.params.teamId).match(
        ({ team, revision }) => (replyNotModified(request, reply, revisionTag(revision)) ? reply : team),
        (error) => sendTeamError(request, reply, error),
      ),
  );

  fastify.patch(
    '/teams/:teamId',
    {
      schema: {
        summary: 'Ein Feld des Teams ändern',
        params: teamParamsSchema,
        body: teamChangeSchema,
        response: { 200: teamDetailSchema, ...errors },
      },
    },
    async (request, reply) => {
      const { teamId } = request.params;
      return changeField(opts.teams, teamId, request.body)
        .andThen((written) => opts.teams.readTeam(teamId).map(({ team }) => ({ written, team })))
        .match(
          ({ written, team }) => {
            setWritten(reply, written);
            return team;
          },
          (error) => sendTeamError(request, reply, error),
        );
    },
  );

  fastify.delete(
    '/teams/:teamId',
    {
      schema: {
        summary: 'Team löschen',
        params: teamParamsSchema,
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) =>
      opts.teams.deleteTeam(request.params.teamId).match(
        () => reply.code(204).send(null),
        (error) => sendTeamError(request, reply, error),
      ),
  );
};

export default teamRoutes;
