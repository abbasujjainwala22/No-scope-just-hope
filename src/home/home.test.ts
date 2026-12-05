import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { assess, DEFAULT_DEMO_RULESET } from './assessment';
import { defaultCheckpoints, dimsValid, emptyDims, floorCoverage, layoutRooms, roomAreaM2, roomCoverage, roomPolygon, validateDims } from './geometry';
import { HomeStore } from './homeStore';
import type { Floor, Home, Room } from './types';

const room = (id: string, floorId: string, over: Partial<Room> = {}): Room => ({
  id,
  homeId: 'h1',
  floorId,
  name: id,
  type: 'bedroom',
  dims: { ...emptyDims(), lengthMm: 4000, widthMm: 3000, heightMm: 2700, confirmed: true, confirmedAt: 1 },
  positionMm: null,
  checkpoints: defaultCheckpoints(1),
  noDoors: false,
  noWindows: false,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

describe('dimensions and geometry', () => {
  it('validates positive, in-range values', () => {
    expect(validateDims(emptyDims()).length).toBe(3);
    expect(validateDims({ ...emptyDims(), lengthMm: -1, widthMm: 3000, heightMm: 2400 }).join()).toMatch(/positive/);
    expect(dimsValid(room('a', 'f').dims)).toBe(true);
    expect(validateDims({ ...room('a', 'f').dims, shape: 'l-shape', cutLengthMm: 5000, cutWidthMm: 1000 }).join()).toMatch(/smaller/);
  });

  it('areas for rectangle and L-shape', () => {
    expect(roomAreaM2(room('a', 'f'))).toBeCloseTo(12, 9);
    const l = room('l', 'f', { dims: { ...room('a', 'f').dims, shape: 'l-shape', cutLengthMm: 1000, cutWidthMm: 1000 } });
    expect(roomPolygon(l.dims)).toHaveLength(6);
    expect(roomAreaM2(l)).toBeCloseTo(11, 9);
    expect(roomAreaM2(room('u', 'f', { dims: emptyDims() }))).toBeNull();
  });

  it('auto layout does not overlap and respects manual positions', () => {
    const rs = [room('a', 'f'), room('b', 'f'), room('c', 'f', { positionMm: { x: 100, y: 100 } })];
    const L = layoutRooms(rs);
    expect(L.get('c')).toEqual({ x: 100, y: 100 });
    const a = L.get('a')!, b = L.get('b')!;
    expect(b.x >= a.x + 4000 || b.y >= a.y + 3000).toBe(true);
    expect(a.y).toBeGreaterThanOrEqual(3100);
  });
});

describe('coverage', () => {
  it('recording alone never completes a room', () => {
    const r = room('a', 'f');
    r.checkpoints = r.checkpoints.map((c) => ({ ...c, recordingId: 'rec1' }));
    const c = roomCoverage(r);
    expect(c.complete).toBe(false);
    expect(c.byKind.wall.pending).toBe(4);
  });

  it('complete only with confirmed dims, all checkpoints captured and doors/windows resolved', () => {
    const r = room('a', 'f');
    r.checkpoints = r.checkpoints.map((c) => ({ ...c, status: 'captured' }));
    expect(roomCoverage(r).complete).toBe(false);
    r.noDoors = true;
    r.checkpoints.push({ id: 'window-1', kind: 'window', label: 'Window 1', status: 'captured', recordingId: null, updatedAt: 1 });
    expect(roomCoverage(r).complete).toBe(true);
    expect(roomCoverage(r).fraction).toBe(1);
    r.dims.confirmed = false;
    expect(roomCoverage(r).complete).toBe(false);
    const m = room('m', 'f');
    m.checkpoints[0].status = 'missing';
    expect(roomCoverage(m).missingItems.join()).toMatch(/marked missing/);
    expect(floorCoverage([r, m]).total).toBe(2);
  });
});

describe('demo assessment', () => {
  it('reports gaps and demo-threshold findings separately', () => {
    const floors: Floor[] = [
      { id: 'f0', homeId: 'h1', name: 'Ground', level: 0, createdAt: 1 },
      { id: 'f1', homeId: 'h1', name: 'First', level: 1, createdAt: 1 },
    ];
    const low = room('low', 'f0', { dims: { ...room('a', 'f').dims, heightMm: 2200, lengthMm: 2500, widthMm: 2500 } });
    const res = assess(floors, [low], DEFAULT_DEMO_RULESET);
    expect(res.findings.some((f) => f.rule === 'demo.minCeilingHeightMm')).toBe(true);
    expect(res.findings.some((f) => f.rule === 'demo.minBedroomAreaM2')).toBe(true);
    expect(res.findings.some((f) => f.title.includes('First has no rooms'))).toBe(true);
    expect(res.missing.length).toBeGreaterThan(0);
  });
});

describe('home persistence', () => {
  it('keeps rooms under their home and floor across reopen', async () => {
    const name = `h-${Math.random()}`;
    let s = await HomeStore.open(indexedDB, name);
    const h: Home = { id: 'h1', name: 'Test', address: '', createdAt: 1, updatedAt: 1 };
    await s.putHome(h);
    await s.putFloor({ id: 'f0', homeId: 'h1', name: 'Ground', level: 0, createdAt: 1 });
    await s.putFloor({ id: 'f1', homeId: 'h1', name: 'First', level: 1, createdAt: 2 });
    await s.putRoom(room('r0', 'f0'));
    await s.putRoom(room('r1', 'f1'));
    await s.putRecording({ id: 'rec', homeId: 'h1', floorId: 'f0', roomId: 'r0', startedAt: 1, durationMs: 1000, mimeType: 'video/webm', sizeBytes: 3, blob: null, width: 1920, height: 1080 });
    s.close();
    s = await HomeStore.open(indexedDB, name);
    expect((await s.listHomes()).map((x) => x.id)).toEqual(['h1']);
    expect((await s.listFloors('h1')).map((f) => f.name)).toEqual(['Ground', 'First']);
    const rooms = await s.listRooms('h1');
    expect(rooms.find((r) => r.id === 'r1')!.floorId).toBe('f1');
    expect(await s.listRecordings('r0')).toHaveLength(1);
    await s.deleteHome('h1');
    expect(await s.listRooms('h1')).toEqual([]);
    s.close();
  });
});
