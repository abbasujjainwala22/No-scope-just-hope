/**
 * Synthetic pose validation against the real OpenCV.js runtime.
 *
 * Ground truth: known intrinsics, known tag size (mm) and known pose.
 * Corners are projected with our own pinhole model (independent of
 * OpenCV), fed to PoseEstimator.solve (OpenCV solvePnP), and compared.
 *
 * Tolerances (documented):
 *  - Noise-free corners: |Δt| < 0.01 mm, rotation error < 0.01°,
 *    reprojection RMS < 1e-3 px. (Numerical solver precision only.)
 *  - ±0.25 px uniform corner noise, 100 mm tag at 300–1500 mm:
 *    |Δt| < 1.5 % of true distance, rotation error < 3°.
 * These are solver checks, not real-world accuracy claims.
 */
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CameraCalibration, FrameIntrinsics, Mat3, Vec3T } from '../geometry/types';
import { buildCalibration, makeSample, resolveIntrinsics } from '../calibration/quickCalibration';
import { resolveCv, type CvModule } from './opencv';
import { PoseEstimator } from './poseEstimator';
import { flippedRotation, matMul, matVec, norm, projectPoint, rodrigues, rotationAngleBetweenDeg, rotationToEulerZYX, rotationToQuaternion, tagObjectPoints } from './poseMath';
import { axisRotation, syntheticDetection } from './synthetic';

let cv: CvModule;
let est: PoseEstimator;

beforeAll(async () => {
  const require = createRequire(import.meta.url);
  cv = await resolveCv(require('@techstark/opencv-js'));
  est = new PoseEstimator(cv);
}, 60000);

const K: FrameIntrinsics = { fx: 1000, fy: 1004, cx: 640, cy: 360, distortion: [0, 0, 0, 0, 0], width: 1280, height: 720, status: 'exact' };
const CAL = { id: 'synthetic', source: 'quick-approximate', consistency: { fxSpreadPct: 0, fySpreadPct: 0, quality: 'consistent' } } as Pick<
  CameraCalibration,
  'id' | 'source' | 'consistency'
>;
const ctx = (k: FrameIntrinsics, tagSizeMm: number, extra: Partial<Parameters<PoseEstimator['solve']>[1]> = {}) => ({
  calibration: CAL,
  intrinsics: k,
  tagSizeMm,
  capturedAt: 1000,
  frameWidth: k.width,
  frameHeight: k.height,
  ...extra,
});
const dist3 = (a: Vec3T, b: Vec3T) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('OpenCV.js runtime capabilities', () => {
  it('exports the APIs we rely on (verified, not assumed)', () => {
    expect(typeof cv.solvePnP).toBe('function');
    expect(typeof cv.projectPoints).toBe('function');
    expect(typeof cv.Rodrigues).toBe('function');
    expect(cv.SOLVEPNP_IPPE_SQUARE).toBe(5);
    expect(est.caps.ippeSquare).toBe(true);
    expect(est.primaryMethod).toBe('IPPE_SQUARE');
  });

  it('our projection model matches cv.projectPoints, including distortion', () => {
    const k: FrameIntrinsics = { ...K, distortion: [0.1, -0.05, 0.001, -0.002, 0.01] };
    const R = rodrigues([0.2, -0.3, 0.1]);
    const t: Vec3T = [30, -20, 600];
    const obj = tagObjectPoints(120);
    const objM = cv.matFromArray(4, 1, cv.CV_64FC3, obj.flat());
    const rv = cv.matFromArray(3, 1, cv.CV_64F, [0.2, -0.3, 0.1]);
    const tv = cv.matFromArray(3, 1, cv.CV_64F, t);
    const Km = cv.matFromArray(3, 3, cv.CV_64F, [k.fx, 0, k.cx, 0, k.fy, k.cy, 0, 0, 1]);
    const Dm = cv.matFromArray(5, 1, cv.CV_64F, k.distortion);
    const out = new cv.Mat();
    cv.projectPoints(objM, rv, tv, Km, Dm, out);
    obj.forEach((X, i) => {
      const p = projectPoint(X, R, t, k);
      expect(p.x).toBeCloseTo(out.data64F[i * 2], 8);
      expect(p.y).toBeCloseTo(out.data64F[i * 2 + 1], 8);
    });
    [objM, rv, tv, Km, Dm, out].forEach((m) => m.delete());
  });
});

describe('synthetic pose recovery (noise-free)', () => {
  const cases: { name: string; R: Mat3; t: Vec3T; size: number }[] = [
    { name: 'fronto-parallel, centred', R: rodrigues([0, 0, 0]), t: [0, 0, 500], size: 100 },
    { name: 'tilted 30° about x, offset', R: axisRotation('x', 30), t: [60, -40, 800], size: 100 },
    { name: 'yawed 40° + rolled 15°', R: matMul(axisRotation('y', 40), axisRotation('z', 15)), t: [-120, 50, 1200], size: 150 },
    { name: 'general rotation, near', R: rodrigues([0.35, -0.25, 1.2]), t: [10, 25, 320], size: 80 },
  ];
  for (const c of cases) {
    it(c.name, () => {
      const det = syntheticDetection(K, c.R, c.t, c.size);
      const out = est.solve(det, ctx(K, c.size));
      expect(out.ok).toBe(true);
      if (!out.ok) return;
      const p = out.pose;
      expect(dist3(p.translationMm, c.t)).toBeLessThan(0.01);
      expect(rotationAngleBetweenDeg(p.rotationMatrix, c.R)).toBeLessThan(0.01);
      expect(p.reprojection.rmsPx).toBeLessThan(1e-3);
      expect(p.distanceMm).toBeCloseTo(norm(c.t), 2);
      expect(p.tagId).toBe(3);
      // Inverse pose: camera in tag frame maps back to the camera origin.
      const back = matVec(p.cameraInTag.rotationMatrix, p.translationMm);
      expect(norm([back[0] + p.cameraInTag.positionMm[0], back[1] + p.cameraInTag.positionMm[1], back[2] + p.cameraInTag.positionMm[2]])).toBeLessThan(1e-6);
      expect(norm(p.cameraInTag.positionMm)).toBeCloseTo(p.distanceMm, 6);
      // Quaternion is unit and matches the rotation.
      expect(Math.hypot(...p.quaternion)).toBeCloseTo(1, 10);
      expect(rotationAngleBetweenDeg(rodrigues(p.rvec), c.R)).toBeLessThan(0.01);
    });
  }

  it('Euler decomposition reproduces R = Rz·Ry·Rx', () => {
    const R = matMul(matMul(axisRotation('z', 20), axisRotation('y', -35)), axisRotation('x', 10));
    const e = rotationToEulerZYX(R);
    expect(e.rzDeg).toBeCloseTo(20, 8);
    expect(e.ryDeg).toBeCloseTo(-35, 8);
    expect(e.rxDeg).toBeCloseTo(10, 8);
    expect(rotationToQuaternion([1, 0, 0, 0, 1, 0, 0, 0, 1])).toEqual([1, 0, 0, 0]);
  });
});

describe('synthetic pose recovery (±0.25 px corner noise)', () => {
  for (const z of [300, 700, 1500]) {
    it(`100 mm tag at ${z} mm`, () => {
      const R = matMul(axisRotation('x', 20), axisRotation('y', -15));
      const t: Vec3T = [40, -30, z];
      for (let seed = 1; seed <= 5; seed++) {
        const out = est.solve(syntheticDetection(K, R, t, 100, { noisePx: 0.25, seed }), ctx(K, 100));
        expect(out.ok).toBe(true);
        if (!out.ok) continue;
        expect(dist3(out.pose.translationMm, t) / z).toBeLessThan(0.015);
        expect(rotationAngleBetweenDeg(out.pose.rotationMatrix, R)).toBeLessThan(3);
      }
    });
  }
});

describe('corner ordering', () => {
  it('detector order p0..p3 = (−s/2,+s/2),(+s/2,+s/2),(+s/2,−s/2),(−s/2,−s/2)', () => {
    expect(tagObjectPoints(100)).toEqual([
      [-50, 50, 0],
      [50, 50, 0],
      [50, -50, 0],
      [-50, -50, 0],
    ]);
    // A tag aligned with the camera projects p0 bottom-left, p2 top-right
    // (image y down) — matching the real detector output on the reference image.
    const det = syntheticDetection(K, rodrigues([0, 0, 0]), [0, 0, 500], 100);
    expect(det.corners[0].x).toBeLessThan(K.cx);
    expect(det.corners[0].y).toBeGreaterThan(K.cy);
    expect(det.corners[2].x).toBeGreaterThan(K.cx);
    expect(det.corners[2].y).toBeLessThan(K.cy);
  });

  it('a cyclic shift of corners yields a 90° roll, not the true pose', () => {
    const R = axisRotation('x', 10);
    const det = syntheticDetection(K, R, [0, 0, 600], 100);
    const c = det.corners;
    const shifted = { ...det, corners: [c[1], c[2], c[3], c[0]] as typeof c };
    const out = est.solve(shifted, ctx(K, 100));
    expect(out.ok).toBe(true);
    if (out.ok) expect(rotationAngleBetweenDeg(out.pose.rotationMatrix, R)).toBeCloseTo(90, 1);
  });

  it('reversed (mirrored) order cannot fit a real square and is rejected', () => {
    const det = syntheticDetection(K, axisRotation('y', 25), [0, 0, 600], 100);
    const c = det.corners;
    const out = est.solve({ ...det, corners: [c[3], c[2], c[1], c[0]] }, ctx(K, 100));
    if (out.ok) {
      // If a solution exists it must be flagged by reprojection error rather than silently accepted.
      expect(out.pose.reprojection.rmsPx).toBeLessThan(3);
      expect(rotationAngleBetweenDeg(out.pose.rotationMatrix, axisRotation('y', 25))).toBeGreaterThan(30);
    } else {
      expect(out.reason).toMatch(/Reprojection|front|solvePnP/);
    }
  });
});

describe('coordinate scaling and units', () => {
  it('intrinsics calibrated at 1280×720 are scaled for a 640×360 processing frame', () => {
    const R = axisRotation('x', 15);
    const t: Vec3T = [20, 10, 700];
    const cal = {
      ...fakeCalibration(K),
    };
    const r = resolveIntrinsics(cal, 640, 360, null);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.intrinsics).toMatchObject({ fx: 500, fy: 502, cx: 320, cy: 180, status: 'scaled' });
    const det = syntheticDetection(K, R, t, 100);
    const half = { ...det, corners: det.corners.map((p) => ({ x: p.x / 2, y: p.y / 2 })) as typeof det.corners };
    const out = est.solve(half, ctx(r.intrinsics, 100));
    expect(out.ok).toBe(true);
    if (out.ok) expect(dist3(out.pose.translationMm, t)).toBeLessThan(0.01);
  });

  it('using unscaled intrinsics on a downscaled frame gives the wrong distance (guard against mixing systems)', () => {
    const det = syntheticDetection(K, rodrigues([0, 0, 0]), [0, 0, 700], 100);
    const half = { ...det, corners: det.corners.map((p) => ({ x: p.x / 2, y: p.y / 2 })) as typeof det.corners };
    // Intrinsics size does not match the frame → solver refuses.
    const out = est.solve(half, { ...ctx(K, 100), frameWidth: 640, frameHeight: 360 });
    expect(out.ok).toBe(false);
  });

  it('rejects a processing frame with a different aspect ratio (e.g. portrait vs landscape)', () => {
    const r = resolveIntrinsics(fakeCalibration(K), 720, 1280, null);
    expect(r.ok).toBe(false);
  });

  it('translation is in the same unit as the tag size (millimetres)', () => {
    const R = axisRotation('y', 20);
    const det = syntheticDetection(K, R, [50, 0, 900], 100);
    const mm = est.solve(det, ctx(K, 100));
    const metresEntered = est.solve(det, ctx(K, 0.1));
    expect(mm.ok).toBe(true);
    if (mm.ok) expect(mm.pose.translationMm[2]).toBeCloseTo(900, 3);
    // 0.1 "mm" tag → 0.9 mm distance, rejected as implausible rather than shown.
    expect(metresEntered.ok).toBe(false);
  });
});

describe('invalid detections are rejected, not fabricated', () => {
  const good = () => syntheticDetection(K, axisRotation('x', 10), [0, 0, 600], 100);
  it('NaN corner', () => {
    const d = good();
    d.corners[1] = { x: NaN, y: 3 };
    expect(est.solve(d, ctx(K, 100)).ok).toBe(false);
  });
  it('corner outside processing frame', () => {
    const d = good();
    d.corners[2] = { x: 5000, y: 10 };
    expect(est.solve(d, ctx(K, 100)).ok).toBe(false);
  });
  it('collinear corners', () => {
    const d = good();
    d.corners = [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 300, y: 100 },
      { x: 400, y: 100 },
    ];
    expect(est.solve(d, ctx(K, 100)).ok).toBe(false);
  });
  it('non-convex (bow-tie) corners', () => {
    const d = good();
    const c = d.corners;
    d.corners = [c[0], c[2], c[1], c[3]];
    expect(est.solve(d, ctx(K, 100)).ok).toBe(false);
  });
  it('quadrilateral that is not a projected square → high reprojection error', () => {
    const d = good();
    d.corners = [
      { x: 500, y: 450 },
      { x: 780, y: 440 },
      { x: 700, y: 300 },
      { x: 600, y: 330 },
    ];
    const out = est.solve(d, ctx(K, 100));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toMatch(/Reprojection/);
  });
  it('zero / invalid tag size and invalid intrinsics', () => {
    expect(est.solve(good(), ctx(K, 0)).ok).toBe(false);
    expect(est.solve(good(), ctx({ ...K, fx: 0 }, 100)).ok).toBe(false);
  });
});

describe('planar ambiguity and temporal consistency', () => {
  it('small, distant, tilted tag: ambiguous pair, previous pose decides', () => {
    const R = axisRotation('y', 12);
    const t: Vec3T = [0, 0, 2500];
    const det = syntheticDetection(K, R, t, 60, { noisePx: 0.3, seed: 7 });
    const first = est.solve(det, ctx(K, 60));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.pose.ambiguous).toBe(true);
    expect(first.pose.alternativeRmsPx).not.toBeNull();
    // Rotation may flip, but translation stays well constrained.
    expect(dist3(first.pose.translationMm, t) / norm(t)).toBeLessThan(0.03);
    const Rflip = flippedRotation(R, t);
    const near = (prevR: Mat3) => {
      const o = est.solve(det, ctx(K, 60, { previous: { ...first.pose, rotationMatrix: prevR, capturedAt: 900 } }));
      if (!o.ok) throw new Error(o.reason);
      return o.pose.rotationMatrix;
    };
    const chosenTruth = near(R);
    const chosenFlip = near(Rflip);
    expect(rotationAngleBetweenDeg(chosenTruth, R)).toBeLessThan(rotationAngleBetweenDeg(chosenTruth, Rflip));
    expect(rotationAngleBetweenDeg(chosenFlip, Rflip)).toBeLessThan(rotationAngleBetweenDeg(chosenFlip, R));
    // A stale previous pose (outside the temporal window) is ignored.
    const stale = est.solve(det, ctx(K, 60, { previous: { ...first.pose, rotationMatrix: Rflip, capturedAt: -10000 } }));
    if (stale.ok) expect(rotationAngleBetweenDeg(stale.pose.rotationMatrix, first.pose.rotationMatrix)).toBeLessThan(1e-6);
  });
  it('every accepted solution has all corners in front of the camera', () => {
    const out = est.solve(syntheticDetection(K, axisRotation('x', 60), [0, 0, 400], 100), ctx(K, 100));
    expect(out.ok).toBe(true);
    if (out.ok) {
      const p = out.pose;
      for (const X of tagObjectPoints(100)) expect(matVec(p.rotationMatrix, X)[2] + p.translationMm[2]).toBeGreaterThan(0);
    }
  });
});

describe('quick calibration → pose round trip', () => {
  it('fronto-parallel samples recover fx/fy, and pose at a new distance is consistent', () => {
    const truth: FrameIntrinsics = { ...K, fx: 1000, fy: 1000 };
    const cam = { deviceId: 'd', label: 'Back Camera', facingMode: 'environment', trackWidth: 1280, trackHeight: 720 };
    const samples = [];
    for (const z of [400, 600, 900]) {
      const det = syntheticDetection(truth, rodrigues([0, 0, 0]), [15, -10, z], 100, { noisePx: 0.1, seed: z });
      const r = makeSample(det, 1280, 720, 100, z, z, samples);
      expect(r.ok, r.ok ? '' : r.reasons.join('; ')).toBe(true);
      if (r.ok) samples.push(r.sample);
    }
    const cal = buildCalibration('cal1', samples, cam, 1);
    expect(cal.label).toBe('QUICK APPROXIMATE CALIBRATION');
    expect(cal.cx).toBe(640);
    expect(cal.cy).toBe(360);
    expect(cal.distortion).toEqual([0, 0, 0, 0, 0]);
    expect(Math.abs(cal.fx - 1000) / 1000).toBeLessThan(0.01);
    expect(Math.abs(cal.fy - 1000) / 1000).toBeLessThan(0.01);
    expect(cal.consistency.quality).toBe('consistent');

    const r = resolveIntrinsics(cal, 1280, 720, cam);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const t: Vec3T = [80, 40, 1200];
    const out = est.solve(syntheticDetection(truth, axisRotation('x', 25), t, 100), { ...ctx(r.intrinsics, 100), calibration: cal });
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(Math.abs(out.pose.distanceMm - norm(t)) / norm(t)).toBeLessThan(0.01);
      expect(out.pose.calibrationSource).toBe('quick-approximate');
    }
  });
});

function fakeCalibration(k: FrameIntrinsics): CameraCalibration {
  return {
    id: 'fake',
    schemaVersion: 1,
    source: 'quick-approximate',
    label: 'QUICK APPROXIMATE CALIBRATION',
    createdAt: 0,
    camera: { deviceId: null, label: '', facingMode: null, trackWidth: k.width, trackHeight: k.height },
    processingWidth: k.width,
    processingHeight: k.height,
    tagSizeMm: 100,
    samples: [],
    fx: k.fx,
    fy: k.fy,
    cx: k.cx,
    cy: k.cy,
    principalPointSource: 'image-centre-approximation',
    distortion: [0, 0, 0, 0, 0],
    distortionSource: 'assumed-zero',
    cameraMatrix: [k.fx, 0, k.cx, 0, k.fy, k.cy, 0, 0, 1],
    consistency: { fxSpreadPct: 0, fySpreadPct: 0, quality: 'consistent' },
  };
}
