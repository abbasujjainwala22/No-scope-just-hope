/**
 * Metric tag pose from AprilTag corners with OpenCV solvePnP.
 *
 * Inputs must share one image coordinate system: the processing frame the
 * detector ran on (corners), and intrinsics resolved for that same frame
 * size (see resolveIntrinsics). Units: object points in millimetres, so
 * translation comes out in millimetres.
 *
 * Planar ambiguity: this OpenCV.js build has no solvePnPGeneric, so we
 * build two hypotheses ourselves:
 *   A = solvePnP(SOLVEPNP_IPPE_SQUARE)     (falls back to IPPE / ITERATIVE)
 *   B = A with the tag normal mirrored about the line of sight, refined by
 *       Levenberg–Marquardt (solvePnPRefineLM, or ITERATIVE with guess)
 * Both are checked for positive depth of all corners, reprojection error is
 * recomputed with cv.projectPoints, and the winner is the lower error unless
 * the two are close, in which case the one nearer the previous pose of the
 * same tag wins (temporal consistency).
 */
import type { TagDetection } from '../detection/types';
import type { CameraCalibration, FrameIntrinsics, Mat3, MarkerPose, PoseOutcome, Vec3T } from '../geometry/types';
import type { Point2 } from '../detection/types';
import type { CvMat, CvModule } from './opencv';
import { cvCapabilities } from './opencv';
import {
  cornerDepths,
  flippedRotation,
  invertPose,
  norm,
  reprojectionStats,
  rotationAngleBetweenDeg,
  rotationToEulerZYX,
  rotationToQuaternion,
  rotationToRvec,
  tagObjectPoints,
  validateCorners,
} from './poseMath';

export const POSE_LIMITS = {
  /** Reject if RMS reprojection error exceeds this (pixels, processing frame). */
  maxRmsPx: 3,
  minDistanceMm: 50,
  maxDistanceMm: 20000,
  /**
   * Second solution counts as ambiguous if its RMS is below ratio × best or
   * within absMarginPx of best. Synthetic tests show that with 0.3 px noise on
   * a small distant tag the wrong flip can win with the alternative only
   * ~1.5–1.9× worse, so these thresholds are deliberately generous.
   */
  ambiguityRatio: 2.5,
  ambiguityAbsMarginPx: 0.3,
  /** Previous poses older than this are ignored for temporal selection. */
  temporalWindowMs: 1500,
} as const;

interface Candidate {
  R: Mat3;
  rvec: Vec3T;
  t: Vec3T;
  rmsPx: number;
  maxPx: number;
  projected: Point2[];
}

export interface SolveContext {
  calibration: Pick<CameraCalibration, 'id' | 'source' | 'consistency'>;
  intrinsics: FrameIntrinsics;
  tagSizeMm: number;
  capturedAt: number;
  frameWidth: number;
  frameHeight: number;
  previous?: MarkerPose | null;
}

export class PoseEstimator {
  readonly caps;

  constructor(private readonly cv: CvModule) {
    this.caps = cvCapabilities(cv);
  }

  get primaryMethod(): MarkerPose['method'] {
    return this.caps.ippeSquare ? 'IPPE_SQUARE' : this.caps.ippe ? 'IPPE' : 'ITERATIVE';
  }

  solve(det: TagDetection, ctx: SolveContext): PoseOutcome {
    const fail = (reason: string): PoseOutcome => ({ ok: false, tagId: det.id, reason });
    const K = ctx.intrinsics;
    if (K.width !== ctx.frameWidth || K.height !== ctx.frameHeight) return fail('Intrinsics resolution does not match the processing frame');
    if (!(ctx.tagSizeMm > 0) || !Number.isFinite(ctx.tagSizeMm)) return fail('Invalid tag size');
    if (![K.fx, K.fy, K.cx, K.cy].every((v) => Number.isFinite(v)) || K.fx <= 0 || K.fy <= 0) return fail('Invalid camera intrinsics');
    const check = validateCorners(det.corners, ctx.frameWidth, ctx.frameHeight);
    if (!check.ok) return fail(check.reason);

    const cv = this.cv;
    const obj = tagObjectPoints(ctx.tagSizeMm);
    const mats: CvMat[] = [];
    const keep = <T extends CvMat>(m: T) => (mats.push(m), m);
    try {
      const objM = keep(cv.matFromArray(4, 1, cv.CV_64FC3, obj.flat()));
      const imgM = keep(cv.matFromArray(4, 1, cv.CV_64FC2, det.corners.flatMap((p) => [p.x, p.y])));
      const Km = keep(cv.matFromArray(3, 3, cv.CV_64F, [K.fx, 0, K.cx, 0, K.fy, K.cy, 0, 0, 1]));
      const Dm = keep(cv.matFromArray(5, 1, cv.CV_64F, [...K.distortion]));

      const evaluate = (rv: CvMat, tv: CvMat): Candidate | null => {
        const rvec = Array.from(rv.data64F) as Vec3T;
        const t = Array.from(tv.data64F) as Vec3T;
        if (rvec.length !== 3 || t.length !== 3 || ![...rvec, ...t].every(Number.isFinite)) return null;
        const Rm = keep(new cv.Mat());
        cv.Rodrigues(rv, Rm);
        const R = Array.from(Rm.data64F) as Mat3;
        if (cornerDepths(R, t, ctx.tagSizeMm).some((z) => !(z > 0))) return null; // behind camera
        const proj = keep(new cv.Mat());
        cv.projectPoints(objM, rv, tv, Km, Dm, proj);
        const d = proj.data64F;
        const projected: Point2[] = [0, 1, 2, 3].map((i) => ({ x: d[i * 2], y: d[i * 2 + 1] }));
        const { rmsPx, maxPx } = reprojectionStats(det.corners, projected);
        return { R, rvec, t, rmsPx, maxPx, projected };
      };

      const flag = this.caps.ippeSquare ? cv.SOLVEPNP_IPPE_SQUARE! : this.caps.ippe ? cv.SOLVEPNP_IPPE! : cv.SOLVEPNP_ITERATIVE;
      const rvA = keep(new cv.Mat());
      const tvA = keep(new cv.Mat());
      if (!cv.solvePnP(objM, imgM, Km, Dm, rvA, tvA, false, flag)) return fail('solvePnP failed');
      const a = evaluate(rvA, tvA);

      let b: Candidate | null = null;
      if (a) {
        const Rb = flippedRotation(a.R, a.t);
        if (rotationAngleBetweenDeg(Rb, a.R) > 0.5) {
          const rvB = keep(cv.matFromArray(3, 1, cv.CV_64F, rotationToRvec(Rb)));
          const tvB = keep(cv.matFromArray(3, 1, cv.CV_64F, [...a.t]));
          if (this.caps.refineLM) cv.solvePnPRefineLM!(objM, imgM, Km, Dm, rvB, tvB);
          else cv.solvePnP(objM, imgM, Km, Dm, rvB, tvB, true, cv.SOLVEPNP_ITERATIVE);
          b = evaluate(rvB, tvB);
          // Refinement may collapse back onto A; then it is not a distinct solution.
          if (b && rotationAngleBetweenDeg(b.R, a.R) < 0.5) b = null;
        }
      }

      const cands = [a, b].filter((c): c is Candidate => !!c).sort((x, y) => x.rmsPx - y.rmsPx);
      if (!cands.length) return fail('No solution with the tag in front of the camera');
      let best = cands[0];
      const alt = cands[1] ?? null;
      const ambiguous =
        !!alt && (alt.rmsPx < Math.max(best.rmsPx, 0.05) * POSE_LIMITS.ambiguityRatio || alt.rmsPx - best.rmsPx < POSE_LIMITS.ambiguityAbsMarginPx);
      const prev = ctx.previous;
      if (ambiguous && alt && prev && prev.tagId === det.id && ctx.capturedAt - prev.capturedAt <= POSE_LIMITS.temporalWindowMs) {
        const dBest = rotationAngleBetweenDeg(best.R, prev.rotationMatrix);
        const dAlt = rotationAngleBetweenDeg(alt.R, prev.rotationMatrix);
        if (dAlt < dBest) best = alt;
      }
      const other = best === cands[0] ? alt : cands[0];

      if (best.rmsPx > POSE_LIMITS.maxRmsPx) return fail(`Reprojection error ${best.rmsPx.toFixed(2)} px exceeds ${POSE_LIMITS.maxRmsPx} px`);
      const distanceMm = norm(best.t);
      if (distanceMm < POSE_LIMITS.minDistanceMm || distanceMm > POSE_LIMITS.maxDistanceMm)
        return fail(`Implausible distance ${distanceMm.toFixed(0)} mm (check tag size units)`);

      const pose: MarkerPose = {
        tagId: det.id,
        family: det.family,
        capturedAt: ctx.capturedAt,
        frameWidth: ctx.frameWidth,
        frameHeight: ctx.frameHeight,
        tagSizeMm: ctx.tagSizeMm,
        cornersPx: det.corners.map((p) => ({ x: p.x, y: p.y })) as MarkerPose['cornersPx'],
        method: this.primaryMethod,
        rotationMatrix: best.R,
        rvec: best.rvec,
        quaternion: rotationToQuaternion(best.R),
        euler: rotationToEulerZYX(best.R),
        translationMm: best.t,
        distanceMm,
        cameraInTag: invertPose(best.R, best.t),
        reprojection: { rmsPx: best.rmsPx, maxPx: best.maxPx, projectedPx: best.projected as MarkerPose['reprojection']['projectedPx'] },
        ambiguous,
        alternativeRmsPx: other ? other.rmsPx : null,
        calibrationId: ctx.calibration.id,
        calibrationSource: ctx.calibration.source,
        calibrationQuality: ctx.calibration.consistency.quality,
        intrinsicsStatus: K.status,
      };
      return { ok: true, pose };
    } catch (e) {
      let msg = e instanceof Error ? e.message : String(e);
      // OpenCV.js throws C++ exceptions as numeric pointers.
      if (typeof e === 'number' && cv.exceptionFromPtr) {
        try {
          msg = cv.exceptionFromPtr(e).msg;
        } catch {
          /* keep numeric message */
        }
      }
      return fail(`OpenCV error: ${msg}`);
    } finally {
      for (const m of mats) m.delete();
    }
  }
}
