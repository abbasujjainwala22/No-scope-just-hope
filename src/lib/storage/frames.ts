/**
 * Video frames (stills from a recording) and rectified wall images live in the
 * shared "homescore" IndexedDB frames store as JPEG Blobs, keyed by id and
 * indexed by room/home/recording. They never leave the device.
 */
import { HomeStore } from '../../home/homeStore';
import type { ExtractedFrame } from '../../home/types';

let store: Promise<HomeStore> | null = null;
const db = () => (store ??= HomeStore.open().catch((e) => ((store = null), Promise.reject(e))));

export const listRoomFrames = async (roomId: string) => (await db()).listFrames(roomId);
export const listHomeFrames = async (homeId: string) => (await db()).listHomeFrames(homeId);
export const getFrame = async (id: string) => (await db()).getFrame(id);
export const getFrames = async (ids: string[]) => (ids.length ? (await db()).getFrames(ids) : []);
export async function putFrames(frames: ExtractedFrame[]) {
  try {
    await (await db()).putFrames(frames);
  } catch (e) {
    if ((e as DOMException)?.name === 'QuotaExceededError') throw new Error('This device is out of storage. Delete unused frames or recordings.');
    throw e;
  }
}
export const deleteFrames = async (ids: string[]) => (await db()).deleteFrames(ids);
export async function deleteRoomFrames(roomId: string) {
  const s = await db();
  const ids = (await s.listFrames(roomId)).map((f) => f.id);
  if (ids.length) await s.deleteFrames(ids);
}

/** Images a set of rooms actually displays (assigned frames + rectified images), nothing else. */
export function referencedImageIds(rooms: { surfaces?: Record<string, { frameId: string; rectifiedId?: string } | undefined> }[]): string[] {
  const ids = new Set<string>();
  for (const r of rooms)
    for (const a of Object.values(r.surfaces ?? {})) {
      if (!a) continue;
      ids.add(a.frameId);
      if (a.rectifiedId) ids.add(a.rectifiedId);
    }
  return [...ids];
}
