import type { FastifyReply } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { problemDetailsSchema } from '../plugins/errorHandler.ts';
import type { Projection } from '../projections/projection.ts';
import { parseImagePair } from '../repositories/jpeg.ts';
import { playerIdSchema, teamIdSchema } from '../schemas/ids.ts';
import { enteredProfileSchema, playerProfileSchema } from '../schemas/playerProfile.ts';
import { playerSchema } from '../schemas/squadPlayer.ts';
import type { PlayerService, PlayerWritten } from '../services/playerService.ts';
import { acceptMultipart, imagePairBodySchema, imagePartSchema, imageQuerySchema } from './multipart.ts';
import { positionTag, replyNotModified, sendTeamError } from './teamResponses.ts';

const playerParamsSchema = z.object({ playerId: playerIdSchema });

const searchQuerySchema = z.object({
  search: z.string().trim().min(2).max(100),
  excludeTeamId: z.coerce.number().pipe(teamIdSchema).optional(),
});

const foundPlayerSchema = playerSchema.extend({
  teams: z.array(z.object({ teamId: teamIdSchema, name: z.string(), season: z.string() })),
});

const entered = enteredProfileSchema.shape;
const { strongFoot, birthDate } = playerProfileSchema.shape;

/** Ein Feld je Anfrage, mit dem zuletzt gesehenen Wert (6.1.3). */
const profileChangeSchema = z.discriminatedUnion('field', [
  z.strictObject({ field: z.literal('firstName'), value: entered.firstName, previous: z.string() }),
  z.strictObject({ field: z.literal('lastName'), value: entered.lastName, previous: z.string() }),
  z.strictObject({ field: z.literal('birthDate'), value: entered.birthDate, previous: birthDate }),
  z.strictObject({ field: z.literal('strongFoot'), value: strongFoot, previous: strongFoot }),
]);

const errors = {
  400: problemDetailsSchema,
  401: problemDetailsSchema,
  404: problemDetailsSchema,
  409: problemDetailsSchema,
  500: problemDetailsSchema,
};

const imageErrors = { 413: problemDetailsSchema, 415: problemDetailsSchema };

/** Profiländerungen betreffen mehrere Teams; einen `ETag` gibt es dafür nicht (6.1.4). */
function setPending(reply: FastifyReply, { projectionPending }: PlayerWritten): void {
  if (projectionPending) reply.header('x-projection-pending', 'true');
}

export type PlayerRoutesOptions = { players: PlayerService; projection: Pick<Projection, 'position'> };

/** Spielersuche, Profil und Foto, unabhängig vom Team (6.2.3). */
const playerRoutes: FastifyPluginAsyncZod<PlayerRoutesOptions> = async (fastify, opts) => {
  await acceptMultipart(fastify);

  fastify.get(
    '/players',
    {
      schema: {
        summary: 'Spieler aller nicht gelöschten Teams nach Vorname und Name suchen',
        querystring: searchQuerySchema,
        response: { 200: z.array(foundPlayerSchema), 304: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      if (replyNotModified(request, reply, positionTag(opts.projection.position))) return reply;
      const found = await opts.players.search(request.query.search, request.query.excludeTeamId);
      if (found.isErr()) return sendTeamError(request, reply, found.error);
      return found.value;
    },
  );

  fastify.patch(
    '/players/:playerId',
    {
      schema: {
        summary: 'Ein Feld des Profils ändern, gilt in allen Teams',
        params: playerParamsSchema,
        body: profileChangeSchema,
        response: { 200: playerSchema, ...errors },
      },
    },
    async (request, reply) => {
      const changed = await opts.players.changeProfile(request.params.playerId, request.body);
      if (changed.isErr()) return sendTeamError(request, reply, changed.error);
      setPending(reply, changed.value);
      return changed.value.player;
    },
  );

  fastify.put(
    '/players/:playerId',
    {
      schema: {
        summary: 'Beschädigtes Profil vollständig ersetzen',
        params: playerParamsSchema,
        body: enteredProfileSchema,
        response: { 200: playerSchema, ...errors },
      },
    },
    async (request, reply) => {
      const repaired = await opts.players.repairProfile(request.params.playerId, request.body);
      if (repaired.isErr()) return sendTeamError(request, reply, repaired.error);
      setPending(reply, repaired.value);
      return repaired.value.player;
    },
  );

  fastify.get(
    '/players/:playerId/photo',
    {
      schema: {
        summary: 'Foto als JPEG, zugeschnitten oder im Original',
        params: playerParamsSchema,
        querystring: imageQuerySchema,
        produces: ['image/jpeg'],
        response: { 200: imagePartSchema, ...errors },
      },
    },
    async (request, reply) => {
      const photo = await opts.players.readPhoto(request.params.playerId, request.query.variant);
      if (photo.isErr()) return sendTeamError(request, reply, photo.error);
      return reply.type('image/jpeg').send(photo.value);
    },
  );

  fastify.put(
    '/players/:playerId/photo',
    {
      schema: {
        summary: 'Foto hochladen',
        description: '`multipart/form-data` mit den Teilen `original` und `cropped` (JPEG, je bis 5 MB).',
        consumes: ['multipart/form-data'],
        params: playerParamsSchema,
        body: imagePairBodySchema,
        response: { 200: playerSchema, ...errors, ...imageErrors },
      },
    },
    async (request, reply) => {
      const photo = parseImagePair(request.body.original, request.body.cropped);
      if (photo.isErr()) return sendTeamError(request, reply, photo.error);

      const uploaded = await opts.players.uploadPhoto(request.params.playerId, photo.value);
      if (uploaded.isErr()) return sendTeamError(request, reply, uploaded.error);
      setPending(reply, uploaded.value);
      return uploaded.value.player;
    },
  );

  fastify.delete(
    '/players/:playerId/photo',
    {
      schema: {
        summary: 'Foto entfernen',
        params: playerParamsSchema,
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const removed = await opts.players.removePhoto(request.params.playerId);
      if (removed.isErr()) return sendTeamError(request, reply, removed.error);
      setPending(reply, removed.value);
      return reply.code(204).send(null);
    },
  );
};

export default playerRoutes;
