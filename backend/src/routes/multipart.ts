import multipart from '@fastify/multipart';
import type { FastifyInstance } from 'fastify';
import { Result } from 'neverthrow';
import { z } from 'zod';
import { type ImageVariant, MAX_IMAGE_BYTES } from '../repositories/jpeg.ts';

/** Nimmt `multipart/form-data` an; zu große Dateien lehnt schon das Plugin ab (`413`). */
export async function acceptMultipart(fastify: FastifyInstance): Promise<void> {
  await fastify.register(multipart, { attachFieldsToBody: 'keyValues', limits: { fileSize: MAX_IMAGE_BYTES } });
}

const parseJson = Result.fromThrowable((text: string): unknown => JSON.parse(text));

/** Der Teil `data` eines `multipart/form-data`-Requests: JSON als Text. */
export const jsonPartSchema = z.string().transform((text, ctx) =>
  parseJson(text).match(
    (value) => value,
    () => {
      ctx.addIssue({ code: 'custom', message: 'Der Teil enthält kein gültiges JSON.' });
      return z.NEVER;
    },
  ),
);

/** Ein Bild als Datei-Teil. Ob es ein JPEG ist, prüft die Route danach am Inhalt (`415`). */
export const imagePartSchema = z.instanceof(Buffer).meta({ type: 'string', format: 'binary' });

/** Hochladen eines Bildes: Original und Zuschnitt (6.1.3). */
export const imagePairBodySchema = z.object({ original: imagePartSchema, cropped: imagePartSchema });

export const imageQuerySchema = z.object({ variant: z.enum(['cropped', 'original'] satisfies ImageVariant[]) });
