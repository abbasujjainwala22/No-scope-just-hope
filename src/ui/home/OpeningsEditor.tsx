import type { Doorway, Floor, Room, WallIndex, WindowSpec } from '../../home/types';

const WALLS: WallIndex[] = [1, 2, 3, 4];
const opposite = (w: WallIndex): WallIndex => (((w + 1) % 4) + 1) as WallIndex;

export function wallLengthMm(room: Room, wall: WallIndex): number | null {
  const d = room.dims;
  if (!d.lengthMm || !d.widthMm) return null;
  return wall === 1 || wall === 3 ? d.lengthMm : d.widthMm;
}

/** Doorways (with room links) and windows. Positions are user-entered, like dimensions. */
export function OpeningsEditor({
  room,
  rooms,
  floors,
  newId,
  onSave,
}: {
  room: Room;
  rooms: Room[];
  floors: Floor[];
  newId: () => string;
  onSave: (r: Room, linked?: Room) => Promise<void>;
}) {
  const doors = room.doorways ?? [];
  const wins = room.windows ?? [];
  const others = rooms.filter((r) => r.id !== room.id);
  const floorName = (id: string) => floors.find((f) => f.id === id)?.name ?? '';
  const mid = (w: WallIndex) => Math.round((wallLengthMm(room, w) ?? 2000) / 2);

  const saveDoor = async (d: Doorway, prev?: Doorway) => {
    const next = doors.some((x) => x.id === d.id) ? doors.map((x) => (x.id === d.id ? d : x)) : [...doors, d];
    let linked: Room | undefined;
    // Linking a door: add a matching doorway back in the other room if it has none (editable there).
    if (d.toRoomId && d.toRoomId !== prev?.toRoomId) {
      const t = rooms.find((r) => r.id === d.toRoomId);
      if (t && !(t.doorways ?? []).some((x) => x.toRoomId === room.id)) {
        const w = opposite(d.wall);
        linked = { ...t, doorways: [...(t.doorways ?? []), { id: newId(), wall: w, offsetMm: Math.round((wallLengthMm(t, w) ?? 2000) / 2), widthMm: d.widthMm, heightMm: d.heightMm, toRoomId: room.id }] };
      }
    }
    await onSave({ ...room, doorways: next }, linked);
  };
  const saveWin = (w: WindowSpec) => void onSave({ ...room, windows: wins.some((x) => x.id === w.id) ? wins.map((x) => (x.id === w.id ? w : x)) : [...wins, w] });
  const n = (v: string) => Math.max(0, Math.round(Number(v) || 0));
  const warn = (wall: WallIndex, off: number, width: number) => {
    const L = wallLengthMm(room, wall);
    return L !== null && (off - width / 2 < 0 || off + width / 2 > L) ? `Outside wall ${wall} (${L} mm)` : null;
  };

  return (
    <section className="card" data-testid="openings">
      <h2>Doorways &amp; windows</h2>
      <p className="muted small">Positions are measured by you along each wall from its starting corner (wall 1 starts top-left, clockwise). Linked doorways connect rooms in the 3D tour.</p>
      {doors.map((d) => (
        <div key={d.id} className="opening" data-testid="door-row">
          <select value={d.wall} onChange={(e) => void saveDoor({ ...d, wall: Number(e.target.value) as WallIndex }, d)} aria-label="wall">
            {WALLS.map((w) => (
              <option key={w} value={w}>
                Wall {w}
              </option>
            ))}
          </select>
          <label>
            centre <input type="number" value={d.offsetMm} onChange={(e) => void saveDoor({ ...d, offsetMm: n(e.target.value) }, d)} /> mm
          </label>
          <label>
            width <input type="number" value={d.widthMm} onChange={(e) => void saveDoor({ ...d, widthMm: n(e.target.value) }, d)} /> mm
          </label>
          <select value={d.toRoomId ?? ''} onChange={(e) => void saveDoor({ ...d, toRoomId: e.target.value || null }, d)} data-testid="door-link">
            <option value="">→ not linked</option>
            {others.map((r) => (
              <option key={r.id} value={r.id}>
                → {r.name}
                {r.floorId !== room.floorId ? ` (${floorName(r.floorId)})` : ''}
              </option>
            ))}
          </select>
          <button className="link" onClick={() => void onSave({ ...room, doorways: doors.filter((x) => x.id !== d.id) })}>
            remove
          </button>
          {warn(d.wall, d.offsetMm, d.widthMm) && <span className="warn small">{warn(d.wall, d.offsetMm, d.widthMm)}</span>}
        </div>
      ))}
      {wins.map((w) => (
        <div key={w.id} className="opening" data-testid="window-row">
          <select value={w.wall} onChange={(e) => saveWin({ ...w, wall: Number(e.target.value) as WallIndex })} aria-label="wall">
            {WALLS.map((x) => (
              <option key={x} value={x}>
                Wall {x}
              </option>
            ))}
          </select>
          <label>
            centre <input type="number" value={w.offsetMm} onChange={(e) => saveWin({ ...w, offsetMm: n(e.target.value) })} /> mm
          </label>
          <label>
            width <input type="number" value={w.widthMm} onChange={(e) => saveWin({ ...w, widthMm: n(e.target.value) })} /> mm
          </label>
          <label>
            sill <input type="number" value={w.sillMm} onChange={(e) => saveWin({ ...w, sillMm: n(e.target.value) })} /> mm
          </label>
          <button className="link" onClick={() => void onSave({ ...room, windows: wins.filter((x) => x.id !== w.id) })}>
            remove
          </button>
        </div>
      ))}
      <div className="controls">
        <button className="btn secondary small" onClick={() => void saveDoor({ id: newId(), wall: 3, offsetMm: mid(3), widthMm: 820, heightMm: 2040, toRoomId: null })} data-testid="add-doorway">
          + Doorway
        </button>
        <button className="btn secondary small" onClick={() => saveWin({ id: newId(), wall: 1, offsetMm: mid(1), widthMm: 1200, heightMm: 1200, sillMm: 900 })} data-testid="add-window-spec">
          + Window
        </button>
      </div>
    </section>
  );
}
