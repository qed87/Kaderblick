import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { problemDetailsSchema } from '../plugins/errorHandler.ts';
import { type ImagePair, parseImagePair } from '../repositories/jpeg.ts';
import { positionSchema } from '../schemas/fieldValues.ts';
import { playerIdSchema, teamIdSchema } from '../schemas/ids.ts';
import { enteredProfileSchema } from '../schemas/playerProfile.ts';
import { squadPlayerSchema } from '../schemas/squadPlayer.ts';
import type { SquadService } from '../services/squadService.ts';
import { acceptMultipart, imagePartSchema, jsonPartSchema } from './multipart.ts';
import { replyNotModified, revisionTag, sendTeamError, setWritten } from './teamResponses.ts';

const teamParamsSchema = z.object({ teamId: z.coerce.number().pipe(teamIdSchema) });
const playerParamsSchema = teamParamsSchema.extend({ playerId: playerIdSchema });

const addPlayerBodySchema = z.strictObject({
  playerId: playerIdSchema,
  shirtNumber: z.number().int().min(1).max(99).nullable().optional(),
  position: positionSchema.nullable().optional(),
});

const newPlayerDataSchema = enteredProfileSchema.extend({
  shirtNumber: z.number().int().min(1).max(99).nullable().optional(),
  position: positionSchema.nullable().optional(),
});

const importBodySchema = z.strictObject({ sourceTeamId: teamIdSchema, playerIds: z.array(playerIdSchema) });

const squadChangeSchema = z.discriminatedUnion('field', [
  z.strictObject({ field: z.literal('shirtNumber'), value: z.number().int().min(1).max(99).nullable(), previous: z.number().int().nullable() }),
  z.strictObject({ field: z.literal('position'), value: positionSchema.nullable(), previous: positionSchema.nullable() }),
  z.strictObject({ field: z.literal('active'), value: z.boolean(), previous: z.boolean() }),
]);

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

export type SquadRoutesOptions = { squad: SquadService };

const errors = {
  400: problemDetailsSchema,
  401: problemDetailsSchema,
  404: problemDetailsSchema,
  409: problemDetailsSchema,
  422: problemDetailsSchema,
  500: problemDetailsSchema,
};

const imageErrors = { 413: problemDetailsSchema, 415: problemDetailsSchema };

/** Kader lesen und ändern (6.2.3). */
const squadRoutes: FastifyPluginAsyncZod<SquadRoutesOptions> = async (fastify, opts) => {
  await acceptMultipart(fastify);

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
      void reply.code(201).header('location', `${fastify.prefix}/teams/${teamId}/squad/${playerId}`);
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

      const { playerId, written } = created.value;
      setWritten(reply, written);
      void reply.code(201).header('location', `${fastify.prefix}/teams/${teamId}/squad/${playerId}`);
      return { playerId };
    },
  );

  fastify.post(
    '/teams/:teamId/squad/import',
    {
      schema: {
        summary: 'Spieler aus dem Kader eines anderen Teams übernehmen',
        params: teamParamsSchema,
        body: importBodySchema,
        response: { 200: z.object({ added: z.number().int() }), ...errors },
      },
    },
    async (request, reply) => {
      const { sourceTeamId, playerIds } = request.body;
      const imported = await opts.squad.importSquad(request.params.teamId, sourceTeamId, playerIds);
      if (imported.isErr()) return sendTeamError(request, reply, imported.error);
      setWritten(reply, imported.value.written);
      return { added: imported.value.added };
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
      const written = await opts.squad.changeSquadField(teamId, playerId, request.body);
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
      setWritten(reply, removed.value);
      return reply.code(204).send(null);
    },
  );
};

export default squadRoutes;
