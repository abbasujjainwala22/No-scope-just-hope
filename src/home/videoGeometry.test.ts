/**
 * Video → geometry: recordings belong to a home/floor/room/session, frames
 * belong to a recording, frames are assigned to walls, and the shared wall
 * model (used by 2D, 3D and the tour) places them without stretching.
 */
import 'fake-indexeddb/auto';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { buildFloor3D } from './geometry3d';
import { apply, frameToWall, homography, invert, isConvexQuad, rectToWallOpening } from '../tour/homography';
import { rectifiedSize, warpQuad } from '../tour/rectify';
import { FULL_EXTENT, placeImage, wallSurfaces, WALL_NAME } from './walls';
import type { ExtractedFrame, RecordingRef, SurfaceAssignment } from './types';
import { toGeoRoom } from '../lib/geometry';
import { getFrames, putFrames, referencedImageIds } from '../lib/storage/frames';
import { currentRecordingId, deleteRoomRecordings, ensureRecording, getRecording, legacyRecordingId, listRoomRecordings, saveRecording } from '../lib/storage/recordings';
import { getVideo, putVideo } from '../lib/storage/videos';
import { resolveCv, type CvModule } from '../pose/opencv';
import type { Room } from '../types';

vi.stubGlobal('window', { isSecureContext: true });

const appRoom = (over: Partial<Room> = {}): Room => ({
  id: 'living',
  floorId: 'f1',
  name: 'Living room',
  type: 'living',
  capture: null,
  dimensions: { length: 5, width: 4, height: 2.5, doors: 1, windows: 1 },
  answers: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const frame = (id: string, over: Partial<ExtractedFrame> = {}): ExtractedFrame => ({
  id,
  homeId: 'h1',
  floorId: 'f1',
  roomId: 'living',
  recordingId: 'rec-1',
  timeSec: 2,
  width: 960,
  height: 540,
  blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
  sizeBytes: 3,
  sharpness: 10,
  selected: true,
  createdAt: 1,
  ...over,
});

const recording = (over: Partial<RecordingRef> = {}): RecordingRef => ({
  id: 'rec-1',
  homeId: 'h1',
  floorId: 'f1',
  roomId: 'living',
  sessionId: 'sess-1',
  source: 'camera',
  checkpointTimes: { 'Wall 1': 2.1 },
  startedAt: Date.parse('2026-01-02T10:00:00Z'),
  durationMs: 12000,
  mimeType: 'video/webm',
  sizeBytes: 4,
  blob: new Blob([new Uint8Array([9, 9, 9, 9])], { type: 'video/webm' }),
  width: 1280,
  height: 720,
  ...over,
});

describe('recordings belong to a home, floor, room and session', () => {
  it('saves and reads back a recording with all its IDs; lists strip the blob', async () => {
    await saveRecording(recording());
    await saveRecording(recording({ id: 'rec-other', roomId: 'kitchen', sessionId: 'sess-2' }));
    const r = await getRecording('rec-1');
    expect(r).toMatchObject({ homeId: 'h1', floorId: 'f1', roomId: 'living', sessionId: 'sess-1', checkpointTimes: { 'Wall 1': 2.1 } });
    expect(r?.blob?.size).toBe(4);
    const list = await listRoomRecordings('living');
    expect(list.map((x) => x.id)).toEqual(['rec-1']);
    expect('blob' in list[0]).toBe(false);
  });

  it("a room's capture points at its own recording ID; legacy captures use the old key", () => {
    const cap = { source: 'camera' as const, recordedAt: '2026-01-02T10:00:00.000Z', durationSec: 12, checkpoints: ['Wall 1'], hasVideo: true };
    expect(currentRecordingId(appRoom({ capture: { ...cap, recordingId: 'rec-1', sessionId: 'sess-1' } }))).toBe('rec-1');
    expect(currentRecordingId(appRoom({ capture: cap }))).toBe(legacyRecordingId(appRoom({ capture: cap })));
    expect(currentRecordingId(appRoom({ capture: { ...cap, hasVideo: false } }))).toBeNull();
  });

  it('migrates a legacy per-room video into the recordings store, keeping the legacy key', async () => {
    const room = appRoom({ id: 'old', capture: { source: 'camera', recordedAt: '2026-01-03T09:00:00.000Z', durationSec: 5, checkpoints: [], hasVideo: true } });
    await putVideo('old', new Blob([new Uint8Array([7, 7])], { type: 'video/webm' }));
    const rec = await ensureRecording('h1', room);
    expect(rec).toMatchObject({ id: 'old@2026-01-03T09:00:00.000Z', homeId: 'h1', floorId: 'f1', roomId: 'old', durationMs: 5000 });
    expect(await getVideo('old')).toBeUndefined();
    expect((await getRecording(rec!.id))?.blob?.size).toBe(2);
    // Second call reads the migrated record.
    expect((await ensureRecording('h1', room))?.id).toBe(rec!.id);
  });

  it('deleting a room deletes only its recordings', async () => {
    await deleteRoomRecordings('living');
    expect(await getRecording('rec-1')).toBeUndefined();
    expect(await getRecording('rec-other')).toBeDefined();
  });
});

describe('frame-to-wall assignments', () => {
  const corners: SurfaceAssignment['corners'] = [
    { x: 0.1, y: 0.9 },
    { x: 0.9, y: 0.85 },
    { x: 0.85, y: 0.15 },
    { x: 0.15, y: 0.1 },
  ];
  const assigned: SurfaceAssignment = { frameId: 'fr-1', mode: 'texture', assignedAt: 1, via: 'manual', corners, extent: FULL_EXTENT, rectifiedId: 'fr-1-rect' };

  it('persist with frames that link back to the room recording, and only referenced images are loaded', async () => {
    await putFrames([frame('fr-1'), frame('fr-2', { timeSec: 4 }), frame('fr-1-rect', { kind: 'rectified', sourceFrameId: 'fr-1', width: 1024, height: 512 })]);
    const room = appRoom({ surfaces: { 'wall-1': assigned } });
    const ids = referencedImageIds([room]);
    expect(ids.sort()).toEqual(['fr-1', 'fr-1-rect']);
    const got = await getFrames(ids);
    expect(got.map((f) => f.id).sort()).toEqual(['fr-1', 'fr-1-rect']);
    expect(got.every((f) => f.recordingId === 'rec-1' && f.roomId === 'living')).toBe(true);
    expect(got.find((f) => f.id === 'fr-1-rect')).toMatchObject({ kind: 'rectified', sourceFrameId: 'fr-1' });
  });

  it('the shared wall model reports per-wall status and puts the rectified image on the marked extent', () => {
    const room = appRoom({
      surfaces: { 'wall-1': assigned, 'wall-2': { frameId: 'fr-2', mode: 'texture', assignedAt: 1, via: 'manual' } },
      capture: { source: 'camera', recordedAt: 'x', durationSec: 10, checkpoints: ['Wall 3'], hasVideo: true },
    });
    const [r3] = buildFloor3D([toGeoRoom('h1', room)]);
    const imgs = new Map([
      ['fr-1', { width: 960, height: 540 }],
      ['fr-1-rect', { width: 1024, height: 512 }],
      ['fr-2', { width: 960, height: 540 }],
    ]);
    const ws = wallSurfaces(r3, imgs);
    expect(ws.map((w) => [w.name, w.status])).toEqual([
      [WALL_NAME[1], 'photo'],
      [WALL_NAME[2], 'photo'],
      [WALL_NAME[3], 'covered'],
      [WALL_NAME[4], 'missing'],
    ]);
    const front = ws[0];
    expect(front.lengthM).toBeCloseTo(5, 9);
    expect(front.rectified).toBe(true);
    expect(front.imageId).toBe('fr-1-rect');
    expect(front.placement).toEqual({ u0: 0, u1: 5, v0: 0, v1: 2.5, style: 'flush' });
    // Unrectified frame on the 4 m right wall: aspect preserved, inside the wall.
    const p = ws[1].placement!;
    expect((p.u1 - p.u0) / (p.v1 - p.v0)).toBeCloseTo(960 / 540, 6);
    expect(p.u0).toBeGreaterThanOrEqual(0);
    expect(p.u1).toBeLessThanOrEqual(4);
    expect(p.v1).toBeLessThanOrEqual(2.5);
  });

  it('a partial view is placed on its part of the wall only (not stretched to the whole wall)', () => {
    const a: SurfaceAssignment = { frameId: 'x', mode: 'texture', assignedAt: 1, via: 'manual', extent: { u0: 0.5, u1: 1, v0: 0, v1: 0.6 } };
    expect(placeImage(a, { width: 100, height: 100 }, 4, 2.5, true)).toEqual({ u0: 2, u1: 4, v0: 0, v1: 1.5, style: 'flush' });
    const un = placeImage(a, { width: 100, height: 100 }, 4, 2.5, false)!;
    expect(un.u1 - un.u0).toBeCloseTo(un.v1 - un.v0, 9);
    expect(un.u0).toBeGreaterThanOrEqual(2);
    expect(un.v1).toBeLessThanOrEqual(1.5);
    const panel = placeImage({ ...a, mode: 'panel', extent: undefined }, { width: 1600, height: 900 }, 4, 2.5, false)!;
    expect(panel.style).toBe('panel');
    expect((panel.u1 - panel.u0) / (panel.v1 - panel.v0)).toBeCloseTo(16 / 9, 6);
    expect(placeImage(a, undefined, 4, 2.5, false)).toBeNull();
  });
});

describe('homography from the user-marked corners', () => {
  const quad = [
    { x: 100, y: 900 },
    { x: 1700, y: 1000 },
    { x: 1650, y: 80 },
    { x: 160, y: 200 },
  ];
  it('maps the marked corners to the wall extent and back', () => {
    expect(isConvexQuad(quad)).toBe(true);
    expect(isConvexQuad([quad[0], quad[2], quad[1], quad[3]])).toBe(false);
    const H = frameToWall(quad, { u0: 0, u1: 5, v0: 0, v1: 2.5 });
    const want = [
      [0, 0],
      [5, 0],
      [5, 2.5],
      [0, 2.5],
    ];
    quad.forEach((p, i) => {
      const w = apply(H, p);
      expect(w.x).toBeCloseTo(want[i][0], 6);
      expect(w.y).toBeCloseTo(want[i][1], 6);
    });
    const back = apply(invert(H), { x: 2.5, y: 1 });
    const again = apply(H, back);
    expect(again.x).toBeCloseTo(2.5, 6);
    expect(again.y).toBeCloseTo(1, 6);
  });
  it('a door box drawn on a frontal frame becomes the right wall opening', () => {
    // Frontal frame 1000×500 px showing the whole 5 × 2.5 m wall (y down).
    const H = frameToWall(
      [
        { x: 0, y: 500 },
        { x: 1000, y: 500 },
        { x: 1000, y: 0 },
        { x: 0, y: 0 },
      ],
      { u0: 0, u1: 5, v0: 0, v1: 2.5 },
    );
    const o = rectToWallOpening(H, { x0: 200, y0: 92, x1: 380, y1: 500 });
    expect(o.u0).toBeCloseTo(1, 6);
    expect(o.u1).toBeCloseTo(1.9, 6);
    expect(o.v0).toBeCloseTo(0, 6);
    expect(o.v1).toBeCloseTo(2.04, 6);
  });
  it('rejects degenerate corners', () => {
    const p = { x: 1, y: 1 };
    expect(() => homography([p, p, p, p], [p, { x: 2, y: 2 }, { x: 3, y: 1 }, { x: 0, y: 4 }])).toThrow();
  });
});

describe('OpenCV rectification of a marked wall', () => {
  let cv: CvModule;
  beforeAll(async () => {
    cv = await resolveCv(createRequire(import.meta.url)('@techstark/opencv-js'));
  }, 60000);

  it('output size follows the real wall aspect', () => {
    expect(rectifiedSize(2)).toEqual({ w: 1024, h: 512 });
    expect(rectifiedSize(0.5, 800)).toEqual({ w: 400, h: 800 });
  });

  it('getPerspectiveTransform + warpPerspective turn a perspective wall into a frontal one', () => {
    expect(typeof (cv as unknown as Record<string, unknown>).getPerspectiveTransform).toBe('function');
    expect(typeof (cv as unknown as Record<string, unknown>).warpPerspective).toBe('function');
    // Synthetic 320×200 frame: the wall is a perspective quad, left half red, right half blue; background grey.
    const W = 320, Hh = 200;
    const cornersN = [
      { x: 0.1, y: 0.92 },
      { x: 0.92, y: 0.8 },
      { x: 0.88, y: 0.2 },
      { x: 0.14, y: 0.06 },
    ];
    const toWall = homography(
      cornersN.map((p) => ({ x: p.x * W, y: p.y * Hh })),
      [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
    );
    const data = new Uint8ClampedArray(W * Hh * 4);
    for (let y = 0; y < Hh; y++)
      for (let x = 0; x < W; x++) {
        const u = apply(toWall, { x: x + 0.5, y: y + 0.5 });
        const inside = u.x >= 0 && u.x <= 1 && u.y >= 0 && u.y <= 1;
        const c = !inside ? [128, 128, 128] : u.x < 0.5 ? [255, 0, 0] : [0, 0, 255];
        data.set([...c, 255], (y * W + x) * 4);
      }
    const ow = 200, oh = 100;
    const out = warpQuad(cv as unknown as Record<string, unknown>, { data, width: W, height: Hh }, cornersN, ow, oh);
    expect(out.length).toBe(ow * oh * 4);
    const px = (x: number, y: number) => Array.from(out.slice((y * ow + x) * 4, (y * ow + x) * 4 + 3));
    const isRed = (p: number[]) => p[0] > 200 && p[2] < 60;
    const isBlue = (p: number[]) => p[2] > 200 && p[0] < 60;
    // Left half red, right half blue, all the way to the edges (no grey background left in).
    for (const y of [4, 50, 95]) {
      expect(isRed(px(4, y))).toBe(true);
      expect(isRed(px(90, y))).toBe(true);
      expect(isBlue(px(110, y))).toBe(true);
      expect(isBlue(px(195, y))).toBe(true);
    }
    // The red/blue boundary is a vertical line at the centre.
    for (const y of [10, 50, 90]) {
      let edge = 0;
      for (let x = 0; x < ow; x++) if (isBlue(px(x, y))) {
        edge = x;
        break;
      }
      expect(Math.abs(edge - ow / 2)).toBeLessThanOrEqual(2);
    }
  });
});
