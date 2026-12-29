/** Längste Kante des Originals; hält die Datei sicher unter 5 MB (4.5.1). */
const MAX_ORIGINAL = 2000;
const CROP_SIZE = 512;
const QUALITY = 0.88;

export type ImagePair = { original: Blob; cropped: Blob };
/** Quadratischer Ausschnitt in Pixeln des Quellbilds; ragt er darüber hinaus, wird der Rand weiß. */
export type Crop = { x: number; y: number; size: number };

export async function loadImage(file: Blob): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = URL.createObjectURL(file);
  await image.decode();
  return image;
}

function toJpeg(source: HTMLImageElement, crop: { x: number; y: number; width: number; height: number }, width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas wird nicht unterstützt');
  // JPEG kennt keine Transparenz; ohne Hintergrund würde sie schwarz.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Bild nicht umwandelbar'))), 'image/jpeg', QUALITY);
  });
}

/** Wandelt jedes Bild in JPEG um und erzeugt Original und Zuschnitt. */
export async function toImagePair(image: HTMLImageElement, crop: Crop): Promise<ImagePair> {
  const { naturalWidth: width, naturalHeight: height } = image;
  const scale = Math.min(1, MAX_ORIGINAL / Math.max(width, height));
  return {
    original: await toJpeg(image, { x: 0, y: 0, width, height }, Math.round(width * scale), Math.round(height * scale)),
    cropped: await toJpeg(image, { x: crop.x, y: crop.y, width: crop.size, height: crop.size }, CROP_SIZE, CROP_SIZE),
  };
}

export function imageForm(pair: ImagePair, names = { original: 'original', cropped: 'cropped' }, data?: object): FormData {
  const form = new FormData();
  if (data) form.append('data', JSON.stringify(data));
  form.append(names.original, pair.original, 'original.jpg');
  form.append(names.cropped, pair.cropped, 'cropped.jpg');
  return form;
}
