import type { CameraStartReport } from '../camera/camera';
import type { TagDetection } from '../detection/types';
import type { SensorSample } from '../motion/motion';
import type { CameraCalibration, MarkerPose, RoomGeometry } from '../geometry/types';

export interface ScanSession {
  id: string;
  schemaVersion: 1;
  startedAt: number;
  endedAt: number | null;
  status: 'active' | 'completed' | 'aborted';
  userAgent: string;
  camera: { width: number; height: number; facingMode: string | null; label: string; deviceId?: string | null } | null;
  sensors: { motion: string; orientation: string };
  counts: { detectionEvents: number; tagObservations: number; motionSamples: number; poseEstimates?: number };
  /** Calibration active when the session started (Sprint 2), else null. */
  calibrationId: string | null;
  /** Physical tag edge used for pose, mm (Sprint 2). */
  tagSizeMm?: number | null;
  /** Frame size passed to the detector / PnP (Sprint 2). */
  processing?: { width: number; height: number; maxSide: number } | null;
  /** Requested vs actual camera settings at session start. */
  cameraReport?: CameraStartReport | null;
  geometry: RoomGeometry | null;
}

export interface DetectionEventRecord {
  id?: number;
  sessionId: string;
  /** Wall-clock ms when the frame was captured. */
  capturedAt: number;
  source: 'camera' | 'still-image';
  frameWidth: number;
  frameHeight: number;
  processingTimeMs: number;
  detections: TagDetection[];
}

export type MotionSampleRecord = SensorSample & { id?: number; sessionId: string };

/** Includes samples, measured distances, tag size, K, distortion, camera identity and processing resolution. */
export type CalibrationRecord = CameraCalibration;

/** Tag pose relative to the camera, plus reprojection error and calibration provenance. */
export type PoseRecord = MarkerPose & { id?: number; sessionId: string; source: 'camera' | 'still-image' };

export interface SettingRecord {
  key: string;
  value: unknown;
  updatedAt: number;
}

export const SETTING_KEYS = {
  activeCalibrationId: 'activeCalibrationId',
  tagSizeMm: 'tagSizeMm',
  selectedCameraId: 'selectedCameraId',
} as const;
