/**
 * Assisted video-to-floorplan data model.
 * Room dimensions are USER-CONFIRMED (typed in by the user). Nothing here is
 * derived from video or AprilTag poses.
 */
export interface Home {
  id: string;
  name: string;
  address: string;
  createdAt: number;
  updatedAt: number;
  tour?: TourConfig;
}

export interface Floor {
  id: string;
  homeId: string;
  name: string;
  /** Display order, 0 = ground. */
  level: number;
  createdAt: number;
}

export type RoomType = 'bedroom' | 'living' | 'kitchen' | 'bathroom' | 'hallway' | 'laundry' | 'other';
export type RoomShape = 'rectangle' | 'l-shape';
export type CheckpointStatus = 'pending' | 'captured' | 'missing';
export type CheckpointKind = 'wall' | 'corner' | 'door' | 'window';

export interface Checkpoint {
  id: string;
  kind: CheckpointKind;
  label: string;
  status: CheckpointStatus;
  /** Recording that was running when the checkpoint was marked captured. */
  recordingId: string | null;
  updatedAt: number;
  note?: string;
}

export interface RoomDimensions {
  shape: RoomShape;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  /** L-shape only: rectangular cut-out removed from the top-right corner. */
  cutLengthMm: number | null;
  cutWidthMm: number | null;
  /** The user explicitly confirmed these values. */
  confirmed: boolean;
  confirmedAt: number | null;
  source: 'user-confirmed';
}

export type WallIndex = 1 | 2 | 3 | 4;

/** Door opening placed on a wall (user-entered). `toRoomId` links rooms for tour navigation. */
export interface Doorway {
  id: string;
  wall: WallIndex;
  /** Distance from the wall's start corner to the opening centre (mm). */
  offsetMm: number;
  widthMm: number;
  heightMm: number;
  toRoomId: string | null;
}

export interface WindowSpec {
  id: string;
  wall: WallIndex;
  offsetMm: number;
  widthMm: number;
  heightMm: number;
  sillMm: number;
}

export type SurfaceId = 'wall-1' | 'wall-2' | 'wall-3' | 'wall-4' | 'entrance' | 'floor' | 'ceiling';
export const SURFACES: SurfaceId[] = ['wall-1', 'wall-2', 'wall-3', 'wall-4', 'entrance', 'floor', 'ceiling'];

/**
 * A user-chosen photo for a surface. 'texture' maps the photo flat onto the
 * surface (only sensible for straight-on shots); 'panel' shows it as an
 * in-world photo panel and makes no geometric claim.
 */
export interface SurfaceAssignment {
  frameId: string;
  mode: 'texture' | 'panel';
  assignedAt: number;
  /** How the assignment was made: user picked, or user accepted a checkpoint-time suggestion. */
  via: 'manual' | 'checkpoint-suggestion';
}

/** A still extracted locally from a room recording. */
export interface ExtractedFrame {
  id: string;
  homeId: string;
  floorId: string;
  roomId: string;
  recordingId: string;
  /** Position in the original video (seconds). */
  timeSec: number;
  width: number;
  height: number;
  /** JPEG, longest side ≤ 960 px. */
  blob: Blob;
  sizeBytes: number;
  sharpness: number;
  /** User kept this frame as a candidate. */
  selected: boolean;
  createdAt: number;
}

export interface TourConfig {
  startRoomId: string | null;
  eyeHeightMm: number;
  updatedAt: number;
}

export interface Room {
  id: string;
  homeId: string;
  floorId: string;
  name: string;
  type: RoomType;
  dims: RoomDimensions;
  doorways?: Doorway[];
  windows?: WindowSpec[];
  surfaces?: Partial<Record<SurfaceId, SurfaceAssignment>>;
  /** Position of the room's top-left corner on the floor plan (mm). null = auto layout. */
  positionMm: { x: number; y: number } | null;
  checkpoints: Checkpoint[];
  /** User confirmed the room has no doors / no windows (so none are expected). */
  noDoors: boolean;
  noWindows: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface RecordingRef {
  id: string;
  homeId: string;
  floorId: string;
  roomId: string;
  startedAt: number;
  durationMs: number;
  mimeType: string;
  sizeBytes: number;
  /** Stored locally in IndexedDB; never uploaded. */
  blob: Blob | null;
  width: number;
  height: number;
}
