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

export interface Room {
  id: string;
  homeId: string;
  floorId: string;
  name: string;
  type: RoomType;
  dims: RoomDimensions;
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
