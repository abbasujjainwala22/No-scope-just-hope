/**
 * Bridge from the app's Home/Room model (metres, localStorage) to the shared
 * geometry engine (src/home/geometry*.ts, millimetres) used by the 2D plan,
 * the 3D Floor View and the virtual tour. One source of truth: the room's
 * user-confirmed `dimensions`, `shape/cutout`, `position`, doorways and windows.
 * Rooms without confirmed dimensions are drawn at a typical size and flagged.
 */
import { emptyDims } from '../home/geometry';
import type { Floor as GeoFloor, Room as GeoRoom, RoomType as GeoRoomType } from '../home/types';
import { DEFAULT_HEIGHT, TYPICAL_SIZE } from './constants';
import type { Floor, Home, Room } from '../types';

const MM = 1000;

const GEO_TYPE: Record<Room['type'], GeoRoomType> = {
  bedroom: 'bedroom',
  kitchen: 'kitchen',
  bathroom: 'bathroom',
  living: 'living',
  stairs: 'hallway',
  hallway: 'hallway',
  garage: 'other',
  other: 'other',
};

/** True when the room has dimensions the user confirmed (or demo data). */
export const hasConfirmedDims = (r: Room) => !!r.dimensions;

export function toGeoRoom(homeId: string, r: Room): GeoRoom {
  const d = r.dimensions;
  const [tl, tw] = TYPICAL_SIZE[r.type];
  const dims = {
    ...emptyDims(),
    shape: (r.shape ?? 'rectangle') as 'rectangle' | 'l-shape',
    lengthMm: Math.round((d?.length ?? tl) * MM),
    widthMm: Math.round((d?.width ?? tw) * MM),
    heightMm: Math.round((d?.height ?? DEFAULT_HEIGHT) * MM),
    cutLengthMm: r.cutout ? Math.round(r.cutout.length * MM) : null,
    cutWidthMm: r.cutout ? Math.round(r.cutout.width * MM) : null,
    // Typical sizes are drawn, but never treated as verified.
    confirmed: !!d,
    confirmedAt: r.dimensionsConfirmedAt ? Date.parse(r.dimensionsConfirmedAt) : null,
  };
  if (dims.shape === 'l-shape' && !r.cutout) dims.shape = 'rectangle';
  const t = Date.parse(r.updatedAt) || 0;
  return {
    id: r.id,
    homeId,
    floorId: r.floorId,
    name: r.name,
    type: GEO_TYPE[r.type],
    dims,
    positionMm: r.position ? { x: Math.round(r.position.x * MM), y: Math.round(r.position.y * MM) } : null,
    doorways: r.doorways ?? [],
    windows: r.windows ?? [],
    surfaces: r.surfaces ?? {},
    checkpoints: (r.capture?.checkpoints ?? [])
      .filter((c) => c.startsWith('Wall '))
      .map((c) => ({ id: `wall-${c.slice(5)}`, kind: 'wall' as const, label: c, status: 'captured' as const, recordingId: null, updatedAt: t })),
    noDoors: (d?.doors ?? 1) === 0,
    noWindows: (d?.windows ?? 1) === 0,
    createdAt: Date.parse(r.createdAt) || 0,
    updatedAt: t,
  };
}

export const toGeoRooms = (home: Home, rooms: Room[] = home.rooms) => rooms.map((r) => toGeoRoom(home.id, r));

export const toGeoFloors = (home: Home): GeoFloor[] => home.floors.map((f: Floor) => ({ id: f.id, homeId: home.id, name: f.name, level: f.level, createdAt: 0 }));

/** Length of a wall (metres) for door/window placement. Walls 1/3 run along the length, 2/4 along the width. */
export function wallLength(r: Room, wall: 1 | 2 | 3 | 4): number {
  const [tl, tw] = TYPICAL_SIZE[r.type];
  const L = r.dimensions?.length ?? tl;
  const W = r.dimensions?.width ?? tw;
  return wall === 1 || wall === 3 ? L : W;
}

/** ID of the recording a room's current capture refers to (legacy rooms: `roomId@recordedAt`). */
export const recordingKey = (r: Room) => (r.capture?.hasVideo ? (r.capture.recordingId ?? `${r.id}@${r.capture.recordedAt}`) : null);
