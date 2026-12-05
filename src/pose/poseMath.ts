/**
 * Pure TypeScript geometry used around OpenCV (no OpenCV dependency).
 * Row-major 3x3 matrices. Conventions: see src/geometry/types.ts.
 */
import type { Point2 } from '../detection/types';
import type { EulerZYX, FrameIntrinsics, Mat3, Vec3T } from '../geometry/types';

/**
 * 3D tag corners (mm) in the order the AprilTag detector reports them.
 * Identical to AprilTag's apriltag_pose.c and to the order OpenCV's
 * SOLVEPNP_IPPE_SQUARE requires:
 *   p0 (−s/2, +s/2, 0), p1 (+s/2, +s/2, 0), p2 (+s/2, −s/2, 0), p3 (−s/2, −s/2, 0)
 */
export function tagObjectPoints(tagSizeMm: number): [Vec3T, Vec3T, Vec3T, Vec3T] {
  const h = tagSizeMm / 2;
  return [
    [-h, h, 0],
    [h, h, 0],
    [h, -h, 0],
    [-h, -h, 0],
  ];
}

export const matMul = (a: Mat3, b: Mat3): Mat3 => {
  const r = new Array(9).fill(0) as Mat3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
};
export const transpose = (m: Mat3): Mat3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
export const matVec = (m: Mat3, v: Vec3T): Vec3T => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];
export const norm = (v: Vec3T) => Math.hypot(v[0], v[1], v[2]);
const dot = (a: Vec3T, b: Vec3T) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3T, b: Vec3T): Vec3T => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Axis-angle vector → rotation matrix. */
export function rodrigues(r: Vec3T): Mat3 {
  const th = norm(r);
  if (th < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const [x, y, z] = [r[0] / th, r[1] / th, r[2] / th];
  const c = Math.cos(th), s = Math.sin(th), C = 1 - c;
  return [c + x * x * C, x * y * C - z * s, x * z * C + y * s, y * x * C + z * s, c + y * y * C, y * z * C - x * s, z * x * C - y * s, z * y * C + x * s, c + z * z * C];
}

/** Rotation matrix → axis-angle vector. */
export function rotationToRvec(R: Mat3): Vec3T {
  const q = rotationToQuaternion(R);
  const s = Math.hypot(q[1], q[2], q[3]);
  if (s < 1e-12) return [0, 0, 0];
  const th = 2 * Math.atan2(s, q[0]);
  return [(q[1] / s) * th, (q[2] / s) * th, (q[3] / s) * th];
}

/** Unit quaternion [w, x, y, z] with w ≥ 0. */
export function rotationToQuaternion(R: Mat3): [number, number, number, number] {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = R;
  const tr = m00 + m11 + m22;
  let w: number, x: number, y: number, z: number;
  if (tr > 0) {
    const S = Math.sqrt(tr + 1) * 2;
    w = 0.25 * S; x = (m21 - m12) / S; y = (m02 - m20) / S; z = (m10 - m01) / S;
  } else if (m00 > m11 && m00 > m22) {
    const S = Math.sqrt(1 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / S; x = 0.25 * S; y = (m01 + m10) / S; z = (m02 + m20) / S;
  } else if (m11 > m22) {
    const S = Math.sqrt(1 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / S; x = (m01 + m10) / S; y = 0.25 * S; z = (m12 + m21) / S;
  } else {
    const S = Math.sqrt(1 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / S; x = (m02 + m20) / S; y = (m12 + m21) / S; z = 0.25 * S;
  }
  const n = Math.hypot(w, x, y, z);
  const sgn = w < 0 ? -1 : 1;
  return [(sgn * w) / n, (sgn * x) / n, (sgn * y) / n, (sgn * z) / n];
}

/** R = Rz·Ry·Rx (camera axes). Degrees. */
export function rotationToEulerZYX(R: Mat3): EulerZYX {
  const r20 = Math.max(-1, Math.min(1, R[6]));
  const ry = Math.asin(-r20);
  const gimbalLock = Math.abs(r20) > 0.9999;
  let rx: number, rz: number;
  if (!gimbalLock) {
    rx = Math.atan2(R[7], R[8]);
    rz = Math.atan2(R[3], R[0]);
  } else {
    rx = 0;
    rz = Math.atan2(-R[1], R[4]);
  }
  const d = 180 / Math.PI;
  return { rxDeg: rx * d, ryDeg: ry * d, rzDeg: rz * d, gimbalLock };
}

/** Angle between two rotations, degrees. */
export function rotationAngleBetweenDeg(a: Mat3, b: Mat3): number {
  const m = matMul(transpose(a), b);
  const c = Math.max(-1, Math.min(1, (m[0] + m[4] + m[8] - 1) / 2));
  return (Math.acos(c) * 180) / Math.PI;
}

/** Inverse rigid transform: pose of the camera in the tag frame. */
export function invertPose(R: Mat3, t: Vec3T): { rotationMatrix: Mat3; positionMm: Vec3T } {
  const Rt = transpose(R);
  const p = matVec(Rt, t);
  return { rotationMatrix: Rt, positionMm: [-p[0], -p[1], -p[2]] };
}

/** Pinhole projection with OpenCV's 5-parameter distortion (k1,k2,p1,p2,k3). */
export function projectPoint(X: Vec3T, R: Mat3, t: Vec3T, K: FrameIntrinsics): Point2 {
  const c = matVec(R, X);
  const x = (c[0] + t[0]) / (c[2] + t[2]);
  const y = (c[1] + t[1]) / (c[2] + t[2]);
  const [k1, k2, p1, p2, k3] = K.distortion;
  const r2 = x * x + y * y;
  const radial = 1 + k1 * r2 + k2 * r2 * r2 + k3 * r2 * r2 * r2;
  const xd = x * radial + 2 * p1 * x * y + p2 * (r2 + 2 * x * x);
  const yd = y * radial + p1 * (r2 + 2 * y * y) + 2 * p2 * x * y;
  return { x: K.fx * xd + K.cx, y: K.fy * yd + K.cy };
}

/** Camera-frame depth of each tag corner. */
export function cornerDepths(R: Mat3, t: Vec3T, tagSizeMm: number): number[] {
  return tagObjectPoints(tagSizeMm).map((X) => matVec(R, X)[2] + t[2]);
}

export function reprojectionStats(observed: Point2[], projected: Point2[]): { rmsPx: number; maxPx: number } {
  let s = 0, mx = 0;
  for (let i = 0; i < observed.length; i++) {
    const e = Math.hypot(observed[i].x - projected[i].x, observed[i].y - projected[i].y);
    s += e * e;
    mx = Math.max(mx, e);
  }
  return { rmsPx: Math.sqrt(s / observed.length), maxPx: mx };
}

/**
 * Second planar-pose hypothesis: reflect the tag normal about the line of
 * sight to the tag centre (the classic planar ambiguity) and rotate the
 * current solution accordingly. Used as a starting point for LM refinement.
 */
export function flippedRotation(R: Mat3, t: Vec3T): Mat3 {
  const n: Vec3T = [R[2], R[5], R[8]]; // tag z-axis in camera frame
  const tn = norm(t);
  const v: Vec3T = [t[0] / tn, t[1] / tn, t[2] / tn];
  const k = 2 * dot(n, v);
  const n2: Vec3T = [k * v[0] - n[0], k * v[1] - n[1], k * v[2] - n[2]];
  const axis = cross(n, n2);
  const s = norm(axis);
  const c = Math.max(-1, Math.min(1, dot(n, n2)));
  if (s < 1e-9) return R;
  const ang = Math.atan2(s, c);
  const Rd = rodrigues([(axis[0] / s) * ang, (axis[1] / s) * ang, (axis[2] / s) * ang]);
  return matMul(Rd, R);
}

export type CornerCheck = { ok: true } | { ok: false; reason: string };

/** Reject corner sets that cannot represent a real tag. */
export function validateCorners(corners: Point2[], width: number, height: number, minEdgePx = 8): CornerCheck {
  if (corners.length !== 4) return { ok: false, reason: 'Need exactly 4 corners' };
  if (!(width > 0 && height > 0)) return { ok: false, reason: 'Invalid frame size' };
  for (const p of corners) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return { ok: false, reason: 'Non-finite corner coordinate' };
    if (p.x < -1 || p.y < -1 || p.x > width + 1 || p.y > height + 1) return { ok: false, reason: 'Corner outside processing frame' };
  }
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4], c = corners[(i + 2) % 4];
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(z) < 1e-6) return { ok: false, reason: 'Degenerate (collinear) corners' };
    const sg = Math.sign(z);
    if (sign && sg !== sign) return { ok: false, reason: 'Corners do not form a convex quadrilateral' };
    sign = sg;
    if (Math.hypot(b.x - a.x, b.y - a.y) < minEdgePx) return { ok: false, reason: `Tag edge below ${minEdgePx} px` };
  }
  return { ok: true };
}
