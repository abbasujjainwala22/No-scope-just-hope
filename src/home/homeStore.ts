/** IndexedDB persistence for homes / floors / rooms / recordings (same "homescore" DB). */
import { openDb, STORES } from '../storage/db';
import type { Floor, Home, RecordingRef, Room } from './types';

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
    tx.onabort = () => reject(tx.error ?? new Error('aborted'));
  });
}

export class HomeStore {
  private constructor(private readonly db: IDBDatabase) {}

  static async open(factory?: IDBFactory, name?: string): Promise<HomeStore> {
    return new HomeStore(await openDb(factory, name));
  }

  close(): void {
    this.db.close();
  }

  private async put(store: string, v: unknown): Promise<void> {
    const tx = this.db.transaction(store, 'readwrite');
    tx.objectStore(store).put(v);
    await done(tx);
  }

  private byIndex<T>(store: string, index: string, key: string): Promise<T[]> {
    return req<T[]>(this.db.transaction(store).objectStore(store).index(index).getAll(key));
  }

  putHome = (h: Home) => this.put(STORES.homes, h);
  putFloor = (f: Floor) => this.put(STORES.floors, f);
  putRoom = (r: Room) => this.put(STORES.rooms, r);
  putRecording = (r: RecordingRef) => this.put(STORES.recordings, r);

  async listHomes(): Promise<Home[]> {
    const all = await req<Home[]>(this.db.transaction(STORES.homes).objectStore(STORES.homes).getAll());
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async listFloors(homeId: string): Promise<Floor[]> {
    return (await this.byIndex<Floor>(STORES.floors, 'homeId', homeId)).sort((a, b) => a.level - b.level);
  }

  async listRooms(homeId: string): Promise<Room[]> {
    return (await this.byIndex<Room>(STORES.rooms, 'homeId', homeId)).sort((a, b) => a.createdAt - b.createdAt);
  }

  async listRecordings(roomId: string): Promise<RecordingRef[]> {
    return (await this.byIndex<RecordingRef>(STORES.recordings, 'roomId', roomId)).sort((a, b) => a.startedAt - b.startedAt);
  }

  async deleteRoom(id: string): Promise<void> {
    const recs = await this.listRecordings(id);
    const tx = this.db.transaction([STORES.rooms, STORES.recordings], 'readwrite');
    tx.objectStore(STORES.rooms).delete(id);
    for (const r of recs) tx.objectStore(STORES.recordings).delete(r.id);
    await done(tx);
  }

  async deleteRecording(id: string): Promise<void> {
    const tx = this.db.transaction(STORES.recordings, 'readwrite');
    tx.objectStore(STORES.recordings).delete(id);
    await done(tx);
  }

  async deleteHome(id: string): Promise<void> {
    const floors = await this.listFloors(id);
    const rooms = await this.listRooms(id);
    const recs = await this.byIndex<RecordingRef>(STORES.recordings, 'homeId', id);
    const tx = this.db.transaction([STORES.homes, STORES.floors, STORES.rooms, STORES.recordings], 'readwrite');
    tx.objectStore(STORES.homes).delete(id);
    floors.forEach((f) => tx.objectStore(STORES.floors).delete(f.id));
    rooms.forEach((r) => tx.objectStore(STORES.rooms).delete(r.id));
    recs.forEach((r) => tx.objectStore(STORES.recordings).delete(r.id));
    await done(tx);
  }
}
