/** Floor-plan geometry and coverage from USER-CONFIRMED dimensions. */
import type { Checkpoint, CheckpointKind, Room, RoomDimensions } from './types';

export const DIM_LIMITS = { minMm: 300, maxMm: 50000, minHeightMm: 1500, maxHeightMm: 10000 } as const;

export function validateDims(d: RoomDimensions): string[] {
  const e: string[] = [];
  const check = (v: number | null, name: string, min: number = DIM_LIMITS.minMm, max: number = DIM_LIMITS.maxMm) => {
    if (v === null || !Number.isFinite(v)) e.push(`${name} is required.`);
    else if (v <= 0) e.push(`${name} must be a positive number.`);
    else if (v < min || v > max) e.push(`${name} must be between ${min} and ${max} mm.`);
  };
  check(d.lengthMm, 'Length');
  check(d.widthMm, 'Width');
  check(d.heightMm, 'Height', DIM_LIMITS.minHeightMm, DIM_LIMITS.maxHeightMm);
  if (d.shape === 'l-shape') {
    check(d.cutLengthMm, 'Cut-out length');
    check(d.cutWidthMm, 'Cut-out width');
    if (d.cutLengthMm && d.lengthMm && d.cutLengthMm >= d.lengthMm) e.push('Cut-out length must be smaller than the room length.');
    if (d.cutWidthMm && d.widthMm && d.cutWidthMm >= d.widthMm) e.push('Cut-out width must be smaller than the room width.');
  }
  return e;
}

export const dimsValid = (d: RoomDimensions) => validateDims(d).length === 0;

/** Placeholder footprint for rooms without valid dimensions (drawn as UNVERIFIED). */
export const PLACEHOLDER_MM = 3000;

/** Room outline in local mm coordinates (x right = length, y down = width), clockwise. */
export function roomPolygon(d: RoomDimensions): { x: number; y: number }[] {
  const ok = dimsValid(d);
  const L = ok ? d.lengthMm! : PLACEHOLDER_MM;
  const W = ok ? d.widthMm! : PLACEHOLDER_MM;
  if (ok && d.shape === 'l-shape') {
    const cl = d.cutLengthMm!, cw = d.cutWidthMm!;
    return [
      { x: 0, y: 0 },
      { x: L - cl, y: 0 },
      { x: L - cl, y: cw },
      { x: L, y: cw },
      { x: L, y: W },
      { x: 0, y: W },
    ];
  }
  return [
    { x: 0, y: 0 },
    { x: L, y: 0 },
    { x: L, y: W },
    { x: 0, y: W },
  ];
}

export function polygonAreaM2(p: { x: number; y: number }[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    a += p[i].x * q.y - q.x * p[i].y;
  }
  return Math.abs(a) / 2 / 1e6;
}

export function roomAreaM2(r: Room): number | null {
  return dimsValid(r.dims) ? polygonAreaM2(roomPolygon(r.dims)) : null;
}

export function bounds(d: RoomDimensions): { w: number; h: number } {
  const p = roomPolygon(d);
  return { w: Math.max(...p.map((v) => v.x)), h: Math.max(...p.map((v) => v.y)) };
}

export const LAYOUT_GAP_MM = 600;

/** Rooms with a manual position keep it; others are shelf-packed in rows below them. */
export function layoutRooms(rooms: Room[], rowWidthMm = 12000): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  let maxY = 0;
  for (const r of rooms)
    if (r.positionMm) {
      out.set(r.id, r.positionMm);
      maxY = Math.max(maxY, r.positionMm.y + bounds(r.dims).h + LAYOUT_GAP_MM);
    }
  let x = 0, y = maxY, rowH = 0;
  for (const r of rooms) {
    if (r.positionMm) continue;
    const b = bounds(r.dims);
    if (x > 0 && x + b.w > rowWidthMm) {
      x = 0;
      y += rowH + LAYOUT_GAP_MM;
      rowH = 0;
    }
    out.set(r.id, { x, y });
    x += b.w + LAYOUT_GAP_MM;
    rowH = Math.max(rowH, b.h);
  }
  return out;
}

export function defaultCheckpoints(now: number): Checkpoint[] {
  const mk = (kind: CheckpointKind, i: number, label: string): Checkpoint => ({ id: `${kind}-${i}`, kind, label, status: 'pending', recordingId: null, updatedAt: now });
  return [
    mk('wall', 1, 'Wall 1 (top / north)'),
    mk('wall', 2, 'Wall 2 (right / east)'),
    mk('wall', 3, 'Wall 3 (bottom / south)'),
    mk('wall', 4, 'Wall 4 (left / west)'),
    mk('corner', 1, 'Corner 1 (top-left)'),
    mk('corner', 2, 'Corner 2 (top-right)'),
    mk('corner', 3, 'Corner 3 (bottom-right)'),
    mk('corner', 4, 'Corner 4 (bottom-left)'),
  ];
}

export interface KindCoverage {
  total: number;
  captured: number;
  missing: number;
  pending: number;
}

export interface RoomCoverage {
  byKind: Record<CheckpointKind, KindCoverage>;
  /** captured / expected checkpoints (doors/windows count as covered when the user confirmed none). */
  fraction: number;
  dimensionsConfirmed: boolean;
  /** Dimensions confirmed AND every expected checkpoint captured. Recording alone never completes a room. */
  complete: boolean;
  missingItems: string[];
}

export function roomCoverage(r: Room): RoomCoverage {
  const kinds: CheckpointKind[] = ['wall', 'corner', 'door', 'window'];
  const byKind = Object.fromEntries(kinds.map((k) => [k, { total: 0, captured: 0, missing: 0, pending: 0 }])) as Record<CheckpointKind, KindCoverage>;
  for (const c of r.checkpoints) {
    const k = byKind[c.kind];
    k.total++;
    k[c.status === 'captured' ? 'captured' : c.status === 'missing' ? 'missing' : 'pending']++;
  }
  const missingItems: string[] = [];
  const dimsOk = r.dims.confirmed && dimsValid(r.dims);
  if (!dimsOk) missingItems.push(r.dims.confirmed ? 'Dimensions invalid' : 'Dimensions not confirmed');
  for (const c of r.checkpoints) if (c.status !== 'captured') missingItems.push(`${c.label}: ${c.status === 'missing' ? 'marked missing' : 'not captured'}`);
  if (byKind.door.total === 0 && !r.noDoors) missingItems.push('Doors: none recorded (add doors or confirm the room has none)');
  if (byKind.window.total === 0 && !r.noWindows) missingItems.push('Windows: none recorded (add windows or confirm the room has none)');
  // Expected units: every checkpoint + one unit each for "door/window presence" when none are listed.
  const doorUnit = byKind.door.total === 0 ? 1 : 0;
  const winUnit = byKind.window.total === 0 ? 1 : 0;
  const expected = r.checkpoints.length + doorUnit + winUnit + 1; // +1 = dimensions
  const done =
    byKind.wall.captured + byKind.corner.captured + byKind.door.captured + byKind.window.captured + (doorUnit && r.noDoors ? 1 : 0) + (winUnit && r.noWindows ? 1 : 0) + (dimsOk ? 1 : 0);
  return { byKind, fraction: expected ? done / expected : 0, dimensionsConfirmed: dimsOk, complete: missingItems.length === 0, missingItems };
}

export function floorCoverage(rooms: Room[]): { fraction: number; complete: number; total: number; areaConfirmedM2: number } {
  if (!rooms.length) return { fraction: 0, complete: 0, total: 0, areaConfirmedM2: 0 };
  const cov = rooms.map(roomCoverage);
  return {
    fraction: cov.reduce((s, c) => s + c.fraction, 0) / rooms.length,
    complete: cov.filter((c) => c.complete).length,
    total: rooms.length,
    areaConfirmedM2: rooms.reduce((s, r) => s + (r.dims.confirmed ? (roomAreaM2(r) ?? 0) : 0), 0),
  };
}

export function emptyDims(): RoomDimensions {
  return { shape: 'rectangle', lengthMm: null, widthMm: null, heightMm: null, cutLengthMm: null, cutWidthMm: null, confirmed: false, confirmedAt: null, source: 'user-confirmed' };
}
