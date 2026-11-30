import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_IMAGE_BYTES, parseJpeg } from '../src/repositories/jpeg.ts';

function jpegOfSize(bytes: number): Buffer {
  const data = Buffer.alloc(bytes);
  data.set([0xff, 0xd8, 0xff, 0xe0]);
  return data;
}

describe('parseJpeg', () => {
  it('nimmt ein JPEG bis genau 5 MB an', () => {
    const data = jpegOfSize(MAX_IMAGE_BYTES);
    assert.equal(parseJpeg(data)._unsafeUnwrap(), data);
  });

  it('weist ein Bild über 5 MB ab', () => {
    assert.deepEqual(parseJpeg(jpegOfSize(MAX_IMAGE_BYTES + 1))._unsafeUnwrapErr(), { type: 'ImageTooLarge' });
  });

  it('weist ein PNG ab', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.deepEqual(parseJpeg(png)._unsafeUnwrapErr(), { type: 'NotJpeg' });
  });

  it('weist leere und zu kurze Daten ab', () => {
    assert.deepEqual(parseJpeg(Buffer.alloc(0))._unsafeUnwrapErr(), { type: 'NotJpeg' });
    assert.deepEqual(parseJpeg(Buffer.from([0xff, 0xd8]))._unsafeUnwrapErr(), { type: 'NotJpeg' });
  });
});
