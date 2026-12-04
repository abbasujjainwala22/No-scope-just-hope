/**
 * Types mirroring the objects produced by the vendored
 * `AprilTagDetector.detect()` (public/apriltag/apriltag-wasm-wrapper.js).
 * Coordinates are in pixels of the grayscale frame passed to the detector.
 */
export interface Point2 {
  x: number;
  y: number;
}

export interface TagDetection {
  id: number;
  family: string;
  familyId: number;
  center: Point2;
  /** Four corners in the order returned by AprilTag (det->p[0..3]). */
  corners: [Point2, Point2, Point2, Point2];
  decisionMargin: number;
  hamming: number;
  /** Mean in-image edge angle in radians (2D only, not a 3D pose). */
  rotation: number;
}

export interface DetectionResult {
  detections: TagDetection[];
  processingTimeMs: number;
  frameWidth: number;
  frameHeight: number;
}

export interface DetectorParams {
  quadDecimate?: number;
  quadSigma?: number;
  refineEdges?: boolean;
  decodeSharpening?: number;
  debug?: boolean;
}

/** Messages accepted by the vendored detector-worker.js. */
export type WorkerRequest =
  | { type: 'setup'; family: string; hammingDist: number; params: DetectorParams | null }
  | { type: 'setParameters'; params: DetectorParams }
  | { type: 'detect'; imageData: ArrayBuffer; width: number; height: number }
  | { type: 'cleanup' };

/** Messages posted by the vendored detector-worker.js. */
export type WorkerResponse =
  | { type: 'initialized' }
  | { type: 'setup-complete'; family: string }
  | { type: 'family-added'; family: string }
  | { type: 'parameters-set' }
  | { type: 'detection-result'; detections: TagDetection[]; processingTime: number }
  | { type: 'busy'; message: string }
  | { type: 'cleanup-complete' }
  | { type: 'error'; message: string; error?: string; code?: number };
