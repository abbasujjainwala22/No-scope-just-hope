/** Synthetic ground-truth helpers for tests (no randomness unless seeded). */
import type { Point2, TagDetection } from '../detection/types';
import type { FrameIntrinsics, Mat3, Vec3T } from '../geometry/types';
import { projectPoint, rodrigues, tagObjectPoints } from './poseMath';

export function syntheticDetection(
  K: FrameIntrinsics,
  R: Mat3,
  t: Vec3T,
  tagSizeMm: number,
  opts: { id?: number; noisePx?: number; seed?: number } = {},
): TagDetection {
  let s = opts.seed ?? 1;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  const n = opts.noisePx ?? 0;
  const corners = tagObjectPoints(tagSizeMm).map((X) => {
    const p = projectPoint(X, R, t, K);
    return { x: p.x + rand() * n, y: p.y + rand() * n };
  }) as [Point2, Point2, Point2, Point2];
  const c = projectPoint([0, 0, 0], R, t, K);
  return { id: opts.id ?? 3, family: 'tag36h11', familyId: 0, center: c, corners, decisionMargin: 100, hamming: 0, rotation: 0 };
}

export const rotFromRvec = (r: Vec3T): Mat3 => rodrigues(r);

/** Rotation by `deg` about a camera axis. */
export function axisRotation(axis: 'x' | 'y' | 'z', deg: number): Mat3 {
  const a = (deg * Math.PI) / 180;
  const v: Vec3T = axis === 'x' ? [a, 0, 0] : axis === 'y' ? [0, a, 0] : [0, 0, a];
  return rodrigues(v);
}
