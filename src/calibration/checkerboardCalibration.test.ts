/**
 * Full checkerboard pipeline against ground truth, using the real OpenCV.js:
 * render 12 views with a known distorted lens → in-app corner detection +
 * subpixel refinement → calibrateCameraExtended → compare intrinsics →
 * AprilTag-convention pose with distortion, at 1080p and rescaled frames.
 *
 * Documented tolerances (synthetic, 640×360 renders, ~0.1 px corner noise):
 *  fx, fy within 0.5 %; cx, cy within 2 px; k1 within 0.02, k2 within 0.08;
 *  RMS reprojection < 0.3 px. Pose with recovered intrinsics: distance
 *  within 0.5 %. These validate the software path only, not a real phone.
 */
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CheckerboardCalibration, CheckerboardView, FrameIntrinsics, Vec3T } from '../geometry/types';
import { resolveCv, type CvModule } from '../pose/opencv';
import { PoseEstimator } from '../pose/poseEstimator';
import { norm, rodrigues } from '../pose/poseMath';
import { axisRotation, syntheticDetection } from '../pose/synthetic';
import { detectCheckerboard, viewDescriptor } from './checkerboard';
import { BOARD, calibrateCheckerboard, calibrationQuality, checkerboardSvg, runCalibration, viewRejections } from './checkerboardCalibration';
import { resolveIntrinsics } from './quickCalibration';
import { checkerPattern, renderPlane, rodriguesS, standardViews, type SynthCamera } from './syntheticBoard';

const cam: SynthCamera = { width: 640, height: 360, fx: 520, fy: 518, cx: 322.3, cy: 176.8, dist: [0.08, -0.15, 0.001, -0.0008, 0] };
const camera = { deviceId: 'd1', label: 'Back Camera', facingMode: 'environment', trackWidth: 1920, trackHeight: 1080, zoom: 1 };
let cv: CvModule;
let views: CheckerboardView[] = [];
let calibration: CheckerboardCalibration;

beforeAll(async () => {
  cv = await resolveCv(createRequire(import.meta.url)('@techstark/opencv-js'));
  const pattern = checkerPattern(10, 7, 25);
  views = standardViews().map((v, i) => {
    const img = renderPlane(cam, rodriguesS(v.r), v.t, pattern, 3, 2, 100 + i);
    const r = detectCheckerboard(img, cam.width, cam.height, 9, 6);
    if (!r.found) throw new Error(`view ${i}: ${r.reason}`);
    return {
      capturedAt: i,
      frameWidth: cam.width,
      frameHeight: cam.height,
      corners: r.corners,
      innerX: 9,
      innerY: 6,
      blurPx: r.blurPx,
      squarePx: r.squarePx,
      descriptor: viewDescriptor(r.corners, 9, 6, cam.width, cam.height),
    };
  });
  calibration = calibrateCheckerboard(cv, 'cb1', views, camera, cam.width, cam.height, 1).calibration;
}, 180000);

describe('OpenCV.js calibration capability (verified at runtime)', () => {
  it('has calibrateCameraExtended; lacks findChessboardCorners / cornerSubPix / calibrateCamera', () => {
    expect(typeof cv.calibrateCameraExtended).toBe('function');
    expect(typeof cv.findChessboardCorners).toBe('undefined');
    expect(typeof cv.cornerSubPix).toBe('undefined');
    expect(typeof cv.calibrateCamera).toBe('undefined');
  });
});

describe('checkerboard calibration recovers known intrinsics', () => {
  it('fx, fy, cx, cy, distortion within documented tolerance', () => {
    const c = calibration;
    expect(c.views.length).toBeGreaterThanOrEqual(10);
    expect(Math.abs(c.fx - cam.fx) / cam.fx).toBeLessThan(0.005);
    expect(Math.abs(c.fy - cam.fy) / cam.fy).toBeLessThan(0.005);
    expect(Math.abs(c.cx - cam.cx)).toBeLessThan(2);
    expect(Math.abs(c.cy - cam.cy)).toBeLessThan(2);
    expect(Math.abs(c.distortion[0] - cam.dist[0])).toBeLessThan(0.02);
    expect(Math.abs(c.distortion[1] - cam.dist[1])).toBeLessThan(0.08);
    expect(c.distortion[4]).toBe(0); // k3 fixed
    expect(c.rmsPx).toBeLessThan(0.3);
    expect(c.perViewErrorsPx).toHaveLength(c.views.length);
    expect(c.source).toBe('checkerboard');
    expect(c.pixelConvention).toBe('opencv');
    expect(c.maxTiltDeg).toBeGreaterThan(20);
    expect(c.coverage).toBeGreaterThan(0.4);
  });

  it('refuses to run with fewer than 10 views', () => {
    expect(() => calibrateCheckerboard(cv, 'x', views.slice(0, 9), camera, cam.width, cam.height, 1)).toThrow(/at least 10/);
  });

  it('a wrong square size scales extrinsics but not intrinsics (scale ambiguity) – documented', () => {
    const run = runCalibration(cv, views, { ...BOARD, squareMm: 20 }, cam.width, cam.height);
    expect(Math.abs(run.K[0] - calibration.fx) / calibration.fx).toBeLessThan(0.001);
  });

  it('quality grading and view rejection rules', () => {
    expect(calibrationQuality(0.3, 0.8, 40, 12).quality).toBe('good');
    expect(calibrationQuality(0.8, 0.8, 40, 12).quality).toBe('acceptable');
    expect(calibrationQuality(1.5, 0.8, 40, 12).quality).toBe('poor');
    expect(calibrationQuality(0.3, 0.3, 10, 12).warnings.length).toBe(2);
    expect(viewRejections({ blurPx: 4, squarePx: 30, contrast: 100, maxRefineShiftPx: 1 }).join()).toMatch(/blurred/);
    expect(viewRejections({ blurPx: 1, squarePx: 30, contrast: 100, maxRefineShiftPx: 1 })).toEqual([]);
  });

  it('printable target is exactly 25 mm squares on an A4 page in millimetres', () => {
    const svg = checkerboardSvg();
    expect(svg).toContain('width="297mm" height="210mm" viewBox="0 0 297 210"');
    expect((svg.match(/<rect x="[\d.]+" y="[\d.]+" width="25" height="25"\/>/g) ?? []).length).toBe(35);
    expect(svg).toMatch(/100% \/ Actual size/);
  });
});

describe('pose with calibrated distortion, convention and scaling', () => {
  // Ground truth in AprilTag convention: principal point is OpenCV cx + 0.5.
  const truthAt = (w: number, h: number, s: number): FrameIntrinsics => ({
    fx: cam.fx * s,
    fy: cam.fy * s,
    cx: (cam.cx + 0.5) * s,
    cy: (cam.cy + 0.5) * s,
    distortion: cam.dist,
    width: w,
    height: h,
    status: 'exact',
  });

  it('resolveIntrinsics shifts the principal point by +0.5 px into AprilTag coordinates', () => {
    const r = resolveIntrinsics(calibration, cam.width, cam.height, camera);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.intrinsics.cx).toBeCloseTo(calibration.cx + 0.5, 9);
      expect(r.intrinsics.distortion).toEqual(calibration.distortion);
      expect(r.intrinsics.status).toBe('exact');
    }
  });

  for (const [name, w, h] of [
    ['calibration resolution (640×360)', 640, 360],
    ['2× (1280×720 processing)', 1280, 720],
    ['3× (1920×1080 processing)', 1920, 1080],
  ] as const) {
    it(`tag pose at ${name}: distance within 0.5 % using calibrated distortion`, () => {
      const s = w / cam.width;
      const est = new PoseEstimator(cv);
      const r = resolveIntrinsics(calibration, w, h, camera);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.intrinsics.fx).toBeCloseTo(calibration.fx * s, 6);
      expect(r.intrinsics.cx).toBeCloseTo((calibration.cx + 0.5) * s, 6);
      // Off-axis tag so distortion matters.
      const t: Vec3T = [180, -90, 700];
      const det = syntheticDetection(truthAt(w, h, s), axisRotation('y', 25), t, 100);
      const out = est.solve(det, { calibration, intrinsics: r.intrinsics, tagSizeMm: 100, capturedAt: 1, frameWidth: w, frameHeight: h });
      expect(out.ok, out.ok ? '' : out.reason).toBe(true);
      if (out.ok) expect(Math.abs(out.pose.distanceMm - norm(t)) / norm(t)).toBeLessThan(0.005);
    });
  }

  it('ignoring distortion on the same off-axis tag gives a measurably worse result', () => {
    const est = new PoseEstimator(cv);
    const r = resolveIntrinsics(calibration, cam.width, cam.height, camera);
    if (!r.ok) throw new Error(r.reason);
    const t: Vec3T = [180, -90, 700];
    const det = syntheticDetection(truthAt(cam.width, cam.height, 1), rodrigues([0, 0.3, 0]), t, 100);
    const withD = est.solve(det, { calibration, intrinsics: r.intrinsics, tagSizeMm: 100, capturedAt: 1, frameWidth: 640, frameHeight: 360 });
    const noD = est.solve(det, { calibration, intrinsics: { ...r.intrinsics, distortion: [0, 0, 0, 0, 0] }, tagSizeMm: 100, capturedAt: 1, frameWidth: 640, frameHeight: 360 });
    expect(withD.ok).toBe(true);
    if (!withD.ok) return;
    const errWith = Math.abs(withD.pose.distanceMm - norm(t));
    const errNo = noD.ok ? Math.abs(noD.pose.distanceMm - norm(t)) : Infinity;
    expect(errNo).toBeGreaterThan(errWith * 3);
    if (noD.ok) expect(noD.pose.reprojection.rmsPx).toBeGreaterThan(withD.pose.reprojection.rmsPx);
  });

  it('blocks a checkerboard calibration after capture resolution, zoom, or camera change', () => {
    expect(resolveIntrinsics(calibration, 640, 360, { ...camera, trackWidth: 1280, trackHeight: 720 }).ok).toBe(false);
    expect(resolveIntrinsics(calibration, 640, 360, { ...camera, trackWidth: 1080, trackHeight: 1920 }).ok).toBe(true); // same mode, portrait report
    expect(resolveIntrinsics(calibration, 640, 360, { ...camera, zoom: 2 }).ok).toBe(false);
    expect(resolveIntrinsics(calibration, 640, 360, { ...camera, label: 'Back Ultra Wide Camera' }).ok).toBe(false);
    expect(resolveIntrinsics(calibration, 360, 640, camera).ok).toBe(false);
  });
});
