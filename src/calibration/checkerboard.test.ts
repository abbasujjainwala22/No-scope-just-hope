/**
 * Checkerboard detector against rendered ground truth.
 * Tolerance (documented): median corner error < 0.2 px and max < 0.5 px on
 * 3x3-supersampled renders with +-3 grey-level noise (render anti-aliasing
 * itself contributes ~0.05-0.1 px).
 */
import { describe, expect, it } from 'vitest';
import { coverage, detectCheckerboard, isRedundant, viewDescriptor } from './checkerboard';
import { checkerPattern, renderPlane, rodriguesS, standardViews, trueInnerCorners, type SynthCamera } from './syntheticBoard';

// 640x360 keeps render time low; geometry identical to a 1280x720 camera at half scale.
const cam: SynthCamera = { width: 640, height: 360, fx: 500, fy: 500, cx: 319.5, cy: 179.5, dist: [0.05, -0.1, 0, 0, 0] };
const pattern = checkerPattern(10, 7, 25);

function errors(found: { x: number; y: number }[], truth: { x: number; y: number }[]) {
  const e1 = found.map((p, i) => Math.hypot(p.x - truth[i].x, p.y - truth[i].y));
  const rev = [...truth].reverse();
  const e2 = found.map((p, i) => Math.hypot(p.x - rev[i].x, p.y - rev[i].y));
  const pick = Math.max(...e1) < Math.max(...e2) ? e1 : e2;
  return { median: [...pick].sort((a, b) => a - b)[pick.length >> 1], max: Math.max(...pick) };
}

describe('checkerboard detection (synthetic, distorted lens)', () => {
  const views = standardViews();
  for (const [i, v] of views.slice(0, 6).entries()) {
    it(`view ${i}: finds all 54 inner corners with subpixel accuracy`, () => {
      const R = rodriguesS(v.r);
      const img = renderPlane(cam, R, v.t, pattern, 3, 3, i + 1);
      const res = detectCheckerboard(img, cam.width, cam.height, 9, 6);
      expect(res.found, res.found ? '' : res.reason).toBe(true);
      if (!res.found) return;
      expect(res.corners).toHaveLength(54);
      const e = errors(res.corners, trueInnerCorners(cam, R, v.t, 9, 6, 25));
      expect(e.median).toBeLessThan(0.2);
      expect(e.max).toBeLessThan(0.5);
      expect(res.blurPx).toBeLessThan(2);
    }, 60000);
  }

  it('reports not found for a partially visible board', () => {
    const v = { r: [0, 0, 0] as [number, number, number], t: [100, -62.5, 300] as [number, number, number] };
    const img = renderPlane(cam, rodriguesS(v.r), v.t, pattern, 2);
    const res = detectCheckerboard(img, cam.width, cam.height, 9, 6);
    expect(res.found).toBe(false);
  }, 60000);

  it('reports not found for an empty frame', () => {
    const res = detectCheckerboard(new Uint8Array(640 * 360).fill(200), 640, 360);
    expect(res.found).toBe(false);
  });

  it('flags a blurred board via edge rise width', () => {
    const v = standardViews()[0];
    const R = rodriguesS(v.r);
    const img = renderPlane(cam, R, v.t, pattern, 3);
    // Box blur radius 3 (7 px kernel).
    const w = cam.width, h = cam.height, b = new Uint8Array(w * h), r = 3;
    const tmp = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let s = 0, n = 0;
        for (let k = -r; k <= r; k++) if (x + k >= 0 && x + k < w) (s += img[y * w + x + k]), n++;
        tmp[y * w + x] = s / n;
      }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let s = 0, n = 0;
        for (let k = -r; k <= r; k++) if (y + k >= 0 && y + k < h) (s += tmp[(y + k) * w + x]), n++;
        b[y * w + x] = Math.round(s / n);
      }
    const sharp = detectCheckerboard(img, w, h);
    const blurred = detectCheckerboard(b, w, h);
    expect(sharp.found && blurred.found).toBe(true);
    if (sharp.found && blurred.found) expect(blurred.blurPx).toBeGreaterThan(sharp.blurPx + 2);
  }, 60000);
});

describe('view bookkeeping', () => {
  it('redundancy and coverage', () => {
    const vs = standardViews();
    const ds = vs.map((v) => {
      const R = rodriguesS(v.r);
      return viewDescriptor(trueInnerCorners(cam, R, v.t, 9, 6, 25), 9, 6, cam.width, cam.height);
    });
    expect(isRedundant(ds[0], [ds[0]])).toBe(true);
    expect(isRedundant(ds[1], [ds[0]])).toBe(false);
    const cv = coverage(vs.map((v) => ({ corners: trueInnerCorners(cam, rodriguesS(v.r), v.t, 9, 6, 25) })), cam.width, cam.height);
    expect(cv).toBeGreaterThan(0.5);
  });
});
