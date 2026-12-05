/**
 * Per-frame pose orchestration: resolves intrinsics for the frame the
 * detector actually processed, runs the estimator per tag, and keeps the
 * previous pose per tag ID for temporal disambiguation.
 */
import { resolveIntrinsics } from '../calibration/quickCalibration';
import type { DetectionResult } from '../detection/types';
import type { CameraCalibration, CameraIdentity, FrameIntrinsics, MarkerPose, PoseOutcome } from '../geometry/types';
import { loadOpenCv, type CvModule } from './opencv';
import { PoseEstimator } from './poseEstimator';

export type PoseEngineState = 'not-loaded' | 'loading' | 'ready' | 'error';

export interface FramePoses {
  capturedAt: number;
  frameWidth: number;
  frameHeight: number;
  intrinsics: FrameIntrinsics | null;
  /** Set when the calibration cannot be used for this frame at all. */
  blocked: string | null;
  warnings: string[];
  outcomes: PoseOutcome[];
}

export class PoseService {
  private estimator: PoseEstimator | null = null;
  /** Loaded OpenCV module (shared with checkerboard calibration). */
  cv: CvModule | null = null;
  private loading: Promise<PoseEstimator> | null = null;
  private previous = new Map<number, MarkerPose>();
  state: PoseEngineState = 'not-loaded';
  error: string | null = null;

  get ready(): boolean {
    return !!this.estimator;
  }

  get capabilities() {
    return this.estimator?.caps ?? null;
  }

  get method() {
    return this.estimator?.primaryMethod ?? null;
  }

  load(): Promise<PoseEstimator> {
    if (this.estimator) return Promise.resolve(this.estimator);
    this.state = 'loading';
    this.loading ??= loadOpenCv()
      .then((cv) => {
        this.cv = cv;
        this.estimator = new PoseEstimator(cv);
        this.state = 'ready';
        return this.estimator;
      })
      .catch((e: Error) => {
        this.state = 'error';
        this.error = e.message;
        this.loading = null;
        throw e;
      });
    return this.loading;
  }

  resetHistory(): void {
    this.previous.clear();
  }

  estimate(result: DetectionResult, capturedAt: number, calibration: CameraCalibration, camera: CameraIdentity | null, tagSizeMm: number): FramePoses {
    const base = { capturedAt, frameWidth: result.frameWidth, frameHeight: result.frameHeight };
    if (!this.estimator) return { ...base, intrinsics: null, blocked: 'OpenCV not loaded yet', warnings: [], outcomes: [] };
    const r = resolveIntrinsics(calibration, result.frameWidth, result.frameHeight, camera);
    if (!r.ok) return { ...base, intrinsics: null, blocked: r.reason, warnings: [], outcomes: [] };
    const warnings = [...r.warnings];
    if (calibration.source === 'quick-approximate' && Math.abs(tagSizeMm - calibration.tagSizeMm) > 0.01)
      warnings.push(`Pose uses tag size ${tagSizeMm} mm; calibration used ${calibration.tagSizeMm} mm. Make sure the printed tags match.`);
    const outcomes = result.detections.map((det) => {
      const prev = this.previous.get(det.id) ?? null;
      const out = this.estimator!.solve(det, {
        calibration,
        intrinsics: r.intrinsics,
        tagSizeMm,
        capturedAt,
        frameWidth: result.frameWidth,
        frameHeight: result.frameHeight,
        previous: prev,
      });
      if (out.ok) this.previous.set(det.id, out.pose);
      return out;
    });
    return { ...base, intrinsics: r.intrinsics, blocked: null, warnings, outcomes };
  }
}
