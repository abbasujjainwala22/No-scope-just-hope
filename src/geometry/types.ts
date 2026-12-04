/**
 * Interfaces for future geometry work. Nothing here is implemented yet.
 *
 * Current HomeScore output is 2D only: tag IDs and corner pixel coordinates.
 * Turning those into metric 3D pose requires (a) per-device camera
 * intrinsics from a calibration step, (b) the physical printed tag size,
 * and (c) a pose solver such as AprilTag's estimate_tag_pose (present in
 * the C library but NOT exported by the vendored WASM build). Even then,
 * accuracy depends on calibration quality, focus, motion blur and distance,
 * and will not be millimetre-accurate from a phone camera.
 */
import type { Point2 } from '../detection/types';

/** Pinhole intrinsics + distortion for one camera at one resolution. */
export interface CameraCalibration {
  id: string;
  deviceLabel: string;
  imageWidth: number;
  imageHeight: number;
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  /** OpenCV-style [k1, k2, p1, p2, k3]. */
  distortion: number[];
  reprojectionErrorPx: number;
  createdAt: number;
}

/** Rigid transform of a tag in camera coordinates (metres, row-major 3x3). */
export interface MarkerPose {
  tagId: number;
  family: string;
  tagSizeM: number;
  rotation: [number, number, number, number, number, number, number, number, number];
  translationM: [number, number, number];
  /** Solver reprojection error in pixels; required to judge quality. */
  errorPx: number;
}

export interface PoseEstimator {
  estimate(corners: [Point2, Point2, Point2, Point2], tagSizeM: number, calib: CameraCalibration): MarkerPose | null;
}

export interface RoomPlane {
  id: string;
  kind: 'floor' | 'wall' | 'ceiling' | 'unknown';
  /** Plane normal and offset in the room frame (n·x = d). */
  normal: [number, number, number];
  d: number;
}

export interface RoomGeometry {
  schemaVersion: 1;
  sessionId: string;
  /** Tag ID -> pose in room frame, once reconstruction exists. */
  markers: Record<number, MarkerPose>;
  planes: RoomPlane[];
  /** Explicit uncertainty so downstream scoring never treats estimates as exact. */
  uncertaintyM: number | null;
}

export interface RoomReconstructor {
  addObservation(sessionId: string, frameTime: number, poses: MarkerPose[]): void;
  build(sessionId: string): Promise<RoomGeometry | null>;
}
