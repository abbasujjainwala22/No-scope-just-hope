import type { Home } from '../../types';

export interface HomeRepository {
  label: string;
  load(): Promise<Home[]>;
  save(home: Home): Promise<void>;
  remove(id: string): Promise<void>;
}

const KEY = 'homescore:homes:v1';

export function readLocal(): Home[] {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Home[]) : [];
  } catch {
    return [];
  }
}

export function writeLocal(homes: Home[]) {
  localStorage.setItem(KEY, JSON.stringify(homes));
}

export const localRepository: HomeRepository = {
  label: 'This device',
  async load() {
    return readLocal();
  },
  async save(home) {
    const homes = readLocal();
    const i = homes.findIndex((h) => h.id === home.id);
    if (i >= 0) homes[i] = home;
    else homes.unshift(home);
    writeLocal(homes);
  },
  async remove(id) {
    writeLocal(readLocal().filter((h) => h.id !== id));
  },
};
