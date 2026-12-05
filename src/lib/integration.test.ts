import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { defaultCheckpoints, emptyDims, roomPolygon } from '../home/geometry';
import { buildFloor3D } from '../home/geometry3d';
import type { Room as LRoom } from '../home/types';
import { validateMeasure } from '../pages/capture/MeasureStep';
import { suggestions } from '../pages/RoomPhotos';
import { assess } from './assessment';
import { createDemoHome } from './demo';
import { recordingKey, toGeoRoom, wallLength } from './geometry';
import { convertLegacyHome } from './legacyImport';
import { roomStatus } from './status';
import type { Room } from '../types';

const baseRoom = (over: Partial<Room> = {}): Room => ({
  id: 'r1',
  floorId: 'f1',
  name: 'Living',
  type: 'living',
  capture: null,
  dimensions: null,
  answers: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('app model → shared geometry', () => {
  it('confirmed dimensions (m) become verified geometry (mm); unmeasured rooms use a typical size and stay unverified', () => {
    const m = toGeoRoom('h', baseRoom({ dimensions: { length: 5.2, width: 4.1, height: 2.7, doors: 1, windows: 2 }, position: { x: 1, y: 2 } }));
    expect(m.dims).toMatchObject({ lengthMm: 5200, widthMm: 4100, heightMm: 2700, confirmed: true });
    expect(m.positionMm).toEqual({ x: 1000, y: 2000 });
    const u = toGeoRoom('h', baseRoom());
    expect(u.dims.confirmed).toBe(false);
    expect(u.dims.lengthMm).toBe(5000); // typical living room
    expect(buildFloor3D([u])[0].verified).toBe(false);
  });

  it('L-shape + doorways flow through to the 3D edges', () => {
    const r = baseRoom({
      dimensions: { length: 4, width: 3, height: 2.5, doors: 1, windows: 0 },
      shape: 'l-shape',
      cutout: { length: 1, width: 1 },
      doorways: [{ id: 'd', wall: 3, offsetMm: 2000, widthMm: 900, heightMm: 2040, toRoomId: 'r2' }],
    });
    const g = toGeoRoom('h', r);
    expect(roomPolygon(g.dims)).toHaveLength(6);
    const e = buildFloor3D([g])[0].edges.find((x) => x.openings.length);
    expect(e?.wall).toBe(3);
    expect(wallLength(r, 2)).toBe(3);
  });

  it('wall checkpoints from the walkthrough feed geometry coverage', () => {
    const g = toGeoRoom('h', baseRoom({ capture: { source: 'camera', recordedAt: 'x', durationSec: 10, checkpoints: ['Wall 1', 'Floor', 'Wall 3'], hasVideo: true } }));
    expect(g.checkpoints.map((c) => c.id)).toEqual(['wall-1', 'wall-3']);
  });
});

describe('status and assessment use the user-confirmed size', () => {
  it('a room is not complete until its size is measured', () => {
    const r = baseRoom({ capture: { source: 'camera', recordedAt: 'x', durationSec: 30, checkpoints: ['Wall 1', 'Wall 2', 'Wall 3', 'Wall 4', 'Floor', 'Ceiling'], hasVideo: true } });
    expect(roomStatus(r).gaps.map((g) => g.step)).toContain('measure');
  });

  it('measurement validation', () => {
    const v = (length: number | null, width: number | null, height: number | null) => ({ length, width, height, cutLength: null, cutWidth: null });
    expect(validateMeasure(v(4, 3, 2.5), 'rectangle', 1, 1)).toEqual([]);
    expect(validateMeasure(v(-1, 3, 2.5), 'rectangle', 1, 1).join()).toMatch(/positive/);
    expect(validateMeasure(v(null, 3, 2.5), 'rectangle', 1, 1).join()).toMatch(/required/);
    expect(validateMeasure(v(4, 3, 0.5), 'rectangle', 1, 1).join()).toMatch(/between/);
    expect(validateMeasure({ ...v(4, 3, 2.5), cutLength: 5, cutWidth: 1 }, 'l-shape', 1, 1).join()).toMatch(/smaller/);
    expect(validateMeasure(v(4, 3, 2.5), 'rectangle', 1.5, 1).join()).toMatch(/whole number/);
  });

  it('demo home: measured rooms, linked doorways both ways, rules run on sizes', () => {
    vi.stubGlobal('window', { isSecureContext: true }); // uid() checks for a secure context
    const h = createDemoHome();
    vi.unstubAllGlobals();
    const byName = new Map(h.rooms.map((r) => [r.name, r]));
    const living = byName.get('Living room')!, kitchen = byName.get('Kitchen')!;
    expect(living.doorways!.some((d) => d.toRoomId === kitchen.id)).toBe(true);
    expect(kitchen.doorways!.some((d) => d.toRoomId === living.id)).toBe(true);
    expect(living.dimensionsSource).toBe('demo');
    const a = assess(h);
    expect(a.missing.some((m) => /size not measured/i.test(m.label))).toBe(true); // hallway + bathroom
  });
});

describe('tour photo suggestions', () => {
  it('suggests the frame nearest the moment each checkpoint was tapped, only for the current recording', () => {
    const r = baseRoom({ capture: { source: 'camera', recordedAt: '2026-01-01T10:00:00.000Z', durationSec: 10, checkpoints: ['Wall 1', 'Floor'], hasVideo: true, checkpointTimes: { 'Wall 1': 2.1, Floor: 8 } } });
    const key = recordingKey(r)!;
    const frames = [0.5, 2, 3.5, 5, 6.5, 8].map((t, i) => ({ id: `f${i}`, recordingId: key, timeSec: t }));
    const s = suggestions(r, [...frames, { id: 'old', recordingId: 'other', timeSec: 2.1 }]);
    expect(s.get('wall-1')?.frameId).toBe('f1');
    expect(s.get('floor')?.frameId).toBe('f5');
    expect(s.has('wall-2')).toBe(false);
  });
});

describe('import from the earlier assisted screen', () => {
  it('converts homes, floors, rooms, measurements, layout, photos and recordings', () => {
    const lroom: LRoom = {
      id: 'lr',
      homeId: 'lh',
      floorId: 'lf',
      name: 'Bedroom 1',
      type: 'bedroom',
      dims: { ...emptyDims(), lengthMm: 3400, widthMm: 3100, heightMm: 2500, confirmed: true, confirmedAt: 5 },
      positionMm: { x: 600, y: 0 },
      checkpoints: defaultCheckpoints(1).map((c) => (c.id === 'wall-1' ? { ...c, status: 'captured', recordingId: 'rec', updatedAt: 3000 } : c)),
      noDoors: false,
      noWindows: true,
      doorways: [{ id: 'd', wall: 2, offsetMm: 1000, widthMm: 800, heightMm: 2000, toRoomId: null }],
      surfaces: { 'wall-1': { frameId: 'fr', mode: 'panel', assignedAt: 1, via: 'manual' } },
      createdAt: 1,
      updatedAt: 2,
    };
    const blob = new Blob(['x'], { type: 'video/mp4' });
    const { home, videos, frameKeys } = convertLegacyHome(
      { id: 'lh', name: 'Old', address: '', createdAt: 1, updatedAt: 2 },
      [{ id: 'lf', homeId: 'lh', name: 'Ground floor', level: 0, createdAt: 1 }],
      [lroom],
      [{ id: 'rec', homeId: 'lh', floorId: 'lf', roomId: 'lr', startedAt: 1000, durationMs: 6000, mimeType: 'video/mp4', sizeBytes: 1, blob, width: 0, height: 0 }],
    );
    const r = home.rooms[0];
    expect(r.dimensions).toEqual({ length: 3.4, width: 3.1, height: 2.5, doors: 1, windows: 0 });
    expect(r.dimensionsSource).toBe('user-confirmed');
    expect(r.position).toEqual({ x: 0.6, y: 0 });
    expect(r.capture).toMatchObject({ hasVideo: true, durationSec: 6, checkpoints: ['Wall 1'], checkpointTimes: { 'Wall 1': 2 } });
    expect(r.surfaces?.['wall-1']?.frameId).toBe('fr');
    expect(videos).toHaveLength(1);
    expect(frameKeys.get('rec')).toBe(recordingKey(r));
  });
});
