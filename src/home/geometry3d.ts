/**
 * Shared 3D geometry derived from the SAME source as the 2D plan:
 * roomPolygon() (user-confirmed dimensions) + layoutRooms() (saved positions).
 * Units: plan uses mm with x right / y down; 3D uses metres with x right,
 * y up, z = plan y. Nothing here comes from video.
 */
import { DEFAULT_HEIGHT_MM } from './constants';
import { dimsValid, layoutRooms, roomPolygon } from './geometry';
import type { Doorway, Room, WallIndex, WindowSpec } from './types';

export const MM = 0.001;

export interface P2 {
  x: number;
  y: number;
}

export interface Opening {
  kind: 'door' | 'window';
  id: string;
  /** Along the edge, metres from edge start. */
  u0: number;
  u1: number;
  /** Height range, metres from floor. */
  v0: number;
  v1: number;
  toRoomId: string | null;
}

export interface Edge {
  /** Endpoints in floor-plan metres (absolute). */
  a: P2;
  b: P2;
  length: number;
  wall: WallIndex;
  /** Unit inward normal in plan coordinates. */
  inward: P2;
  openings: Opening[];
}

export interface Room3D {
  room: Room;
  /** Absolute polygon in metres. */
  poly: P2[];
  heightM: number;
  verified: boolean;
  edges: Edge[];
  centre: P2;
}

/** Logical wall (1..4) for polygon edge k. Rectangle: top, right, bottom, left. L-shape notch edges belong to walls 1 and 2. */
export function edgeWallIndex(polyLength: number, k: number): WallIndex {
  if (polyLength === 4) return (k + 1) as WallIndex;
  return ([1, 2, 1, 2, 3, 4] as WallIndex[])[k];
}

export function pointInPolygon(p: P2, poly: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Distance from p to the polygon boundary. */
export function distanceToBoundary(p: P2, poly: P2[]): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    d = Math.min(d, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return d;
}

export function centroid(poly: P2[]): P2 {
  // Area-weighted centroid; for L-shapes it can sit near the notch, so fall back to the largest-rect centre if outside.
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const c = p.x * q.y - q.x * p.y;
    a += c;
    cx += (p.x + q.x) * c;
    cy += (p.y + q.y) * c;
  }
  a /= 2;
  const c = { x: cx / (6 * a), y: cy / (6 * a) };
  if (pointInPolygon(c, poly)) return c;
  return { x: (poly[0].x + poly[poly.length - 1].x) / 2 + 0.5, y: (poly[0].y + poly[poly.length - 1].y) / 2 };
}

/**
 * Split a wall of length L and height H into solid rectangles around openings
 * (doors: floor to head; windows: sill to head). Returns [u0,u1,v0,v1] in metres.
 */
export function wallPieces(L: number, H: number, openings: Pick<Opening, 'u0' | 'u1' | 'v0' | 'v1'>[]): [number, number, number, number][] {
  const ops = openings
    .map((o) => ({ u0: Math.max(0, o.u0), u1: Math.min(L, o.u1), v0: Math.max(0, o.v0), v1: Math.min(H, o.v1) }))
    .filter((o) => o.u1 - o.u0 > 0.01 && o.v1 - o.v0 > 0.01)
    .sort((p, q) => p.u0 - q.u0);
  const out: [number, number, number, number][] = [];
  let u = 0;
  for (const o of ops) {
    const start = Math.max(u, o.u0);
    if (start > u + 1e-6) out.push([u, start, 0, H]);
    if (o.v0 > 1e-6) out.push([start, o.u1, 0, o.v0]);
    if (o.v1 < H - 1e-6) out.push([start, o.u1, o.v1, H]);
    u = Math.max(u, o.u1);
  }
  if (u < L - 1e-6) out.push([u, L, 0, H]);
  return out;
}

function edgeOpenings(room: Room, wall: WallIndex, edgeIsPrimary: boolean, length: number, H: number): Opening[] {
  if (!edgeIsPrimary) return [];
  const doors = (room.doorways ?? []).filter((d: Doorway) => d.wall === wall);
  const wins = (room.windows ?? []).filter((w: WindowSpec) => w.wall === wall);
  const out: Opening[] = [];
  for (const d of doors) {
    const c = d.offsetMm * MM, w = d.widthMm * MM;
    out.push({ kind: 'door', id: d.id, u0: c - w / 2, u1: c + w / 2, v0: 0, v1: Math.min(H - 0.05, d.heightMm * MM), toRoomId: d.toRoomId });
  }
  for (const wn of wins) {
    const c = wn.offsetMm * MM, w = wn.widthMm * MM;
    out.push({ kind: 'window', id: wn.id, u0: c - w / 2, u1: c + w / 2, v0: wn.sillMm * MM, v1: Math.min(H - 0.05, (wn.sillMm + wn.heightMm) * MM), toRoomId: null });
  }
  return out.filter((o) => o.u1 > 0 && o.u0 < length);
}

/** Build 3D room data for a floor from the shared plan layout. */
export function buildFloor3D(rooms: Room[]): Room3D[] {
  const pos = layoutRooms(rooms);
  return rooms.map((room) => {
    const o = pos.get(room.id)!;
    const verified = room.dims.confirmed && dimsValid(room.dims);
    const poly = roomPolygon(room.dims).map((p) => ({ x: (p.x + o.x) * MM, y: (p.y + o.y) * MM }));
    const heightM = (verified ? room.dims.heightMm! : DEFAULT_HEIGHT_MM) * MM;
    // For walls made of two edges (L-shape), openings go on the longest edge of that wall.
    const lens = poly.map((p, k) => Math.hypot(poly[(k + 1) % poly.length].x - p.x, poly[(k + 1) % poly.length].y - p.y));
    const primary = new Map<WallIndex, number>();
    lens.forEach((l, k) => {
      const w = edgeWallIndex(poly.length, k);
      if (!primary.has(w) || lens[primary.get(w)!] < l) primary.set(w, k);
    });
    const edges: Edge[] = poly.map((a, k) => {
      const b = poly[(k + 1) % poly.length];
      const length = lens[k];
      const wall = edgeWallIndex(poly.length, k);
      const t = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
      let inward = { x: -t.y, y: t.x };
      const mid = { x: (a.x + b.x) / 2 + inward.x * 0.05, y: (a.y + b.y) / 2 + inward.y * 0.05 };
      if (!pointInPolygon(mid, poly)) inward = { x: -inward.x, y: -inward.y };
      return { a, b, length, wall, inward, openings: edgeOpenings(room, wall, primary.get(wall) === k, length, heightM) };
    });
    return { room, poly, heightM, verified, edges, centre: centroid(poly) };
  });
}

/** Keep a walker inside the room: returns the proposed point if it stays `margin` inside, otherwise null. */
export function insideWithMargin(p: P2, r: Room3D, margin = 0.25): boolean {
  return pointInPolygon(p, r.poly) && distanceToBoundary(p, r.poly) >= margin;
}

/** Doorway the walker is standing in front of (within `reach` m of its centre, inside the room). */
export function nearDoorway(p: P2, r: Room3D, reach = 0.7): { edge: Edge; opening: Opening } | null {
  for (const e of r.edges)
    for (const o of e.openings) {
      if (o.kind !== 'door') continue;
      const u = (o.u0 + o.u1) / 2;
      const c = { x: e.a.x + ((e.b.x - e.a.x) / e.length) * u, y: e.a.y + ((e.b.y - e.a.y) / e.length) * u };
      if (Math.hypot(p.x - c.x, p.y - c.y) < reach) return { edge: e, opening: o };
    }
  return null;
}

/** Where to stand after entering `target` from `fromRoomId`: just inside the matching door, else the centre. */
export function arrivalPoint(target: Room3D, fromRoomId: string): { p: P2; facing: P2 } {
  for (const e of target.edges)
    for (const o of e.openings)
      if (o.kind === 'door' && o.toRoomId === fromRoomId) {
        const u = (o.u0 + o.u1) / 2;
        const c = { x: e.a.x + ((e.b.x - e.a.x) / e.length) * u, y: e.a.y + ((e.b.y - e.a.y) / e.length) * u };
        return { p: { x: c.x + e.inward.x * 0.9, y: c.y + e.inward.y * 0.9 }, facing: e.inward };
      }
  return { p: target.centre, facing: { x: 0, y: 1 } };
}
