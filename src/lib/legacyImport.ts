/**
 * One-time import of homes created in the earlier "assisted floor plan" screen
 * (IndexedDB "homescore": homes/floors/rooms/recordings/frames) into this
 * app's model. Video blobs are copied to homescore-media; frames are re-linked
 * to the room's new recording key. Nothing is uploaded.
 */
import { dimsValid, roomCoverage } from '../home/geometry';
import { HomeStore } from '../home/homeStore';
import type { Floor as LFloor, Home as LHome, RecordingRef, Room as LRoom } from '../home/types';
import { CHECKPOINTS } from './constants';
import type { Capture, Home, Room, RoomType } from '../types';

const IMPORTED_KEY = 'homescore:imported-legacy:v1';

const TYPE: Record<LRoom['type'], RoomType> = { bedroom: 'bedroom', living: 'living', kitchen: 'kitchen', bathroom: 'bathroom', hallway: 'hallway', laundry: 'other', other: 'other' };

const iso = (t: number) => new Date(t || Date.now()).toISOString();

export function convertLegacyHome(h: LHome, floors: LFloor[], rooms: LRoom[], recordings: RecordingRef[]): { home: Home; videos: { roomId: string; blob: Blob }[]; frameKeys: Map<string, string> } {
  const videos: { roomId: string; blob: Blob }[] = [];
  const frameKeys = new Map<string, string>();
  const outRooms: Room[] = rooms.map((r) => {
    const rec = recordings.filter((x) => x.roomId === r.id && x.blob && x.sizeBytes > 0).sort((a, b) => b.startedAt - a.startedAt)[0];
    const d = r.dims;
    const ok = d.confirmed && dimsValid(d);
    const cov = roomCoverage(r);
    // Old wall checkpoints map 1:1; the old app had no floor/ceiling checkpoints.
    const checkpoints = r.checkpoints.filter((c) => c.kind === 'wall' && c.status === 'captured').map((c) => `Wall ${c.id.split('-')[1]}`).filter((c) => (CHECKPOINTS as readonly string[]).includes(c));
    const times: Record<string, number> = {};
    if (rec) for (const c of r.checkpoints) if (c.kind === 'wall' && c.status === 'captured' && c.recordingId === rec.id) times[`Wall ${c.id.split('-')[1]}`] = (c.updatedAt - rec.startedAt) / 1000;
    let capture: Capture | null = null;
    if (rec) {
      capture = { source: 'camera', recordedAt: iso(rec.startedAt), durationSec: Math.round(rec.durationMs / 1000), checkpoints, hasVideo: true, checkpointTimes: times };
      videos.push({ roomId: r.id, blob: rec.blob! });
      // Frames from any of the room's old recordings now belong to the imported walkthrough.
      for (const x of recordings.filter((y) => y.roomId === r.id)) frameKeys.set(x.id, `${r.id}@${capture.recordedAt}`);
    } else if (checkpoints.length) {
      capture = { source: 'camera', recordedAt: iso(r.updatedAt), durationSec: 0, checkpoints, hasVideo: false };
    }
    return {
      id: r.id,
      floorId: r.floorId,
      name: r.name,
      type: TYPE[r.type],
      capture,
      dimensions: ok
        ? {
            length: d.lengthMm! / 1000,
            width: d.widthMm! / 1000,
            height: d.heightMm! / 1000,
            doors: r.noDoors ? 0 : Math.max(cov.byKind.door.total, r.doorways?.length ?? 0),
            windows: r.noWindows ? 0 : Math.max(cov.byKind.window.total, r.windows?.length ?? 0),
          }
        : null,
      dimensionsSource: ok ? 'user-confirmed' : undefined,
      dimensionsConfirmedAt: ok && d.confirmedAt ? iso(d.confirmedAt) : undefined,
      shape: ok ? d.shape : undefined,
      cutout: ok && d.shape === 'l-shape' ? { length: d.cutLengthMm! / 1000, width: d.cutWidthMm! / 1000 } : null,
      position: r.positionMm ? { x: r.positionMm.x / 1000, y: r.positionMm.y / 1000 } : null,
      doorways: r.doorways ?? [],
      windows: r.windows ?? [],
      surfaces: r.surfaces ?? {},
      answers: {},
      createdAt: iso(r.createdAt),
      updatedAt: iso(r.updatedAt),
    };
  });
  const home: Home = {
    id: h.id,
    name: h.name,
    homeType: 'house',
    units: 'm',
    floors: floors.map((f) => ({ id: f.id, name: f.name, level: f.level })),
    rooms: outRooms,
    createdAt: iso(h.createdAt),
    updatedAt: iso(h.updatedAt),
    tour: h.tour,
  };
  return { home, videos, frameKeys };
}

export function importedIds(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(IMPORTED_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

/** Homes in the old store that haven't been imported yet (and aren't already in the app). */
export async function pendingLegacyHomes(existing: Set<string>): Promise<LHome[]> {
  const s = await HomeStore.open();
  try {
    const done = importedIds();
    return (await s.listHomes()).filter((h) => !done.has(h.id) && !existing.has(h.id));
  } finally {
    s.close();
  }
}

export async function importLegacyHomes(homes: LHome[], putVideo: (roomId: string, blob: Blob) => Promise<void>): Promise<Home[]> {
  const s = await HomeStore.open();
  const out: Home[] = [];
  try {
    for (const h of homes) {
      const floors = await s.listFloors(h.id);
      const rooms = await s.listRooms(h.id);
      const recs = (await Promise.all(rooms.map((r) => s.listRecordings(r.id)))).flat();
      const { home, videos, frameKeys } = convertLegacyHome(h, floors, rooms, recs);
      for (const v of videos) await putVideo(v.roomId, v.blob);
      const frames = await s.listHomeFrames(h.id);
      const relinked = frames.filter((f) => frameKeys.has(f.recordingId)).map((f) => ({ ...f, recordingId: frameKeys.get(f.recordingId)! }));
      await s.putFrames(relinked);
      out.push(home);
    }
  } finally {
    s.close();
  }
  const done = importedIds();
  homes.forEach((h) => done.add(h.id));
  localStorage.setItem(IMPORTED_KEY, JSON.stringify([...done]));
  return out;
}
