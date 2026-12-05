/**
 * Video frames extracted for the virtual tour live in the shared "homescore"
 * IndexedDB (frames store, keyed by id, indexed by room/home). They never leave
 * the device. Walkthrough videos themselves stay in homescore-media (videos.ts).
 */
import { HomeStore } from '../../home/homeStore';
import type { ExtractedFrame } from '../../home/types';

let store: Promise<HomeStore> | null = null;
const db = () => (store ??= HomeStore.open().catch((e) => ((store = null), Promise.reject(e))));

export const listRoomFrames = async (roomId: string) => (await db()).listFrames(roomId);
export const listHomeFrames = async (homeId: string) => (await db()).listHomeFrames(homeId);
export const putFrames = async (frames: ExtractedFrame[]) => (await db()).putFrames(frames);
export const deleteFrames = async (ids: string[]) => (await db()).deleteFrames(ids);
export async function deleteRoomFrames(roomId: string) {
  const s = await db();
  const ids = (await s.listFrames(roomId)).map((f) => f.id);
  if (ids.length) await s.deleteFrames(ids);
}
