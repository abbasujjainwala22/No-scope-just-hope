/**
 * On-device persistence (IndexedDB only; nothing is uploaded).
 *
 * Schema upgrades are incremental by `oldVersion`, so future stores
 * (e.g. room geometry, keyframes) can be added in a new `case` without
 * touching existing data.
 */
import type { MeasurementRecord } from '../measurement/measurementLog';
import type { CalibrationRecord, DetectionEventRecord, MotionSampleRecord, PoseRecord, ScanSession, SettingRecord } from './types';

export const DB_NAME = 'homescore';
export const DB_VERSION = 5;

export const STORES = {
  sessions: 'sessions',
  detections: 'detectionEvents',
  motion: 'motionSamples',
  calibrations: 'cameraCalibrations',
  poses: 'poseEstimates',
  settings: 'settings',
  measurements: 'measurements',
  homes: 'homes',
  floors: 'floors',
  rooms: 'rooms',
  recordings: 'recordings',
  frames: 'frames',
} as const;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
  });
}

export function openDb(factory: IDBFactory = indexedDB, name = DB_NAME): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = factory.open(name, DB_VERSION);
    open.onupgradeneeded = (ev) => {
      const db = open.result;
      const old = ev.oldVersion;
      if (old < 1) {
        const s = db.createObjectStore(STORES.sessions, { keyPath: 'id' });
        s.createIndex('startedAt', 'startedAt');
        const d = db.createObjectStore(STORES.detections, { keyPath: 'id', autoIncrement: true });
        d.createIndex('sessionId', 'sessionId');
        const m = db.createObjectStore(STORES.motion, { keyPath: 'id', autoIncrement: true });
        m.createIndex('sessionId', 'sessionId');
        db.createObjectStore(STORES.calibrations, { keyPath: 'id' });
      }
      if (old < 2) {
        // Sprint 2: metric tag poses + small key/value settings.
        const p = db.createObjectStore(STORES.poses, { keyPath: 'id', autoIncrement: true });
        p.createIndex('sessionId', 'sessionId');
        p.createIndex('tagId', 'tagId');
        p.createIndex('calibrationId', 'calibrationId');
        db.createObjectStore(STORES.settings, { keyPath: 'key' });
        const cal = open.transaction!.objectStore(STORES.calibrations);
        if (!cal.indexNames.contains('createdAt')) cal.createIndex('createdAt', 'createdAt');
      }
      if (old < 3) {
        // Scanner quality sprint: repeated physical measurement log.
        db.createObjectStore(STORES.measurements, { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
      }
      if (old < 4) {
        // Assisted floor-plan workflow: homes → floors → rooms (+ local recordings).
        db.createObjectStore(STORES.homes, { keyPath: 'id' });
        db.createObjectStore(STORES.floors, { keyPath: 'id' }).createIndex('homeId', 'homeId');
        const r = db.createObjectStore(STORES.rooms, { keyPath: 'id' });
        r.createIndex('homeId', 'homeId');
        r.createIndex('floorId', 'floorId');
        const rec = db.createObjectStore(STORES.recordings, { keyPath: 'id' });
        rec.createIndex('roomId', 'roomId');
        rec.createIndex('homeId', 'homeId');
      }
      if (old < 5) {
        // Virtual tour: JPEG stills extracted locally from room recordings.
        const f = db.createObjectStore(STORES.frames, { keyPath: 'id' });
        f.createIndex('roomId', 'roomId');
        f.createIndex('homeId', 'homeId');
        f.createIndex('recordingId', 'recordingId');
      }
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('IndexedDB open blocked by another tab'));
  });
}

export class ScanStore {
  private constructor(private readonly db: IDBDatabase) {}

  static async open(factory?: IDBFactory, name?: string): Promise<ScanStore> {
    return new ScanStore(await openDb(factory, name));
  }

  close(): void {
    this.db.close();
  }

  async putSession(s: ScanSession): Promise<void> {
    const tx = this.db.transaction(STORES.sessions, 'readwrite');
    tx.objectStore(STORES.sessions).put(s);
    await done(tx);
  }

  async getSession(id: string): Promise<ScanSession | undefined> {
    return req(this.db.transaction(STORES.sessions).objectStore(STORES.sessions).get(id));
  }

  async listSessions(): Promise<ScanSession[]> {
    const all = await req<ScanSession[]>(this.db.transaction(STORES.sessions).objectStore(STORES.sessions).getAll());
    return all.sort((a, b) => b.startedAt - a.startedAt);
  }

  async addDetectionEvent(e: DetectionEventRecord): Promise<number> {
    const tx = this.db.transaction(STORES.detections, 'readwrite');
    const key = tx.objectStore(STORES.detections).add(e);
    await done(tx);
    return key.result as number;
  }

  /** Writes a batch of samples in one transaction. */
  async addMotionSamples(samples: MotionSampleRecord[]): Promise<void> {
    if (!samples.length) return;
    const tx = this.db.transaction(STORES.motion, 'readwrite');
    const store = tx.objectStore(STORES.motion);
    for (const s of samples) store.add(s);
    await done(tx);
  }

  async getDetectionEvents(sessionId: string): Promise<DetectionEventRecord[]> {
    const idx = this.db.transaction(STORES.detections).objectStore(STORES.detections).index('sessionId');
    return req<DetectionEventRecord[]>(idx.getAll(sessionId));
  }

  async getMotionSamples(sessionId: string): Promise<MotionSampleRecord[]> {
    const idx = this.db.transaction(STORES.motion).objectStore(STORES.motion).index('sessionId');
    return req<MotionSampleRecord[]>(idx.getAll(sessionId));
  }

  async countForSession(sessionId: string): Promise<{ detectionEvents: number; motionSamples: number }> {
    const tx = this.db.transaction([STORES.detections, STORES.motion]);
    const [detectionEvents, motionSamples] = await Promise.all([
      req(tx.objectStore(STORES.detections).index('sessionId').count(sessionId)),
      req(tx.objectStore(STORES.motion).index('sessionId').count(sessionId)),
    ]);
    return { detectionEvents, motionSamples };
  }

  async putCalibration(c: CalibrationRecord): Promise<void> {
    const tx = this.db.transaction(STORES.calibrations, 'readwrite');
    tx.objectStore(STORES.calibrations).put(c);
    await done(tx);
  }

  async getCalibration(id: string): Promise<CalibrationRecord | undefined> {
    return req(this.db.transaction(STORES.calibrations).objectStore(STORES.calibrations).get(id));
  }

  async listCalibrations(): Promise<CalibrationRecord[]> {
    const all = await req<CalibrationRecord[]>(this.db.transaction(STORES.calibrations).objectStore(STORES.calibrations).getAll());
    return all.sort((a, b) => b.createdAt - a.createdAt);
  }

  async deleteCalibration(id: string): Promise<void> {
    const tx = this.db.transaction(STORES.calibrations, 'readwrite');
    tx.objectStore(STORES.calibrations).delete(id);
    await done(tx);
  }

  async addPoses(poses: PoseRecord[]): Promise<void> {
    if (!poses.length) return;
    const tx = this.db.transaction(STORES.poses, 'readwrite');
    const store = tx.objectStore(STORES.poses);
    for (const p of poses) store.add(p);
    await done(tx);
  }

  async getPoses(sessionId: string): Promise<PoseRecord[]> {
    const idx = this.db.transaction(STORES.poses).objectStore(STORES.poses).index('sessionId');
    return req<PoseRecord[]>(idx.getAll(sessionId));
  }

  async getSetting<T>(key: string): Promise<T | undefined> {
    const r = await req<SettingRecord | undefined>(this.db.transaction(STORES.settings).objectStore(STORES.settings).get(key));
    return r?.value as T | undefined;
  }

  async putSetting(key: string, value: unknown): Promise<void> {
    const tx = this.db.transaction(STORES.settings, 'readwrite');
    tx.objectStore(STORES.settings).put({ key, value, updatedAt: Date.now() } satisfies SettingRecord);
    await done(tx);
  }

  /** Deletes all local HomeScore data. */
  async putMeasurement(r: MeasurementRecord): Promise<void> {
    const tx = this.db.transaction(STORES.measurements, 'readwrite');
    tx.objectStore(STORES.measurements).put(r);
    await done(tx);
  }

  async listMeasurements(): Promise<MeasurementRecord[]> {
    const all = await req<MeasurementRecord[]>(this.db.transaction(STORES.measurements).objectStore(STORES.measurements).getAll());
    return all.sort((a, b) => a.createdAt - b.createdAt);
  }

  async clearMeasurements(): Promise<void> {
    const tx = this.db.transaction(STORES.measurements, 'readwrite');
    tx.objectStore(STORES.measurements).clear();
    await done(tx);
  }

  async clearAll(): Promise<void> {
    const names = Object.values(STORES);
    const tx = this.db.transaction(names, 'readwrite');
    names.forEach((n) => tx.objectStore(n).clear());
    await done(tx);
  }
}

export function newSessionId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
