import { err, ok, Result } from 'neverthrow';

/** Höchstgröße je Bild (Original und Zuschnitt einzeln), siehe 4.5.1. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Jede JPEG-Datei beginnt mit dem Marker SOI (`FF D8`), gefolgt vom nächsten Marker (`FF`). */
const JPEG_START = [0xff, 0xd8, 0xff];

declare const jpegBrand: unique symbol;

/** Bilddaten, die als JPEG bis 5 MB geprüft sind. Nur `parseJpeg` erzeugt diesen Typ. */
export type Jpeg = Buffer & { readonly [jpegBrand]: true };

/** Original und Zuschnitt eines Fotos oder Wappens; das Frontend schneidet zu (4.5.1). */
export type ImagePair = { original: Jpeg; cropped: Jpeg };
export type ImageVariant = keyof ImagePair;

export type ImageError = { type: 'ImageTooLarge' } | { type: 'NotJpeg' };

/**
 * Prüft nur Typ und Größe; das Backend bearbeitet Bilder nicht (4.5.1). Den Typ erkennt es am
 * Dateianfang, nicht an der Angabe des Clients.
 */
export function parseJpeg(data: Buffer): Result<Jpeg, ImageError> {
  if (data.length > MAX_IMAGE_BYTES) return err({ type: 'ImageTooLarge' });
  if (!JPEG_START.every((byte, index) => data[index] === byte)) return err({ type: 'NotJpeg' });
  return ok(data as Jpeg);
}

/** Prüft Original und Zuschnitt; der erste Fehler zählt. */
export function parseImagePair(original: Buffer, cropped: Buffer): Result<ImagePair, ImageError> {
  return Result.combine([parseJpeg(original), parseJpeg(cropped)]).map(([parsedOriginal, parsedCropped]) => ({
    original: parsedOriginal,
    cropped: parsedCropped,
  }));
}
