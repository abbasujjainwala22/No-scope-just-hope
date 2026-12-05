/**
 * Geometry types.
 *
 * Coordinate conventions (identical to AprilTag's apriltag_pose.c and OpenCV):
 *  - Image: pixels of the *processing frame* passed to the detector
 *    (x right, y down). Never CSS/overlay coordinates.
 *  - Camera: x right, y down, z forward (optical axis), millimetres.
 *  - Tag: origin at tag centre, x right, y down, z into the tag (away from a
 *    camera facing it). Corner i of the detector maps to TAG_OBJECT_POINTS[i].
 *
 * Accuracy is limited by the QUICK APPROXIMATE calibration (assumed principal
 * point and zero distortion), corner precision, focus and motion blur.
 * Nothing here is verified to a stated millimetre tolerance.
 */
import type { Point2 } from '../detection/types';

export type Mat3 = [number, number, number, number, number, number, number, number, number];
export type Vec3T = [number, number, number];

export interface CameraIdentity {
  deviceId: string | null;
  label: string;
  facingMode: string | null;
  /** Track resolution reported by getSettings() at calibration time. */
  trackWidth: number;
  trackHeight: number;
  /** Track zoom from getSettings(), when the browser exposes it (Sprint 3). */
  zoom?: number | null;
}

export interface CalibrationSample {
  capturedAt: number;
  tagId: number;
  distanceMm: number;
  tagSizeMm: number;
  frameWidth: number;
  frameHeight: number;
  corners: [Point2, Point2, Point2, Point2];
  /** Mean length of the two near-horizontal / near-vertical edges, px. */
  horizontalEdgePx: number;
  verticalEdgePx: number;
  fx: number;
  fy: number;
  metrics: SampleMetrics;
}

export interface SampleMetrics {
  minEdgePx: number;
  inPlaneRotationDeg: number;
  /** |opposite edge length difference| / mean, as a fraction. */
  horizontalEdgeMismatch: number;
  verticalEdgeMismatch: number;
  maxCornerAngleErrorDeg: number;
  /** horizontal / vertical mean edge length. */
  edgeAspect: number;
  /** Tag centre distance from image centre as a fraction of the half-diagonal. */
  centreOffset: number;
  borderMarginPx: number;
  decisionMargin: number;
  hamming: number;
}

export type CalibrationQuality = 'single-sample' | 'consistent' | 'fair' | 'inconsistent' | 'good' | 'acceptable' | 'poor';

/**
 * Pixel coordinate convention of stored intrinsics.
 *  - 'apriltag': continuous coordinates, pixel i spans [i, i+1) (centre i+0.5).
 *    AprilTag detector corners use this.
 *  - 'opencv': pixel centre at integer i. calibrateCamera / cornerSubPix use this.
 * resolveIntrinsics converts everything to 'apriltag' for pose estimation.
 */
export type PixelConvention = 'apriltag' | 'opencv';

/** Pinhole intrinsics valid for one processing resolution of one camera. */
export type CameraCalibration = QuickCalibration | CheckerboardCalibration;

export interface QuickCalibration {
  id: string;
  schemaVersion: 1;
  source: 'quick-approximate';
  label: 'QUICK APPROXIMATE CALIBRATION';
  /** Absent on Sprint 2 records, which used the AprilTag convention. */
  pixelConvention?: 'apriltag';
  createdAt: number;
  camera: CameraIdentity;
  processingWidth: number;
  processingHeight: number;
  tagSizeMm: number;
  samples: CalibrationSample[];
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  principalPointSource: 'image-centre-approximation';
  /** OpenCV order [k1, k2, p1, p2, k3]. */
  distortion: [number, number, number, number, number];
  distortionSource: 'assumed-zero';
  /** Row-major 3x3 camera matrix at processing resolution. */
  cameraMatrix: Mat3;
  consistency: { fxSpreadPct: number | null; fySpreadPct: number | null; quality: CalibrationQuality };
}

export interface CheckerboardSpec {
  /** Squares across × down (10 × 7 → 9 × 6 inner corners). */
  squaresX: number;
  squaresY: number;
  squareMm: number;
}

export interface CheckerboardView {
  capturedAt: number;
  frameWidth: number;
  frameHeight: number;
  /** Inner corners row-major (innerX per row), 'opencv' pixel convention. */
  corners: Point2[];
  innerX: number;
  innerY: number;
  /** Median 10–90 % edge rise width (px) across board edges; lower = sharper. */
  blurPx: number;
  /** Median square size in pixels. */
  squarePx: number;
  /** Descriptor used for redundancy checks. */
  descriptor: number[];
  /** Filled after calibration. */
  reprojectionErrorPx?: number;
}

export interface CheckerboardCalibration {
  id: string;
  schemaVersion: 1;
  source: 'checkerboard';
  label: 'CHECKERBOARD CALIBRATION';
  pixelConvention: 'opencv';
  createdAt: number;
  camera: CameraIdentity;
  processingWidth: number;
  processingHeight: number;
  board: CheckerboardSpec;
  views: CheckerboardView[];
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  principalPointSource: 'calibrated';
  /** OpenCV order [k1, k2, p1, p2, k3]. */
  distortion: [number, number, number, number, number];
  distortionSource: 'calibrated';
  /** Flags passed to calibrateCameraExtended, e.g. ['CALIB_FIX_K3']. */
  flags: string[];
  cameraMatrix: Mat3;
  /** Overall RMS reprojection error returned by calibrateCameraExtended (px). */
  rmsPx: number;
  perViewErrorsPx: number[];
  /** 1σ estimates for fx, fy, cx, cy, k1, k2, p1, p2, k3 from OpenCV. */
  stdDev: { fx: number; fy: number; cx: number; cy: number; k: number[] };
  /** Fraction of a 4×4 image grid touched by at least one board view. */
  coverage: number;
  /** Max out-of-plane tilt among views (deg, approximate). */
  maxTiltDeg: number;
  consistency: { fxSpreadPct: null; fySpreadPct: null; quality: CalibrationQuality };
}

/** Intrinsics actually used for one frame (possibly scaled from the calibration). */
export interface FrameIntrinsics {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  distortion: [number, number, number, number, number];
  width: number;
  height: number;
  status: 'exact' | 'scaled';
}

export interface EulerZYX {
  /** R = Rz(rz) · Ry(ry) · Rx(rx), axes of the camera frame, degrees. */
  rxDeg: number;
  ryDeg: number;
  rzDeg: number;
  /** ry near ±90°: rx and rz are not separately meaningful. */
  gimbalLock: boolean;
}

/** Pose of the TAG expressed in the CAMERA frame: X_cam = R · X_tag + t. */
export interface MarkerPose {
  tagId: number;
  family: string;
  capturedAt: number;
  frameWidth: number;
  frameHeight: number;
  tagSizeMm: number;
  cornersPx: [Point2, Point2, Point2, Point2];
  method: 'IPPE_SQUARE' | 'IPPE' | 'ITERATIVE';
  rotationMatrix: Mat3;
  rvec: Vec3T;
  /** Unit quaternion [w, x, y, z] of rotationMatrix. */
  quaternion: [number, number, number, number];
  euler: EulerZYX;
  translationMm: Vec3T;
  /** |t|: camera centre to tag centre. */
  distanceMm: number;
  /** Inverse transform: pose of the CAMERA expressed in the TAG frame. */
  cameraInTag: { rotationMatrix: Mat3; positionMm: Vec3T };
  reprojection: { rmsPx: number; maxPx: number; projectedPx: [Point2, Point2, Point2, Point2] };
  /** Second planar solution existed with similar error; chosen by temporal consistency or lowest error. */
  ambiguous: boolean;
  alternativeRmsPx: number | null;
  calibrationId: string;
  calibrationSource: CameraCalibration['source'];
  calibrationQuality: CalibrationQuality;
  intrinsicsStatus: FrameIntrinsics['status'];
}

export type PoseOutcome =
  | { ok: true; pose: MarkerPose }
  | { ok: false; tagId: number; reason: string };

export interface RoomPlane {
  id: string;
  kind: 'floor' | 'wall' | 'ceiling' | 'unknown';
  normal: Vec3T;
  d: number;
}

/** Sprint 3: not implemented. */
export interface RoomGeometry {
  schemaVersion: 1;
  sessionId: string;
  markers: Record<number, MarkerPose>;
  planes: RoomPlane[];
  uncertaintyMm: number | null;
}

export interface RoomReconstructor {
  addObservation(sessionId: string, frameTime: number, poses: MarkerPose[]): void;
  build(sessionId: string): Promise<RoomGeometry | null>;
}
