import { describe, expect, it } from 'vitest';
import { fitWithin, rgbaToGrayscale } from './grayscale';

describe('rgbaToGrayscale', () => {
  it('maps black, white and primaries with BT.709 weights', () => {
    const rgba = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]);
    const g = rgbaToGrayscale(rgba, 5, 1);
    expect(Array.from(g)).toEqual([0, 255, Math.round(255 * 0.2126), Math.round(255 * 0.7152), Math.round(255 * 0.0722)]);
  });

  it('produces width*height bytes (stride == width, as the C detector expects)', () => {
    const g = rgbaToGrayscale(new Uint8ClampedArray(7 * 3 * 4), 7, 3);
    expect(g.length).toBe(21);
  });

  it('rejects undersized buffers', () => {
    expect(() => rgbaToGrayscale(new Uint8ClampedArray(10), 2, 2)).toThrow(RangeError);
  });
});

describe('fitWithin', () => {
  it('downscales preserving aspect', () => {
    expect(fitWithin(1920, 1080, 1280)).toEqual({ width: 1280, height: 720 });
    expect(fitWithin(1080, 1920, 1280)).toEqual({ width: 720, height: 1280 });
  });
  it('never upscales', () => {
    expect(fitWithin(640, 480, 1280)).toEqual({ width: 640, height: 480 });
  });
});
