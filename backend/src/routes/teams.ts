import multipart from '@fastify/multipart';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { Result } from 'neverthrow';
import { z } from 'zod';
import { problemDetailsSchema } from '../plugins/errorHandler.ts';
import type { Projection } from '../projections/projection.ts';
import type { ReadModels } from '../projections/readModels.ts';
import { type ImagePair, type ImageVariant, MAX_IMAGE_BYTES, parseImagePair } from '../repositories/jpeg.ts';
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

/**
 * Result.fromThrowable() returns a lambda expression that Returns a Result-Object.
 */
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

/**
 * Ein Bild als Datei-Teil. Ob es ein JPEG ist, prüft die Route danach am Inhalt (`415`); zu große
 * Dateien lehnt schon das Multipart-Plugin ab (`413`).
 */
const imagePartSchema = z.instanceof(Buffer).meta({ type: 'string', format: 'binary' });

const createTeamBodySchema = z
  .object({
    data: jsonPartSchema.pipe(newTeamSchema),
    crestOriginal: imagePartSchema.optional(),
    crestCropped: imagePartSchema.optional(),
  })
  .refine((body) => (body.crestOriginal === undefined) === (body.crestCropped === undefined), {
    message: 'Original und Zuschnitt des Wappens werden nur zusammen geschickt.',
    path: ['crestCropped'],
  });

const crestBodySchema = z.object({ original: imagePartSchema, cropped: imagePartSchema });

const crestQuerySchema = z.object({ variant: z.enum(['cropped', 'original'] satisfies ImageVariant[]) });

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
  warnings: z.array(z.enum(['crest', 'coaches', 'activeTeam'])).optional(),
});

function changeField(teams: TeamService, teamId: number, change: TeamChange): Promise<Result<TeamWritten, TeamWriteError>> {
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

const imageErrors = { 413: problemDetailsSchema, 415: problemDetailsSchema };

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
        description:
          '`multipart/form-data` mit dem Teil `data` (JSON) und optional dem Wappen als `crestOriginal` und `crestCropped` (JPEG).',
        consumes: ['multipart/form-data'],
        body: createTeamBodySchema,
        response: { 201: createdTeamSchema, ...errors, ...imageErrors },
      },
    },
    async (request, reply) => {
      const { data, crestOriginal, crestCropped } = request.body;
      let crest: ImagePair | undefined;
      if (crestOriginal && crestCropped) {
        const parsed = parseImagePair(crestOriginal, crestCropped);
        if (parsed.isErr()) return sendTeamError(request, reply, parsed.error);
        crest = parsed.value;
      }

      const created = await opts.teams.createTeam(request.trainer.trainerId, data, crest);
      if (created.isErr()) return sendTeamError(request, reply, created.error);

      const { teamId, written, warnings } = created.value;
      for (const { part, error } of warnings) {
        request.log.error({ error, part }, 'Team angelegt, ein Teil konnte nicht gespeichert werden');
      }
      setWritten(reply, written);
      void reply.code(201).header('location', `${fastify.prefix}/teams/${teamId}`);
      return warnings.length === 0 ? { teamId } : { teamId, warnings: warnings.map(({ part }) => part) };
    },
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
    async (request, reply) => {
      const read = await opts.teams.readTeam(request.params.teamId);
      if (read.isErr()) return sendTeamError(request, reply, read.error);
      if (replyNotModified(request, reply, revisionTag(read.value.revision))) return reply;
      return read.value.team;
    },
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
      const written = await changeField(opts.teams, teamId, request.body);
      if (written.isErr()) return sendTeamError(request, reply, written.error);

      const read = await opts.teams.readTeam(teamId);
      if (read.isErr()) return sendTeamError(request, reply, read.error);

      setWritten(reply, written.value);
      return read.value.team;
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
    async (request, reply) => {
      const deleted = await opts.teams.deleteTeam(request.params.teamId);
      if (deleted.isErr()) return sendTeamError(request, reply, deleted.error);
      setWritten(reply, deleted.value);
      return reply.code(204).send(null);
    },
  );

  fastify.get(
    '/teams/:teamId/crest',
    {
      schema: {
        summary: 'Wappen als JPEG, zugeschnitten oder im Original',
        params: teamParamsSchema,
        querystring: crestQuerySchema,
        produces: ['image/jpeg'],
        response: { 200: imagePartSchema, 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const read = await opts.teams.readCrest(request.params.teamId, request.query.variant);
      if (read.isErr()) return sendTeamError(request, reply, read.error);
      if (replyNotModified(request, reply, revisionTag(read.value.revision))) return reply;
      return reply.type('image/jpeg').send(read.value.image);
    },
  );

  fastify.put(
    '/teams/:teamId/crest',
    {
      schema: {
        summary: 'Wappen hochladen',
        description: '`multipart/form-data` mit den Teilen `original` und `cropped` (JPEG, je bis 5 MB).',
        consumes: ['multipart/form-data'],
        params: teamParamsSchema,
        body: crestBodySchema,
        response: { 200: teamDetailSchema, ...errors, ...imageErrors },
      },
    },
    async (request, reply) => {
      const { teamId } = request.params;
      const crest = parseImagePair(request.body.original, request.body.cropped);
      if (crest.isErr()) return sendTeamError(request, reply, crest.error);

      const written = await opts.teams.uploadCrest(teamId, crest.value);
      if (written.isErr()) return sendTeamError(request, reply, written.error);

      const read = await opts.teams.readTeam(teamId);
      if (read.isErr()) return sendTeamError(request, reply, read.error);

      setWritten(reply, written.value);
      return read.value.team;
    },
  );

  fastify.delete(
    '/teams/:teamId/crest',
    {
      schema: {
        summary: 'Wappen entfernen',
        params: teamParamsSchema,
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const removed = await opts.teams.removeCrest(request.params.teamId);
      if (removed.isErr()) return sendTeamError(request, reply, removed.error);
      setWritten(reply, removed.value);
      return reply.code(204).send(null);
    },
  );
};

export default teamRoutes;
