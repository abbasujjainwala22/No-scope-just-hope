/**
 * Walkthrough recordings: one record per capture (scan session), stored as a
 * Blob in IndexedDB "homescore" → recordings, keyed by recording ID and
 * indexed by room/home. Every record carries home, floor, room and session IDs.
 * Frames reference recordings by `recordingId`; nothing is uploaded.
 *
 * Older builds kept a single video per room in "homescore-media" (videos.ts).
 * `ensureRecording` migrates that blob on first use, reusing the legacy
 * recording key so frames extracted earlier stay linked.
 */
import { HomeStore } from '../../home/homeStore';
import type { RecordingRef } from '../../home/types';
import type { Room } from '../../types';
import { deleteVideo, getVideo } from './videos';

let store: Promise<HomeStore> | null = null;
const db = () => (store ??= HomeStore.open().catch((e) => ((store = null), Promise.reject(e))));

/** Recording ID used by builds before recordings had their own IDs. */
export const legacyRecordingId = (r: Pick<Room, 'id' | 'capture'>) => (r.capture ? `${r.id}@${r.capture.recordedAt}` : null);

/** ID of the recording a room's current capture refers to (null if no video). */
export const currentRecordingId = (r: Pick<Room, 'id' | 'capture'>) => (r.capture?.hasVideo ? (r.capture.recordingId ?? legacyRecordingId(r)) : null);

export async function saveRecording(rec: RecordingRef): Promise<void> {
  try {
    await (await db()).putRecording(rec);
  } catch (e) {
    const err = e as DOMException;
    if (err?.name === 'QuotaExceededError') throw new Error('This device is out of storage for videos. Delete old recordings or frames and try again.');
    throw e;
  }
}

/** Metadata only (blob stripped) so lists don't hold every video in memory. */
export async function listRoomRecordings(roomId: string): Promise<Omit<RecordingRef, 'blob'>[]> {
  return (await (await db()).listRecordings(roomId)).map(({ blob: _b, ...m }) => m); // eslint-disable-line @typescript-eslint/no-unused-vars
}

export async function getRecording(id: string): Promise<RecordingRef | undefined> {
  return (await db()).getRecording(id);
}

/**
 * Recording for a room's current capture, migrating a legacy per-room video
 * into the recordings store if needed. Returns undefined when none exists.
 */
export async function ensureRecording(homeId: string, room: Room): Promise<RecordingRef | undefined> {
  const id = currentRecordingId(room);
  if (!id) return undefined;
  const s = await db();
  const have = await s.getRecording(id);
  if (have) return have;
  const blob = await getVideo(room.id).catch(() => undefined);
  if (!blob) return undefined;
  const rec: RecordingRef = {
    id,
    homeId,
    floorId: room.floorId,
    roomId: room.id,
    sessionId: room.capture!.sessionId,
    source: room.capture!.source === 'upload' ? 'upload' : 'camera',
    checkpointTimes: room.capture!.checkpointTimes,
    startedAt: Date.parse(room.capture!.recordedAt) || 0,
    durationMs: room.capture!.durationSec * 1000,
    mimeType: blob.type,
    sizeBytes: blob.size,
    blob,
    width: 0,
    height: 0,
  };
  await saveRecording(rec);
  await deleteVideo(room.id).catch(() => {});
  return rec;
}

export async function deleteRoomRecordings(roomId: string): Promise<void> {
  const s = await db();
  for (const r of await s.listRecordings(roomId)) await s.deleteRecording(r.id);
}

/** Video dimensions read from the blob (for the recording record). */
export function probeVideoSize(blob: Blob): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(blob);
    const done = (w = 0, h = 0) => {
      URL.revokeObjectURL(url);
      resolve({ width: w, height: h });
    };
    v.muted = true;
    v.preload = 'metadata';
    v.onloadedmetadata = () => done(v.videoWidth, v.videoHeight);
    v.onerror = () => done();
    setTimeout(() => done(), 5000);
    v.src = url;
  });
}
