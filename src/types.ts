import type { Doorway, SurfaceAssignment, SurfaceId, TourConfig, WindowSpec } from './home/types';

export type { Doorway, SurfaceAssignment, SurfaceId, TourConfig, WindowSpec };

export type RoomType = 'bedroom' | 'kitchen' | 'bathroom' | 'living' | 'stairs' | 'hallway' | 'garage' | 'other';

export type HomeType = 'house' | 'apartment' | 'townhouse';
export type Answer = 'yes' | 'no' | 'unsure';
export type RoomStatus = 'complete' | 'partial' | 'not_scanned';
export type Units = 'm' | 'ft';
export type Severity = 'high' | 'medium' | 'low';

/**
 * Room size in metres, typed in and confirmed by the user (tape or laser
 * measure) in the capture flow's Measure step. Never derived from video.
 * Null until confirmed; the plan then draws a typical size for the room type.
 * `doors` / `windows` are counts the user confirms (positions are optional).
 */
export interface Dimensions {
  length: number;
  width: number;
  height: number;
  doors: number;
  windows: number;
}

export type CaptureSource = 'camera' | 'upload' | 'skipped' | 'demo';

export interface Capture {
  source: CaptureSource;
  recordedAt: string;
  durationSec: number;
  /** Checkpoints (walls, floor, ceiling) the user says the walkthrough covers. */
  checkpoints: string[];
  /** True when a video blob is stored on this device (IndexedDB). */
  hasVideo: boolean;
  /** Seconds into the recording when each checkpoint was tapped (used to suggest tour photos). */
  checkpointTimes?: Record<string, number>;
  /** ID of the saved recording (IndexedDB "homescore" recordings store) this capture refers to. */
  recordingId?: string;
  /** ID of the capture-flow run (scan session) that produced it. */
  sessionId?: string;
}

export type RoomShape = 'rectangle' | 'l-shape';

/** How `dimensions` was obtained. Only typed-in, user-confirmed measurements exist today. */
export type DimensionsSource = 'user-confirmed' | 'demo';

export interface Room {
  id: string;
  floorId: string;
  name: string;
  type: RoomType;
  capture: Capture | null;
  dimensions: Dimensions | null;
  answers: Record<string, Answer>;
  createdAt: string;
  updatedAt: string;
  /** Who provided `dimensions` and when (absent on older records). */
  dimensionsSource?: DimensionsSource;
  dimensionsConfirmedAt?: string;
  /** L-shape: a rectangle with a cut-out (metres) removed from the top-right corner. */
  shape?: RoomShape;
  cutout?: { length: number; width: number } | null;
  /** Top-left corner on the floor plan in metres; null/absent = automatic layout. */
  position?: { x: number; y: number } | null;
  /** Door/window positions along walls (mm), used by the plan and the virtual tour. */
  doorways?: Doorway[];
  windows?: WindowSpec[];
  /** User-chosen video frames for each surface in the virtual tour. */
  surfaces?: Partial<Record<SurfaceId, SurfaceAssignment>>;
}

export interface Floor {
  id: string;
  name: string;
  level: number;
}

export interface Home {
  id: string;
  name: string;
  homeType: HomeType;
  units: Units;
  floors: Floor[];
  rooms: Room[];
  createdAt: string;
  updatedAt: string;
  /** Virtual tour settings (last room, eye height). */
  tour?: TourConfig;
}

export type CaptureStep = 'tips' | 'record' | 'review' | 'measure' | 'safety';
