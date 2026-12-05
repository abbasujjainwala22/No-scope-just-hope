import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { buildCalibration } from '../calibration/quickCalibration';
import { ScanStore } from './db';
import { SETTING_KEYS, type PoseRecord, type ScanSession } from './types';

const session = (id: string): ScanSession => ({
  id,
  schemaVersion: 1,
  startedAt: Date.now(),
  endedAt: null,
  status: 'active',
  userAgent: 'test',
  camera: null,
  sensors: { motion: 'granted', orientation: 'granted' },
  counts: { detectionEvents: 0, tagObservations: 0, motionSamples: 0 },
  calibrationId: null,
  geometry: null,
});

describe('ScanStore', () => {
  it('stores sessions, detection events and motion samples per session', async () => {
    const store = await ScanStore.open(indexedDB, `t-${Math.random()}`);
    await store.putSession(session('a'));
    await store.putSession(session('b'));
    await store.addDetectionEvent({
      sessionId: 'a',
      capturedAt: 1,
      source: 'camera',
      frameWidth: 10,
      frameHeight: 10,
      processingTimeMs: 3,
      detections: [],
    });
    await store.addMotionSamples([
      { kind: 'motion', sessionId: 'a', t: 1, monoT: 1, acceleration: { x: 0, y: 0, z: 0 }, accelerationIncludingGravity: null, rotationRate: null, intervalMs: 16 },
      { kind: 'orientation', sessionId: 'a', t: 2, monoT: 2, alpha: 1, beta: 2, gamma: 3, absolute: false },
      { kind: 'orientation', sessionId: 'b', t: 3, monoT: 3, alpha: 1, beta: 2, gamma: 3, absolute: false },
    ]);
    expect(await store.countForSession('a')).toEqual({ detectionEvents: 1, motionSamples: 2 });
    expect((await store.getMotionSamples('b'))[0].kind).toBe('orientation');
    expect((await store.listSessions()).map((s) => s.id).sort()).toEqual(['a', 'b']);
    await store.clearAll();
    expect(await store.listSessions()).toEqual([]);
    store.close();
  });

  it('persists calibrations, poses and settings (v2)', async () => {
    const store = await ScanStore.open(indexedDB, `t-${Math.random()}`);
    const s = { capturedAt: 1, tagId: 0, distanceMm: 500, tagSizeMm: 100, frameWidth: 1280, frameHeight: 720, corners: [] as never, horizontalEdgePx: 190, verticalEdgePx: 190, fx: 950, fy: 950, metrics: {} as never };
    const cal = buildCalibration('cal-1', [s], { deviceId: 'd', label: 'Back Camera', facingMode: 'environment', trackWidth: 1280, trackHeight: 720 }, 10);
    await store.putCalibration(cal);
    await store.putSetting(SETTING_KEYS.activeCalibrationId, 'cal-1');
    expect(await store.getSetting<string>(SETTING_KEYS.activeCalibrationId)).toBe('cal-1');
    const got = await store.getCalibration('cal-1');
    expect(got?.cameraMatrix).toEqual([950, 0, 640, 0, 950, 360, 0, 0, 1]);
    expect(got?.source === 'quick-approximate' && got.samples[0].distanceMm).toBe(500);
    expect(got?.distortion).toEqual([0, 0, 0, 0, 0]);
    await store.addPoses([{ sessionId: 'a', source: 'camera', tagId: 4, translationMm: [1, 2, 3], reprojection: { rmsPx: 0.4 } } as unknown as PoseRecord]);
    const poses = await store.getPoses('a');
    expect(poses[0].translationMm).toEqual([1, 2, 3]);
    expect(poses[0].reprojection.rmsPx).toBe(0.4);
    await store.clearAll();
    expect(await store.listCalibrations()).toEqual([]);
    store.close();
  });

  it('persists measurement records (v3)', async () => {
    const store = await ScanStore.open(indexedDB, `t-${Math.random()}`);
    await store.putMeasurement({ id: 'm1', createdAt: 2, label: 'a', samples: [], stats: { n: 0 } } as never);
    await store.putMeasurement({ id: 'm0', createdAt: 1, label: 'b', samples: [], stats: { n: 0 } } as never);
    expect((await store.listMeasurements()).map((m) => m.id)).toEqual(['m0', 'm1']);
    await store.clearMeasurements();
    expect(await store.listMeasurements()).toEqual([]);
    store.close();
  });

  it('upgrades a Sprint 1 (v1) database without losing data', async () => {
    const name = `t-${Math.random()}`;
    await new Promise<void>((resolve, reject) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        db.createObjectStore('sessions', { keyPath: 'id' }).createIndex('startedAt', 'startedAt');
        db.createObjectStore('detectionEvents', { keyPath: 'id', autoIncrement: true }).createIndex('sessionId', 'sessionId');
        db.createObjectStore('motionSamples', { keyPath: 'id', autoIncrement: true }).createIndex('sessionId', 'sessionId');
        db.createObjectStore('cameraCalibrations', { keyPath: 'id' });
        r.transaction!.objectStore('sessions').put(session('old'));
      };
      r.onsuccess = () => (r.result.close(), resolve());
      r.onerror = () => reject(r.error);
    });
    const store = await ScanStore.open(indexedDB, name);
    expect((await store.getSession('old'))?.id).toBe('old');
    await store.addPoses([{ sessionId: 'old', tagId: 1 } as unknown as PoseRecord]);
    expect(await store.getPoses('old')).toHaveLength(1);
    await store.putMeasurement({ id: 'm', createdAt: 1 } as never);
    expect(await store.listMeasurements()).toHaveLength(1);
    store.close();
  });
});
