/**
 * RGBA -> 8-bit luminance (BT.709 weights, same as the upstream wrapper's
 * convertToGrayscale, without its contrast stretch). The AprilTag C detector
 * consumes an image_u8 with stride == width, i.e. exactly this layout.
 */
export function rgbaToGrayscale(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  out?: Uint8Array,
): Uint8Array {
  const n = width * height;
  if (rgba.length < n * 4) {
    throw new RangeError(`RGBA buffer too small: ${rgba.length} < ${n * 4}`);
  }
  const gray = out && out.length === n ? out : new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    // Integer approximation of 0.2126 R + 0.7152 G + 0.0722 B (weights sum to 65536).
    gray[i] = (rgba[j] * 13933 + rgba[j + 1] * 46871 + rgba[j + 2] * 4732 + 32768) >> 16;
  }
  return gray;
}

/** Scale (w, h) down so the longer side is at most maxSide. Never upscales. */
export function fitWithin(width: number, height: number, maxSide: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxSide || longest === 0) return { width: Math.round(width), height: Math.round(height) };
  const s = maxSide / longest;
  return { width: Math.round(width * s), height: Math.round(height * s) };
}
