/**
 * QUICK APPROXIMATE CALIBRATION (not a laboratory calibration).
 *
 * Model: pinhole camera, square tag held fronto-parallel (tag plane
 * perpendicular to the optical axis) at a tape-measured distance Z.
 * An edge of physical length S then projects to fx·S/Z pixels horizontally
 * and fy·S/Z vertically, so fx ≈ edgePx·Z/S and fy ≈ edgePx·Z/S.
 *
 * Explicit approximations:
 *  - principal point = processing image centre (cx = W/2, cy = H/2 in
 *    AprilTag's continuous pixel coordinates, where pixel i spans [i, i+1));
 *  - lens distortion = zero;
 *  - the user's distance and the "fronto-parallel" pose are only as good as
 *    the user's measurement and hand.
 */
import type { Point2, TagDetection } from '../detection/types';
import type {
  CalibrationQuality,
  CalibrationSample,
  CameraCalibration,
  CameraIdentity,
  FrameIntrinsics,
  Mat3,
  SampleMetrics,
} from '../geometry/types';

export const CALIBRATION_LIMITS = {
  minTagSizeMm: 10,
  maxTagSizeMm: 1000,
  minDistanceMm: 150,
  maxDistanceMm: 5000,
  minEdgePx: 40,
  minBorderMarginPx: 8,
  maxInPlaneRotationDeg: 12,
  /** Opposite edges differ by more than this → tilted towards/away (perspective). */
  maxOppositeEdgeMismatch: 0.06,
  maxCornerAngleErrorDeg: 6,
  /** |horizontal/vertical − 1|, assumes square pixels (true for phone sensors). */
  maxEdgeAspectError: 0.08,
  /** Tag centre must be within this fraction of the half-diagonal from the image centre. */
  maxCentreOffset: 0.5,
  minDecisionMargin: 20,
  maxSamples: 3,
  /** New sample distances must differ from existing ones by at least this fraction. */
  minDistanceSeparation: 0.1,
} as const;

const dist = (a: Point2, b: Point2) => Math.hypot(b.x - a.x, b.y - a.y);
const deg = (r: number) => (r * 180) / Math.PI;

function cornerAngleDeg(prev: Point2, c: Point2, next: Point2): number {
  const ax = prev.x - c.x, ay = prev.y - c.y, bx = next.x - c.x, by = next.y - c.y;
  const cos = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by));
  return deg(Math.acos(Math.max(-1, Math.min(1, cos))));
}

/** Angle of a direction to the nearest image axis, in degrees (0..45). */
function axisDeviationDeg(a: Point2, b: Point2): number {
  const ang = Math.abs(deg(Math.atan2(b.y - a.y, b.x - a.x))) % 90;
  return Math.min(ang, 90 - ang);
}

export interface EdgeAnalysis {
  horizontalEdgePx: number;
  verticalEdgePx: number;
  metrics: SampleMetrics;
}

/**
 * AprilTag corners wrap the tag (p0→p1→p2→p3). Edges 01/23 and 12/30 are the
 * two opposite pairs; whichever pair is closer to the image x-axis is
 * "horizontal" (this works for any 90° in-plane rotation of the tag).
 */
export function analyseCorners(det: Pick<TagDetection, 'corners' | 'decisionMargin' | 'hamming'>, frameWidth: number, frameHeight: number): EdgeAnalysis {
  const [p0, p1, p2, p3] = det.corners;
  const e01 = dist(p0, p1), e12 = dist(p1, p2), e23 = dist(p2, p3), e30 = dist(p3, p0);
  const pairA = { len: [e01, e23], dx: Math.abs(p1.x - p0.x) + Math.abs(p2.x - p3.x) };
  const pairB = { len: [e12, e30], dx: Math.abs(p2.x - p1.x) + Math.abs(p3.x - p0.x) };
  const [h, v] = pairA.dx >= pairB.dx ? [pairA.len, pairB.len] : [pairB.len, pairA.len];
  const hMean = (h[0] + h[1]) / 2;
  const vMean = (v[0] + v[1]) / 2;
  const angles = [cornerAngleDeg(p3, p0, p1), cornerAngleDeg(p0, p1, p2), cornerAngleDeg(p1, p2, p3), cornerAngleDeg(p2, p3, p0)];
  const rot = [axisDeviationDeg(p0, p1), axisDeviationDeg(p1, p2), axisDeviationDeg(p2, p3), axisDeviationDeg(p3, p0)];
  const cx = (p0.x + p1.x + p2.x + p3.x) / 4, cy = (p0.y + p1.y + p2.y + p3.y) / 4;
  const halfDiag = Math.hypot(frameWidth, frameHeight) / 2;
  const margins = det.corners.flatMap((p) => [p.x, p.y, frameWidth - p.x, frameHeight - p.y]);
  return {
    horizontalEdgePx: hMean,
    verticalEdgePx: vMean,
    metrics: {
      minEdgePx: Math.min(e01, e12, e23, e30),
      inPlaneRotationDeg: rot.reduce((a, b) => a + b, 0) / 4,
      horizontalEdgeMismatch: Math.abs(h[0] - h[1]) / hMean,
      verticalEdgeMismatch: Math.abs(v[0] - v[1]) / vMean,
      maxCornerAngleErrorDeg: Math.max(...angles.map((a) => Math.abs(a - 90))),
      edgeAspect: hMean / vMean,
      centreOffset: Math.hypot(cx - frameWidth / 2, cy - frameHeight / 2) / halfDiag,
      borderMarginPx: Math.min(...margins),
      decisionMargin: det.decisionMargin,
      hamming: det.hamming,
    },
  };
}

/** Returns human-readable reasons the sample is unusable (empty = acceptable). */
export function sampleRejections(m: SampleMetrics): string[] {
  const L = CALIBRATION_LIMITS;
  const r: string[] = [];
  if (!Number.isFinite(m.minEdgePx) || m.minEdgePx < L.minEdgePx) r.push(`Tag too small (${m.minEdgePx.toFixed(0)} px edge, need ≥ ${L.minEdgePx}). Move closer or use a larger tag.`);
  if (m.borderMarginPx < L.minBorderMarginPx) r.push('Tag is clipped by or touching the image border.');
  if (m.inPlaneRotationDeg > L.maxInPlaneRotationDeg) r.push(`Tag rotated ${m.inPlaneRotationDeg.toFixed(1)}° in the image; align its edges with the screen edges.`);
  const mismatch = Math.max(m.horizontalEdgeMismatch, m.verticalEdgeMismatch);
  if (mismatch > L.maxOppositeEdgeMismatch) r.push(`Not front-facing: opposite edges differ by ${(mismatch * 100).toFixed(1)}% (max ${L.maxOppositeEdgeMismatch * 100}%).`);
  if (m.maxCornerAngleErrorDeg > L.maxCornerAngleErrorDeg) r.push(`Tag appears skewed: a corner is ${m.maxCornerAngleErrorDeg.toFixed(1)}° from square.`);
  if (Math.abs(m.edgeAspect - 1) > L.maxEdgeAspectError) r.push(`Not front-facing: width/height ratio ${m.edgeAspect.toFixed(3)} (expected ≈ 1).`);
  if (m.centreOffset > L.maxCentreOffset) r.push('Tag is too far from the image centre; centre it in the view.');
  if (m.decisionMargin < L.minDecisionMargin || m.hamming > 0) r.push('Weak detection (low decision margin or bit errors). Improve lighting/focus.');
  return r;
}

export function validateInputs(tagSizeMm: number, distanceMm: number): string[] {
  const L = CALIBRATION_LIMITS;
  const r: string[] = [];
  if (!Number.isFinite(tagSizeMm) || tagSizeMm < L.minTagSizeMm || tagSizeMm > L.maxTagSizeMm)
    r.push(`Tag size must be ${L.minTagSizeMm}–${L.maxTagSizeMm} mm (enter millimetres, not cm or m).`);
  if (!Number.isFinite(distanceMm) || distanceMm < L.minDistanceMm || distanceMm > L.maxDistanceMm)
    r.push(`Distance must be ${L.minDistanceMm}–${L.maxDistanceMm} mm.`);
  return r;
}

export type SampleResult = { ok: true; sample: CalibrationSample } | { ok: false; reasons: string[] };

export function makeSample(
  det: TagDetection,
  frameWidth: number,
  frameHeight: number,
  tagSizeMm: number,
  distanceMm: number,
  capturedAt: number,
  existing: CalibrationSample[] = [],
): SampleResult {
  const reasons = validateInputs(tagSizeMm, distanceMm);
  if (existing.length >= CALIBRATION_LIMITS.maxSamples) reasons.push(`Already have ${CALIBRATION_LIMITS.maxSamples} samples.`);
  const first = existing[0];
  if (first && (first.frameWidth !== frameWidth || first.frameHeight !== frameHeight))
    reasons.push(`Processing resolution changed (${first.frameWidth}×${first.frameHeight} → ${frameWidth}×${frameHeight}). Reset samples.`);
  if (first && first.tagSizeMm !== tagSizeMm) reasons.push('Tag size differs from earlier samples. Reset samples to change it.');
  for (const s of existing) {
    if (Math.abs(s.distanceMm - distanceMm) / s.distanceMm < CALIBRATION_LIMITS.minDistanceSeparation)
      reasons.push(`Distance ${distanceMm} mm is too close to an existing sample (${s.distanceMm} mm). Use a different distance.`);
  }
  const a = analyseCorners(det, frameWidth, frameHeight);
  reasons.push(...sampleRejections(a.metrics));
  if (reasons.length) return { ok: false, reasons };
  return {
    ok: true,
    sample: {
      capturedAt,
      tagId: det.id,
      distanceMm,
      tagSizeMm,
      frameWidth,
      frameHeight,
      corners: det.corners.map((p) => ({ x: p.x, y: p.y })) as CalibrationSample['corners'],
      horizontalEdgePx: a.horizontalEdgePx,
      verticalEdgePx: a.verticalEdgePx,
      fx: (a.horizontalEdgePx * distanceMm) / tagSizeMm,
      fy: (a.verticalEdgePx * distanceMm) / tagSizeMm,
      metrics: a.metrics,
    },
  };
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** (max − min) / median, in percent. */
export function spreadPct(xs: number[]): number | null {
  if (xs.length < 2) return null;
  return ((Math.max(...xs) - Math.min(...xs)) / median(xs)) * 100;
}

export function qualityFor(fxSpread: number | null, fySpread: number | null): CalibrationQuality {
  if (fxSpread === null || fySpread === null) return 'single-sample';
  const s = Math.max(fxSpread, fySpread);
  return s <= 3 ? 'consistent' : s <= 8 ? 'fair' : 'inconsistent';
}

export function buildCalibration(id: string, samples: CalibrationSample[], camera: CameraIdentity, createdAt: number): CameraCalibration {
  if (!samples.length) throw new Error('At least one sample is required');
  const { frameWidth: W, frameHeight: H, tagSizeMm } = samples[0];
  if (samples.some((s) => s.frameWidth !== W || s.frameHeight !== H)) throw new Error('Samples have different processing resolutions');
  const fx = median(samples.map((s) => s.fx));
  const fy = median(samples.map((s) => s.fy));
  const cx = W / 2;
  const cy = H / 2;
  const fxSpreadPct = spreadPct(samples.map((s) => s.fx));
  const fySpreadPct = spreadPct(samples.map((s) => s.fy));
  const cameraMatrix: Mat3 = [fx, 0, cx, 0, fy, cy, 0, 0, 1];
  return {
    id,
    schemaVersion: 1,
    source: 'quick-approximate',
    label: 'QUICK APPROXIMATE CALIBRATION',
    createdAt,
    camera,
    processingWidth: W,
    processingHeight: H,
    tagSizeMm,
    samples,
    fx,
    fy,
    cx,
    cy,
    principalPointSource: 'image-centre-approximation',
    distortion: [0, 0, 0, 0, 0],
    distortionSource: 'assumed-zero',
    cameraMatrix,
    consistency: { fxSpreadPct, fySpreadPct, quality: qualityFor(fxSpreadPct, fySpreadPct) },
  };
}

/**
 * Offset added to cx, cy to express them in AprilTag coordinates.
 * OpenCV (calibrateCamera, cornerSubPix) puts pixel centres at integers;
 * AprilTag puts them at i + 0.5 (apriltag.c samples at px − 0.5).
 */
export function principalPointShift(calib: CameraCalibration): number {
  return calib.source === 'checkerboard' && calib.pixelConvention === 'opencv' ? 0.5 : 0;
}

export type IntrinsicsResult =
  | { ok: true; intrinsics: FrameIntrinsics; warnings: string[] }
  | { ok: false; reason: string };

/**
 * Intrinsics for a given processing frame. Uniform rescaling is exact for
 * AprilTag's continuous pixel coordinates (u' = s·u). A different aspect
 * ratio implies crop/rotation, so it is rejected instead of guessed.
 */
export function resolveIntrinsics(
  calib: CameraCalibration,
  frameWidth: number,
  frameHeight: number,
  camera: CameraIdentity | null,
): IntrinsicsResult {
  const warnings: string[] = [];
  if (camera) {
    const a = calib.camera;
    // Labels are stable across sessions; some browsers rotate deviceId.
    if (a.label && camera.label && a.label !== camera.label)
      return { ok: false, reason: `Calibration was made with a different camera ("${a.label}"). Recalibrate for "${camera.label}".` };
    if (a.deviceId && camera.deviceId && a.deviceId !== camera.deviceId)
      warnings.push('Camera device ID differs from calibration (browser may have reset it). Verify the same lens is in use.');
    if (a.facingMode && camera.facingMode && a.facingMode !== camera.facingMode)
      return { ok: false, reason: `Calibration was made with the ${a.facingMode} camera; current is ${camera.facingMode}. Recalibrate.` };
    // Compare long/short sides: some browsers report portrait tracks as h×w.
    const sameTrack =
      Math.max(a.trackWidth, a.trackHeight) === Math.max(camera.trackWidth, camera.trackHeight) &&
      Math.min(a.trackWidth, a.trackHeight) === Math.min(camera.trackWidth, camera.trackHeight);
    if (!sameTrack) {
      const msg = `Camera capture resolution changed (${a.trackWidth}×${a.trackHeight} → ${camera.trackWidth}×${camera.trackHeight}). A different sensor mode can crop differently`;
      // A measured calibration is only valid for its capture mode; the quick one was approximate anyway.
      if (calib.source === 'checkerboard') return { ok: false, reason: `${msg}. Recalibrate or restore the original resolution.` };
      warnings.push(`${msg}; intrinsics scaled. Recalibrate for best results.`);
    }
    const az = a.zoom ?? null, cz = camera.zoom ?? null;
    if (az !== null && cz !== null && Math.abs(az - cz) > 0.01) {
      const msg = `Zoom changed (${az}× → ${cz}×) since calibration`;
      if (calib.source === 'checkerboard') return { ok: false, reason: `${msg}. Set zoom back or recalibrate.` };
      warnings.push(`${msg}.`);
    }
  }
  const sx = frameWidth / calib.processingWidth;
  const sy = frameHeight / calib.processingHeight;
  if (!(sx > 0) || !(sy > 0) || Math.abs(sx - sy) / Math.max(sx, sy) > 0.01)
    return {
      ok: false,
      reason: `Processing frame ${frameWidth}×${frameHeight} has a different aspect ratio from the calibration (${calib.processingWidth}×${calib.processingHeight}), e.g. after rotating the phone. Recalibrate in this orientation.`,
    };
  const exact = frameWidth === calib.processingWidth && frameHeight === calib.processingHeight;
  if (!exact) warnings.push(`Intrinsics scaled from ${calib.processingWidth}×${calib.processingHeight} to ${frameWidth}×${frameHeight}.`);
  // Convert the principal point to AprilTag's convention (pixel i spans [i, i+1))
  // BEFORE scaling: only in that convention is resizing an exact u' = s·u.
  const shift = principalPointShift(calib);
  return {
    ok: true,
    warnings,
    intrinsics: {
      fx: calib.fx * sx,
      fy: calib.fy * sy,
      cx: (calib.cx + shift) * sx,
      cy: (calib.cy + shift) * sy,
      distortion: [...calib.distortion] as FrameIntrinsics['distortion'],
      width: frameWidth,
      height: frameHeight,
      status: exact ? 'exact' : 'scaled',
    },
  };
}
