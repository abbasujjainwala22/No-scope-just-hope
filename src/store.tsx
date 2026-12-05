import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { defaultFloorName } from './lib/constants';
import { createDemoHome } from './lib/demo';
import { localRepository as repository } from './lib/storage/local';
import { deleteRoomFrames } from './lib/storage/frames';
import { deleteRoomRecordings } from './lib/storage/recordings';
import { deleteVideo } from './lib/storage/videos';
import { now, uid } from './lib/util';
import type { Floor, Home, HomeType, Room, RoomType } from './types';

type SaveState = 'idle' | 'saving' | 'error';

interface Store {
  homes: Home[];
  loading: boolean;
  saveState: SaveState;
  createHome(input: { name: string; homeType: HomeType; floorNames: string[] }): Home;
  loadDemo(): Home;
  /** Add already-built homes (used by the one-time import from the earlier assisted screen). */
  addHomes(homes: Home[]): void;
  updateHome(id: string, fn: (h: Home) => Home): void;
  deleteHome(id: string): void;
  addFloor(homeId: string): Floor;
  addRoom(homeId: string, input: { name: string; type: RoomType; floorId: string }): Room;
  updateRoom(homeId: string, roomId: string, patch: Partial<Room>): void;
  deleteRoom(homeId: string, roomId: string): void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [homes, setHomes] = useState<Home[]>([]);
  const [loading, setLoading] = useState(true);
  const [saveState, setSaveState] = useState<SaveState>('idle');

  // The ref is the source of truth so back-to-back updates never see stale state.
  const homesRef = useRef<Home[]>([]);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());

  const commit = useCallback((next: Home[]) => {
    homesRef.current = next;
    setHomes(next);
  }, []);

  const persist = useCallback((home: Home) => {
    setSaveState('saving');
    // Saves run one at a time so they always apply in order.
    saveQueue.current = saveQueue.current
      .then(() => repository.save(home))
      .then(() => setSaveState('idle'))
      .catch(() => setSaveState('error'));
  }, []);

  const updateHome = useCallback(
    (id: string, fn: (h: Home) => Home) => {
      const current = homesRef.current.find((h) => h.id === id);
      if (!current) return;
      const next = { ...fn(current), updatedAt: now() };
      commit(homesRef.current.map((h) => (h.id === id ? next : h)));
      persist(next);
    },
    [commit, persist],
  );

  const insertHome = useCallback(
    (home: Home) => {
      commit([home, ...homesRef.current]);
      persist(home);
      return home;
    },
    [commit, persist],
  );

  useEffect(() => {
    repository.load().then((h) => {
      // Keep anything created while loading (unlikely, but cheap to handle).
      const ids = new Set(homesRef.current.map((x) => x.id));
      commit([...homesRef.current, ...h.filter((x) => !ids.has(x.id))]);
      setLoading(false);
    });
  }, [commit]);

  const store = useMemo<Store>(
    () => ({
      homes,
      loading,
      saveState,
      createHome({ name, homeType, floorNames }) {
        const t = now();
        return insertHome({
          id: uid(),
          name,
          homeType,
          units: 'm',
          floors: floorNames.map((n, level) => ({ id: uid(), name: n || defaultFloorName(level), level })),
          rooms: [],
          createdAt: t,
          updatedAt: t,
        });
      },
      loadDemo: () => insertHome(createDemoHome()),
      addHomes(list) {
        const ids = new Set(homesRef.current.map((h) => h.id));
        list.filter((h) => !ids.has(h.id)).forEach((h) => insertHome(h));
      },
      updateHome,
      deleteHome(id) {
        const home = homesRef.current.find((h) => h.id === id);
        home?.rooms.forEach((r) => {
          deleteVideo(r.id).catch(() => {});
          deleteRoomRecordings(r.id).catch(() => {});
          deleteRoomFrames(r.id).catch(() => {});
        });
        commit(homesRef.current.filter((h) => h.id !== id));
        saveQueue.current = saveQueue.current.then(() => repository.remove(id)).catch(() => setSaveState('error'));
      },
      addFloor(homeId) {
        const home = homesRef.current.find((h) => h.id === homeId);
        const level = home ? Math.max(-1, ...home.floors.map((f) => f.level)) + 1 : 0;
        const floor = { id: uid(), name: defaultFloorName(level), level };
        updateHome(homeId, (h) => ({ ...h, floors: [...h.floors, floor] }));
        return floor;
      },
      addRoom(homeId, input) {
        const t = now();
        const room: Room = {
          id: uid(),
          ...input,
          capture: null,
          dimensions: null,
          answers: {},
          createdAt: t,
          updatedAt: t,
        };
        updateHome(homeId, (h) => ({ ...h, rooms: [...h.rooms, room] }));
        return room;
      },
      updateRoom(homeId, roomId, patch) {
        updateHome(homeId, (h) => ({
          ...h,
          rooms: h.rooms.map((r) => (r.id === roomId ? { ...r, ...patch, updatedAt: now() } : r)),
        }));
      },
      deleteRoom(homeId, roomId) {
        deleteVideo(roomId).catch(() => {});
        deleteRoomRecordings(roomId).catch(() => {});
        deleteRoomFrames(roomId).catch(() => {});
        // Remove the room and any doorway links pointing at it.
        updateHome(homeId, (h) => ({
          ...h,
          rooms: h.rooms
            .filter((r) => r.id !== roomId)
            .map((r) => (r.doorways?.some((d) => d.toRoomId === roomId) ? { ...r, doorways: r.doorways.map((d) => (d.toRoomId === roomId ? { ...d, toRoomId: null } : d)) } : r)),
        }));
      },
    }),
    [homes, loading, saveState, commit, insertHome, updateHome],
  );

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore must be used inside StoreProvider');
  return s;
}

export function useHome(id: string | undefined) {
  const { homes } = useStore();
  return homes.find((h) => h.id === id);
}
