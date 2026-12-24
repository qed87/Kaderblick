import multipart from '@fastify/multipart';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { Result } from 'neverthrow';
import { z } from 'zod';
import { problemDetailsSchema } from '../plugins/errorHandler.ts';
import type { Projection } from '../projections/projection.ts';
import { type ImagePair, type ImageVariant, MAX_IMAGE_BYTES, parseImagePair } from '../repositories/jpeg.ts';
import { positionSchema, strongFootSchema } from '../schemas/fieldValues.ts';
import { playerIdSchema, teamIdSchema } from '../schemas/ids.ts';
import { playerProfileSchema } from '../schemas/playerProfile.ts';
import type { SquadFieldChange, SquadService, SquadServiceError, SquadWritten } from '../services/squadService.ts';
import { replyNotModified, revisionTag, sendTeamError, setWritten } from './teamResponses.ts';

const teamParamsSchema = z.object({ teamId: z.coerce.number().pipe(teamIdSchema) });
const playerParamsSchema = teamParamsSchema.extend({ playerId: playerIdSchema });

const addPlayerBodySchema = z.strictObject({
  playerId: playerIdSchema,
  shirtNumber: z.number().int().min(1).max(99).nullable().optional(),
  position: positionSchema.nullable().optional(),
});

/** Dieselben Regeln wie für `profile.json`: Was hier angenommen wird, lässt sich auch wieder lesen. */
const newPlayerDataSchema = z.strictObject({
  ...playerProfileSchema.shape,
  shirtNumber: z.number().int().min(1).max(99).nullable().optional(),
  position: positionSchema.nullable().optional(),
});

const squadChangeSchema = z.discriminatedUnion('field', [
  z.strictObject({ field: z.literal('shirtNumber'), value: z.number().int().min(1).max(99).nullable(), previous: z.number().int().nullable() }),
  z.strictObject({ field: z.literal('position'), value: positionSchema.nullable(), previous: positionSchema.nullable() }),
  z.strictObject({ field: z.literal('active'), value: z.boolean(), previous: z.boolean() }),
]);

const parseJson = Result.fromThrowable((text: string): unknown => JSON.parse(text));

const jsonPartSchema = z.string().transform((text, ctx) =>
  parseJson(text).match(
    (value) => value,
    () => {
      ctx.addIssue({ code: 'custom', message: 'Der Teil enthält kein gültiges JSON.' });
      return z.NEVER;
    },
  ),
);

const imagePartSchema = z.instanceof(Buffer).meta({ type: 'string', format: 'binary' });

const createPlayerBodySchema = z
  .object({
    data: jsonPartSchema.pipe(newPlayerDataSchema),
    photoOriginal: imagePartSchema.optional(),
    photoCropped: imagePartSchema.optional(),
  })
  .refine((body) => (body.photoOriginal === undefined) === (body.photoCropped === undefined), {
    message: 'Original und Zuschnitt des Fotos werden nur zusammen geschickt.',
    path: ['photoCropped'],
  });

const squadPlayerSchema = z.object({
  playerId: playerIdSchema,
  shirtNumber: z.number().int().nullable(),
  position: positionSchema.nullable(),
  active: z.boolean(),
  firstName: z.string(),
  lastName: z.string(),
  birthDate: z.string().nullable(),
  strongFoot: strongFootSchema.nullable(),
  hasPhoto: z.boolean(),
});

export type SquadRoutesOptions = {
  squad: SquadService;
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

/** Kader lesen, bestehenden oder neuen Spieler hinzufügen (6.2.3). */
const squadRoutes: FastifyPluginAsyncZod<SquadRoutesOptions> = async (fastify, opts) => {
  await fastify.register(multipart, { attachFieldsToBody: 'keyValues', limits: { fileSize: MAX_IMAGE_BYTES } });

  fastify.get(
    '/teams/:teamId/squad',
    {
      schema: {
        summary: 'Kader mit Profildaten',
        params: teamParamsSchema,
        response: { 200: z.array(squadPlayerSchema), 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const read = await opts.squad.readSquad(request.params.teamId);
      if (read.isErr()) return sendTeamError(request, reply, read.error);
      const { unreadableProfiles } = read.value;
      if (unreadableProfiles.length > 0) request.log.error({ playerIds: unreadableProfiles }, 'Profildateien sind nicht lesbar');
      if (replyNotModified(request, reply, revisionTag(read.value.revision))) return reply;
      return read.value.squad;
    },
  );

  fastify.post(
    '/teams/:teamId/squad',
    {
      schema: {
        summary: 'Bestehenden Spieler dem Kader hinzufügen',
        params: teamParamsSchema,
        body: addPlayerBodySchema,
        response: { 201: z.object({ playerId: playerIdSchema }), ...errors },
      },
    },
    async (request, reply) => {
      const { teamId } = request.params;
      const { playerId, shirtNumber, position } = request.body;

      const added = await opts.squad.addExistingPlayer(teamId, playerId, shirtNumber, position);
      if (added.isErr()) return sendTeamError(request, reply, added.error);

      setWritten(reply, added.value);
      void reply.code(201);
      return { playerId };
    },
  );

  fastify.post(
    '/teams/:teamId/squad/player',
    {
      schema: {
        summary: 'Neuen Spieler anlegen und dem Kader hinzufügen',
        description:
          '`multipart/form-data` mit dem Teil `data` (JSON) und optional dem Foto als `photoOriginal` und `photoCropped` (JPEG).',
        consumes: ['multipart/form-data'],
        params: teamParamsSchema,
        body: createPlayerBodySchema,
        response: { 201: z.object({ playerId: playerIdSchema }), ...errors, ...imageErrors },
      },
    },
    async (request, reply) => {
      const { teamId } = request.params;
      const { data, photoOriginal, photoCropped } = request.body;

      let photo: ImagePair | undefined;
      if (photoOriginal && photoCropped) {
        const parsed = parseImagePair(photoOriginal, photoCropped);
        if (parsed.isErr()) return sendTeamError(request, reply, parsed.error);
        photo = parsed.value;
      }

      const created = await opts.squad.createAndAddPlayer(teamId, data, photo);
      if (created.isErr()) return sendTeamError(request, reply, created.error);

      setWritten(reply, created.value.written);
      void reply.code(201);
      return { playerId: created.value.playerId };
    },
  );

  fastify.patch(
    '/teams/:teamId/squad/:playerId',
    {
      schema: {
        summary: 'Ein Feld eines Kaderspielers ändern',
        params: playerParamsSchema,
        body: squadChangeSchema,
        response: { 200: squadPlayerSchema, ...errors },
      },
    },
    async (request, reply) => {
      const { teamId, playerId } = request.params;
      const written = await opts.squad.changeSquadField(teamId, playerId, request.body as SquadFieldChange);
      if (written.isErr()) return sendTeamError(request, reply, written.error);

      const read = await opts.squad.readSquad(teamId);
      if (read.isErr()) return sendTeamError(request, reply, read.error);
      const player = read.value.squad.find((p) => p.playerId === playerId);
      if (!player) return sendTeamError(request, reply, { type: 'PlayerNotInSquad', playerId });

      setWritten(reply, written.value);
      return player;
    },
  );

  fastify.delete(
    '/teams/:teamId/squad/:playerId',
    {
      schema: {
        summary: 'Spieler aus dem Kader entfernen',
        params: playerParamsSchema,
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const removed = await opts.squad.removeFromSquad(request.params.teamId, request.params.playerId);
      if (removed.isErr()) return sendTeamError(request, reply, removed.error);
      return reply.code(204).send(null);
    },
  );
};

export default squadRoutes;
