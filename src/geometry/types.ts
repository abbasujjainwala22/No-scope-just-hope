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

export type CalibrationQuality = 'single-sample' | 'consistent' | 'fair' | 'inconsistent';

/**
 * Pinhole intrinsics valid for one processing resolution of one camera.
 * Quick samples or a manually configured lens field of view.
 */
export interface CameraCalibration {
  id: string;
  schemaVersion: 1;
  source: 'quick-approximate' | 'manual-fov';
  label: 'QUICK APPROXIMATE CALIBRATION' | 'MANUAL FOV';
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
