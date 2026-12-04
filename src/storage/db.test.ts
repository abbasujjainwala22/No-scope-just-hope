import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { ScanStore } from './db';
import type { ScanSession } from './types';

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
});
