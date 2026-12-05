import type { Room } from '../types';
import { DEFAULT_HEIGHT, TYPICAL_SIZE } from './constants';

export interface PlacedRoom {
  room: Room;
  x: number;
  y: number;
  w: number;
  d: number;
  h: number;
  /** True when the room hasn't been measured and is drawn at the typical size for its type. */
  estimated: boolean;
  outline?: [number, number][];
}

export interface FloorLayout {
  rooms: PlacedRoom[];
  width: number;
  depth: number;
}

/**
 * Schematic layout: rooms are packed left to right in rows, walls touching.
 * We only know each room's size, not where it sits, so the plan says so.
 */
export function layoutFloor(rooms: Room[]): FloorLayout {
  const mapped = rooms.flatMap((room) => room.footprint ? [{ room, footprint: room.footprint }] : []);
  if (mapped.length) {
    const points = mapped.flatMap(({ footprint }) => footprint.corners);
    const minX = Math.min(...points.map(([x]) => x));
    const minY = Math.min(...points.map(([, y]) => y));
    const placed = mapped.map(({ room, footprint }): PlacedRoom => {
      const outline = footprint.corners.map(([x, y]): [number, number] => [x - minX, y - minY]);
      const x = Math.min(...outline.map(([px]) => px));
      const y = Math.min(...outline.map(([, py]) => py));
      return { room, outline, x, y, w: Math.max(...outline.map(([px]) => px)) - x,
        d: Math.max(...outline.map(([, py]) => py)) - y, h: footprint.heightM ?? DEFAULT_HEIGHT, estimated: false };
    });
    return { rooms: placed, width: Math.max(...placed.map((p) => p.x + p.w)),
      depth: Math.max(...placed.map((p) => p.y + p.d)) };
  }

  const sized = rooms.map((room) => ({
    room,
    w: room.dimensions?.length || TYPICAL_SIZE[room.type][0],
    d: room.dimensions?.width || TYPICAL_SIZE[room.type][1],
    h: room.dimensions?.height || DEFAULT_HEIGHT,
    estimated: !room.dimensions,
  }));
  if (sized.length === 0) return { rooms: [], width: 0, depth: 0 };

  const area = sized.reduce((s, r) => s + r.w * r.d, 0);
  const rowLimit = Math.max(Math.sqrt(area) * 1.4, ...sized.map((r) => r.w));

  const placed: PlacedRoom[] = [];
  let x = 0;
  let y = 0;
  let rowDepth = 0;
  let width = 0;
  for (const r of sized) {
    if (x > 0 && x + r.w > rowLimit + 0.01) {
      x = 0;
      y += rowDepth;
      rowDepth = 0;
    }
    placed.push({ ...r, x, y });
    x += r.w;
    rowDepth = Math.max(rowDepth, r.d);
    width = Math.max(width, x);
  }
  return { rooms: placed, width, depth: y + rowDepth };
}
