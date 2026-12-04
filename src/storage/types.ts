import type { TagDetection } from '../detection/types';
import type { SensorSample } from '../motion/motion';
import type { CameraCalibration, RoomGeometry } from '../geometry/types';

export interface ScanSession {
  id: string;
  schemaVersion: 1;
  startedAt: number;
  endedAt: number | null;
  status: 'active' | 'completed' | 'aborted';
  userAgent: string;
  camera: { width: number; height: number; facingMode: string | null; label: string } | null;
  sensors: { motion: string; orientation: string };
  counts: { detectionEvents: number; tagObservations: number; motionSamples: number };
  /** Reserved for future work; always null today. */
  calibrationId: string | null;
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

export type CalibrationRecord = CameraCalibration;
