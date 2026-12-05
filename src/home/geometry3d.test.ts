import { describe, expect, it } from 'vitest';
import { defaultCheckpoints, emptyDims, layoutRooms, roomPolygon } from './geometry';
import { arrivalPoint, buildFloor3D, edgeWallIndex, insideWithMargin, nearDoorway, pointInPolygon, wallPieces } from './geometry3d';
import { sampleTimes, signatureDiff, suggestFromCheckpoints, fitSize } from '../tour/frameExtract';
import { containFit } from '../ui/home/VirtualTour';
import type { Room } from './types';

const room = (id: string, l: number, w: number, over: Partial<Room> = {}): Room => ({
  id,
  homeId: 'h',
  floorId: 'f',
  name: id,
  type: 'living',
  dims: { ...emptyDims(), lengthMm: l, widthMm: w, heightMm: 2700, confirmed: true, confirmedAt: 1 },
  positionMm: null,
  checkpoints: defaultCheckpoints(1),
  noDoors: false,
  noWindows: false,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

describe('3D geometry shares the 2D plan source', () => {
  it('3D polygons are the 2D polygons + layout offsets, in metres', () => {
    const rs = [room('a', 5200, 4100), room('b', 3600, 3000, { positionMm: { x: 6000, y: 0 } })];
    const pos = layoutRooms(rs);
    const r3 = buildFloor3D(rs);
    for (const r of r3) {
      const o = pos.get(r.room.id)!;
      const p2 = roomPolygon(r.room.dims);
      r.poly.forEach((p, i) => {
        expect(p.x).toBeCloseTo((p2[i].x + o.x) / 1000, 9);
        expect(p.y).toBeCloseTo((p2[i].y + o.y) / 1000, 9);
      });
      expect(r.heightM).toBeCloseTo(2.7, 9);
    }
    expect(r3[0].edges.map((e) => e.wall)).toEqual([1, 2, 3, 4]);
    expect(r3[0].edges[0].length).toBeCloseTo(5.2, 9);
    // Inward normals point into the room.
    for (const e of r3[0].edges) expect(pointInPolygon({ x: (e.a.x + e.b.x) / 2 + e.inward.x * 0.1, y: (e.a.y + e.b.y) / 2 + e.inward.y * 0.1 }, r3[0].poly)).toBe(true);
  });

  it('a dimension change moves the 3D geometry too', () => {
    const before = buildFloor3D([room('a', 4000, 3000)])[0];
    const after = buildFloor3D([room('a', 4500, 3000)])[0];
    expect(after.edges[0].length - before.edges[0].length).toBeCloseTo(0.5, 9);
  });

  it('L-shape walls map notch edges onto walls 1 and 2', () => {
    expect([0, 1, 2, 3, 4, 5].map((k) => edgeWallIndex(6, k))).toEqual([1, 2, 1, 2, 3, 4]);
  });
});

describe('openings and wall pieces', () => {
  it('splits a wall around a door and a window', () => {
    const pieces = wallPieces(4, 2.7, [
      { u0: 1, u1: 1.8, v0: 0, v1: 2.04 },
      { u0: 2.5, u1: 3.5, v0: 0.9, v1: 2.1 },
    ]);
    const area = pieces.reduce((s, [u0, u1, v0, v1]) => s + (u1 - u0) * (v1 - v0), 0);
    expect(area).toBeCloseTo(4 * 2.7 - 0.8 * 2.04 - 1 * 1.2, 9);
    expect(pieces.every(([u0, u1, v0, v1]) => u1 > u0 && v1 > v0)).toBe(true);
  });

  it('doorway navigation: near door, arrival inside the linked room facing in', () => {
    const a = room('a', 4000, 3000, { positionMm: { x: 0, y: 0 }, doorways: [{ id: 'd1', wall: 2, offsetMm: 1500, widthMm: 900, heightMm: 2040, toRoomId: 'b' }] });
    const b = room('b', 3000, 3000, { positionMm: { x: 5000, y: 0 }, doorways: [{ id: 'd2', wall: 4, offsetMm: 1500, widthMm: 900, heightMm: 2040, toRoomId: 'a' }] });
    const [ra, rb] = buildFloor3D([a, b]);
    const door = ra.edges[1].openings[0];
    expect(door).toMatchObject({ kind: 'door', toRoomId: 'b' });
    expect(nearDoorway({ x: 3.7, y: 1.5 }, ra)?.opening.toRoomId).toBe('b');
    expect(nearDoorway({ x: 1, y: 1 }, ra)).toBeNull();
    const arr = arrivalPoint(rb, 'a');
    expect(insideWithMargin(arr.p, rb)).toBe(true);
    expect(arr.facing.x).toBeGreaterThan(0.9); // wall 4 inward = +x
    expect(insideWithMargin({ x: 4.1, y: 1.5 }, ra)).toBe(false); // walls block
  });
});

describe('frame extraction helpers', () => {
  it('samples every ~1.5 s, skips t=0, caps frame count', () => {
    expect(sampleTimes(6, 1.5, 40)).toEqual([0.5, 2, 3.5, 5]);
    expect(sampleTimes(600, 1.5, 40)).toHaveLength(40);
    expect(sampleTimes(0, 1, 10)).toEqual([]);
  });
  it('duplicate signature and aspect-preserving sizes', () => {
    expect(signatureDiff(new Uint8Array([10, 20]), new Uint8Array([12, 16]))).toBe(3);
    expect(fitSize(1920, 1080, 960)).toEqual({ w: 960, h: 540 });
    expect(fitSize(1080, 1920, 960)).toEqual({ w: 540, h: 960 });
    expect(containFit(16 / 9, 4, 2.7)).toEqual({ w: 4, h: 2.25 });
    const c = containFit(9 / 16, 4, 2.7);
    expect(c.h).toBe(2.7);
    expect(c.w / c.h).toBeCloseTo(9 / 16, 9);
  });
  it('wall suggestions come only from the user’s own checkpoint taps during a recording', () => {
    const frames = [0.5, 2, 3.5, 5].map((t, i) => ({ id: `f${i}`, recordingId: 'r1', timeSec: t }));
    const cps = [
      { id: 'wall-1', kind: 'wall', status: 'captured', recordingId: 'r1', updatedAt: 10_000 + 3600 },
      { id: 'wall-2', kind: 'wall', status: 'captured', recordingId: null, updatedAt: 0 },
      { id: 'wall-3', kind: 'wall', status: 'pending', recordingId: 'r1', updatedAt: 10_000 },
    ];
    const s = suggestFromCheckpoints(frames, cps, [{ id: 'r1', startedAt: 10_000, durationMs: 6000 }]);
    expect(s.get('wall-1')?.frameId).toBe('f2');
    expect(s.has('wall-2')).toBe(false);
    expect(s.has('wall-3')).toBe(false);
  });
});
