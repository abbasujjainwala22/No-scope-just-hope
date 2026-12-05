import type { FloorAnchors, RoomFootprint } from './geometry/photogrammetry';

export type RoomType = 'bedroom' | 'kitchen' | 'bathroom' | 'living' | 'stairs' | 'hallway' | 'garage' | 'other';

export type HomeType = 'house' | 'apartment' | 'townhouse';
export type Answer = 'yes' | 'no' | 'unsure';
export type RoomStatus = 'complete' | 'partial' | 'not_scanned';
export type Units = 'm' | 'ft';
export type Severity = 'high' | 'medium' | 'low';

/**
 * Measured room size in metres. Users don't type this in: it stays null until the
 * scanner can measure rooms (see src/geometry/types.ts), and the plan shows a
 * typical size for the room type until then.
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
}

export interface Room {
  id: string;
  floorId: string;
  name: string;
  type: RoomType;
  capture: Capture | null;
  dimensions: Dimensions | null;
  footprint?: RoomFootprint;
  answers: Record<string, Answer>;
  createdAt: string;
  updatedAt: string;
}

export interface Floor {
  id: string;
  name: string;
  level: number;
  anchors?: FloorAnchors;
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
}

export type CaptureStep = 'tips' | 'record' | 'review' | 'safety';
