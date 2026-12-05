/**
 * One wall model shared by the 2D plan, the 3D floor view and the virtual
 * tour. Built from buildFloor3D (user-confirmed dimensions + saved position)
 * and the room's photo assignments, so every rendered wall is traceable to its
 * geometry and, when present, its source video frame.
 *
 * Wall naming, as seen from inside the room: Wall 1 = front (top of the plan),
 * Wall 2 = right, Wall 3 = back, Wall 4 = left. Along each wall, u runs from
 * its start corner to the viewer's right; v runs up from the floor.
 */
import type { Edge, Room3D } from './geometry3d';
import type { SurfaceAssignment, SurfaceId, WallExtent, WallIndex } from './types';

export const WALL_NAME: Record<WallIndex, string> = { 1: 'Front wall', 2: 'Right wall', 3: 'Back wall', 4: 'Left wall' };
export const WALL_SURFACE: Record<WallIndex, SurfaceId> = { 1: 'wall-1', 2: 'wall-2', 3: 'wall-3', 4: 'wall-4' };
export const FULL_EXTENT: WallExtent = { u0: 0, u1: 1, v0: 0, v1: 1 };

/** photo = a frame is assigned; covered = the user tapped this wall while recording but chose no photo; missing = no evidence. */
export type WallStatus = 'photo' | 'covered' | 'missing';

export interface ImageMeta {
  width: number;
  height: number;
}

export interface WallPlacement {
  /** Along the wall (m from start corner) and height (m from floor). */
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  /** flush = drawn on the wall surface; panel = framed photo slightly in front of it. */
  style: 'flush' | 'panel';
}

export interface WallSurface {
  wallId: string;
  roomId: string;
  wall: WallIndex;
  name: string;
  surface: SurfaceId;
  edge: Edge;
  lengthM: number;
  heightM: number;
  status: WallStatus;
  assignment: SurfaceAssignment | null;
  /** Image actually shown: rectified wall image if there is one, else the original frame. */
  imageId: string | null;
  rectified: boolean;
  placement: WallPlacement | null;
}

export const wallId = (roomId: string, wall: WallIndex) => `${roomId}:wall-${wall}`;

/** Fit aspect `ar` (w/h) inside W×H. */
export function contain(ar: number, W: number, H: number): { w: number; h: number } {
  return W / H > ar ? { w: H * ar, h: H } : { w: W, h: W / ar };
}

export function extentMetres(e: WallExtent | undefined, L: number, H: number) {
  const x = e ?? FULL_EXTENT;
  const c = (v: number) => Math.max(0, Math.min(1, v));
  return { u0: c(x.u0) * L, u1: c(x.u1) * L, v0: c(x.v0) * H, v1: c(x.v1) * H };
}

/**
 * Where an assigned image goes on its wall.
 *  - Rectified image: exactly the marked visible extent (aspect already matches the real wall area).
 *  - Unrectified, mode 'texture': flush, contain-fitted inside the extent (never stretched).
 *  - Unrectified, mode 'panel': a framed photo, contain-fitted into a panel area around eye height.
 */
export function placeImage(a: SurfaceAssignment, img: ImageMeta | undefined, L: number, H: number, rectified: boolean): WallPlacement | null {
  if (!img || !img.width || !img.height) return null;
  const ex = extentMetres(a.extent, L, H);
  if (rectified) return { ...ex, style: 'flush' };
  const ar = img.width / img.height;
  if (a.mode === 'texture') {
    const W = ex.u1 - ex.u0 - 0.04, Hh = ex.v1 - ex.v0 - 0.04;
    const f = contain(ar, Math.max(0.1, W), Math.max(0.1, Hh));
    const uc = (ex.u0 + ex.u1) / 2, vc = (ex.v0 + ex.v1) / 2;
    return { u0: uc - f.w / 2, u1: uc + f.w / 2, v0: vc - f.h / 2, v1: vc + f.h / 2, style: 'flush' };
  }
  const f = contain(ar, Math.min(L * 0.8, 2.4), Math.min(H * 0.55, 1.4));
  const uc = a.extent ? (ex.u0 + ex.u1) / 2 : L / 2;
  const vc = Math.min(1.55, H - f.h / 2 - 0.1);
  return { u0: uc - f.w / 2, u1: uc + f.w / 2, v0: vc - f.h / 2, v1: vc + f.h / 2, style: 'panel' };
}

/**
 * Walls of a room (one per logical wall; L-shapes use the longest edge of
 * walls 1 and 2), with evidence status and image placement.
 */
export function wallSurfaces(r: Room3D, images: Map<string, ImageMeta> = new Map()): WallSurface[] {
  const surfaces = r.room.surfaces ?? {};
  const covered = new Set(r.room.checkpoints.filter((c) => c.kind === 'wall' && c.status === 'captured').map((c) => Number(c.id.split('-')[1])));
  const primary = new Map<WallIndex, Edge>();
  for (const e of r.edges) if (!primary.has(e.wall) || primary.get(e.wall)!.length < e.length) primary.set(e.wall, e);
  return ([1, 2, 3, 4] as WallIndex[])
    .filter((w) => primary.has(w))
    .map((w) => {
      const edge = primary.get(w)!;
      const a = surfaces[WALL_SURFACE[w]] ?? null;
      const rectified = !!a?.rectifiedId && images.has(a.rectifiedId);
      const imageId = a ? (rectified ? a.rectifiedId! : a.frameId) : null;
      return {
        wallId: wallId(r.room.id, w),
        roomId: r.room.id,
        wall: w,
        name: WALL_NAME[w],
        surface: WALL_SURFACE[w],
        edge,
        lengthM: edge.length,
        heightM: r.heightM,
        status: a ? 'photo' : covered.has(w) ? 'covered' : 'missing',
        assignment: a,
        imageId,
        rectified,
        placement: a && imageId ? placeImage(a, images.get(imageId), edge.length, r.heightM, rectified) : null,
      };
    });
}

/** Point on an edge at distance u (m) from its start, pushed `off` m inward. Plan metres. */
export function alongEdge(e: Edge, u: number, off = 0): { x: number; y: number } {
  const tx = (e.b.x - e.a.x) / e.length, ty = (e.b.y - e.a.y) / e.length;
  return { x: e.a.x + tx * u + e.inward.x * off, y: e.a.y + ty * u + e.inward.y * off };
}
