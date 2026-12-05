/**
 * Perspective-correct the user-marked wall quadrilateral of a video frame with
 * OpenCV.js getPerspectiveTransform + warpPerspective (both verified present in
 * the bundled 5.0.0 build). Output aspect = real visible wall width / height,
 * so the image is not stretched when placed on the wall.
 * Returns null when the runtime lacks these functions (caller falls back to a
 * correctly proportioned photo panel of the original frame).
 */
import { loadOpenCv } from '../pose/opencv';
import type { NPoint } from '../home/types';

/* OpenCV.js has no TypeScript surface for these; keep the use narrow. */
type Cv = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function rectifiedSize(aspect: number, maxSide = 1024): { w: number; h: number } {
  const a = Math.max(0.05, Math.min(20, aspect));
  return a >= 1 ? { w: maxSide, h: Math.max(8, Math.round(maxSide / a)) } : { w: Math.max(8, Math.round(maxSide * a)), h: maxSide };
}

export async function rectifyAvailable(): Promise<boolean> {
  try {
    const cv = (await loadOpenCv()) as unknown as Cv;
    return typeof cv.getPerspectiveTransform === 'function' && typeof cv.warpPerspective === 'function' && typeof cv.matFromImageData === 'function';
  } catch {
    return false;
  }
}

async function decode(blob: Blob): Promise<ImageData> {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close?.();
  return ctx.getImageData(0, 0, c.width, c.height);
}

/**
 * @param corners normalised [bottom-left, bottom-right, top-right, top-left] of the visible wall area
 * @param aspect real width / height (metres) of that visible area
 */
export async function rectifyWall(frame: Blob, corners: NPoint[], aspect: number, maxSide = 1024): Promise<{ blob: Blob; width: number; height: number } | null> {
  if (!(await rectifyAvailable())) return null;
  const cv = (await loadOpenCv()) as unknown as Cv;
  const img = await decode(frame);
  const { w, h } = rectifiedSize(aspect, maxSide);
  const data = warpQuad(cv, img, corners, w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.putImageData(new ImageData(data, w, h), 0, 0);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.82));
  if (!blob) return null;
  return { blob, width: w, height: h };
}

/**
 * Warp the quad `corners` (normalised [BL, BR, TR, TL]) of an RGBA image into
 * a w×h RGBA image with OpenCV getPerspectiveTransform + warpPerspective.
 */
export function warpQuad(cv: Cv, img: { data: Uint8ClampedArray; width: number; height: number }, corners: NPoint[], w: number, h: number): Uint8ClampedArray<ArrayBuffer> {
  const px = corners.map((p) => [p.x * img.width, p.y * img.height]);
  // Destination: bottom-left, bottom-right, top-right, top-left of the output image (y down).
  const dstPts = [0, h, w, h, w, 0, 0, 0];
  const mats: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(m: T) => (mats.push(m), m);
  try {
    const src = keep(new cv.Mat(img.height, img.width, cv.CV_8UC4));
    src.data.set(img.data);
    const s = keep(cv.matFromArray(4, 1, cv.CV_32FC2, px.flat()));
    const d = keep(cv.matFromArray(4, 1, cv.CV_32FC2, dstPts));
    const M = keep(cv.getPerspectiveTransform(s, d));
    const out = keep(new cv.Mat());
    cv.warpPerspective(src, out, M, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 255));
    return new Uint8ClampedArray(out.data);
  } catch (e) {
    if (typeof e === 'number' && typeof cv.exceptionFromPtr === 'function') throw new Error(`OpenCV: ${cv.exceptionFromPtr(e).msg}`);
    throw e;
  } finally {
    for (const m of mats) m.delete();
  }
}
