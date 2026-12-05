import { DoorOpen, Plus, RectangleHorizontal, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { FloorPlan2D } from '../components/FloorPlan2D';
import { Button, Card, Field, inputClass, Screen, SectionTitle } from '../components/ui';
import { wallLength } from '../lib/geometry';
import { uid } from '../lib/util';
import { useHome, useStore } from '../store';
import type { Doorway, Home, Room, WindowSpec } from '../types';

type Wall = 1 | 2 | 3 | 4;
const WALLS: Wall[] = [1, 2, 3, 4];
const opposite = (w: Wall): Wall => ((((w + 1) % 4) + 1) as Wall);
const selectClass = 'rounded-lg bg-white px-2 py-2 text-sm ring-1 ring-slate-200';
const smallInput = 'w-20 rounded-lg bg-white px-2 py-2 text-sm ring-1 ring-slate-200';

/** Door/window positions (mm along each wall), room links for the tour, and plan position. All user-entered. */
export function RoomLayout() {
  const { homeId, roomId } = useParams();
  const home = useHome(homeId);
  const { loading, updateHome } = useStore();
  if (loading) return null;
  const room = home?.rooms.find((r) => r.id === roomId);
  if (!home || !room) return <Navigate to={home ? `/home/${home.id}/plan` : '/'} replace />;
  const save = (fn: (r: Room, h: Home) => Room[]) =>
    updateHome(home.id, (h) => {
      const changed = fn(h.rooms.find((r) => r.id === room.id)!, h);
      return { ...h, rooms: h.rooms.map((r) => changed.find((c) => c.id === r.id) ?? r) };
    });
  return (
    <Screen title="Doors, windows & position" subtitle={room.name} back={`/home/${home.id}/plan?floor=${room.floorId}`}>
      <FloorPlan2D home={home} rooms={home.rooms.filter((r) => r.floorId === room.floorId)} units={home.units} selectedId={room.id} compact />
      <Doors home={home} room={room} save={save} />
      <Windows room={room} save={save} />
      <Position room={room} save={save} />
    </Screen>
  );
}

type Save = (fn: (r: Room, h: Home) => Room[]) => void;

function Doors({ home, room, save }: { home: Home; room: Room; save: Save }) {
  const doors = room.doorways ?? [];
  const others = home.rooms.filter((r) => r.id !== room.id);
  const floorName = (id: string) => home.floors.find((f) => f.id === id)?.name ?? '';
  const put = (d: Doorway) =>
    save((r, h) => {
      const prev = (r.doorways ?? []).find((x) => x.id === d.id);
      const next = { ...r, doorways: prev ? r.doorways!.map((x) => (x.id === d.id ? d : x)) : [...(r.doorways ?? []), d] };
      // Linking a door adds the matching doorway in the other room (editable there) if it has none back.
      if (d.toRoomId && d.toRoomId !== prev?.toRoomId) {
        const t = h.rooms.find((x) => x.id === d.toRoomId);
        if (t && !(t.doorways ?? []).some((x) => x.toRoomId === r.id)) {
          const w = opposite(d.wall);
          const back: Doorway = { id: uid(), wall: w, offsetMm: Math.round((wallLength(t, w) * 1000) / 2), widthMm: d.widthMm, heightMm: d.heightMm, toRoomId: r.id };
          return [next, { ...t, doorways: [...(t.doorways ?? []), back] }];
        }
      }
      return [next];
    });
  const remove = (id: string) => save((r) => [{ ...r, doorways: (r.doorways ?? []).filter((x) => x.id !== id) }]);
  return (
    <>
      <SectionTitle
        right={
          <button
            onClick={() => put({ id: uid(), wall: 3, offsetMm: Math.round((wallLength(room, 3) * 1000) / 2), widthMm: 860, heightMm: 2040, toRoomId: null })}
            className="flex items-center gap-1 text-sm font-medium text-slate-700"
            data-testid="add-doorway"
          >
            <Plus size={16} /> Doorway
          </button>
        }
      >
        <span className="flex items-center gap-1.5">
          <DoorOpen size={14} /> Doorways
        </span>
      </SectionTitle>
      {doors.length === 0 && <Card className="text-sm text-slate-500">No doorways placed. Linked doorways let you walk between rooms in the virtual tour.</Card>}
      <div className="space-y-2">
        {doors.map((d) => (
          <Card key={d.id} className="space-y-2" >
            <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="door-row">
              <select className={selectClass} value={d.wall} onChange={(e) => put({ ...d, wall: Number(e.target.value) as Wall })} aria-label="Wall">
                {WALLS.map((w) => (
                  <option key={w} value={w}>
                    Wall {w}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1 text-slate-500">
                centre <input className={smallInput} type="number" value={d.offsetMm} onChange={(e) => put({ ...d, offsetMm: Math.max(0, Number(e.target.value) || 0) })} data-testid="door-offset" /> mm
              </label>
              <label className="flex items-center gap-1 text-slate-500">
                width <input className={smallInput} type="number" value={d.widthMm} onChange={(e) => put({ ...d, widthMm: Math.max(300, Number(e.target.value) || 0) })} /> mm
              </label>
            </div>
            <div className="flex items-center gap-2">
              <select className={`${selectClass} flex-1`} value={d.toRoomId ?? ''} onChange={(e) => put({ ...d, toRoomId: e.target.value || null })} data-testid="door-link">
                <option value="">Leads to… (not linked)</option>
                {others.map((r) => (
                  <option key={r.id} value={r.id}>
                    → {r.name}
                    {r.floorId !== room.floorId ? ` (${floorName(r.floorId)})` : ''}
                  </option>
                ))}
              </select>
              <button className="rounded-lg p-2 text-slate-400 hover:text-red-600" aria-label="Remove doorway" onClick={() => remove(d.id)}>
                <Trash2 size={16} />
              </button>
            </div>
            {outside(room, d.wall, d.offsetMm, d.widthMm) && <p className="text-xs text-amber-700">{outside(room, d.wall, d.offsetMm, d.widthMm)}</p>}
          </Card>
        ))}
      </div>
    </>
  );
}

function outside(room: Room, wall: Wall, off: number, width: number): string | null {
  const L = Math.round(wallLength(room, wall) * 1000);
  return off - width / 2 < 0 || off + width / 2 > L ? `Extends past Wall ${wall} (${L} mm long).` : null;
}

function Windows({ room, save }: { room: Room; save: Save }) {
  const wins = room.windows ?? [];
  const put = (w: WindowSpec) => save((r) => [{ ...r, windows: (r.windows ?? []).some((x) => x.id === w.id) ? r.windows!.map((x) => (x.id === w.id ? w : x)) : [...(r.windows ?? []), w] }]);
  const remove = (id: string) => save((r) => [{ ...r, windows: (r.windows ?? []).filter((x) => x.id !== id) }]);
  return (
    <>
      <SectionTitle
        right={
          <button
            onClick={() => put({ id: uid(), wall: 1, offsetMm: Math.round((wallLength(room, 1) * 1000) / 2), widthMm: 1200, heightMm: 1200, sillMm: 900 })}
            className="flex items-center gap-1 text-sm font-medium text-slate-700"
            data-testid="add-window-spec"
          >
            <Plus size={16} /> Window
          </button>
        }
      >
        <span className="flex items-center gap-1.5">
          <RectangleHorizontal size={14} /> Windows
        </span>
      </SectionTitle>
      {wins.length === 0 && <Card className="text-sm text-slate-500">No windows placed.</Card>}
      <div className="space-y-2">
        {wins.map((w) => (
          <Card key={w.id}>
            <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="window-row">
              <select className={selectClass} value={w.wall} onChange={(e) => put({ ...w, wall: Number(e.target.value) as Wall })} aria-label="Wall">
                {WALLS.map((x) => (
                  <option key={x} value={x}>
                    Wall {x}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1 text-slate-500">
                centre <input className={smallInput} type="number" value={w.offsetMm} onChange={(e) => put({ ...w, offsetMm: Math.max(0, Number(e.target.value) || 0) })} /> mm
              </label>
              <label className="flex items-center gap-1 text-slate-500">
                width <input className={smallInput} type="number" value={w.widthMm} onChange={(e) => put({ ...w, widthMm: Math.max(100, Number(e.target.value) || 0) })} /> mm
              </label>
              <label className="flex items-center gap-1 text-slate-500">
                sill <input className={smallInput} type="number" value={w.sillMm} onChange={(e) => put({ ...w, sillMm: Math.max(0, Number(e.target.value) || 0) })} /> mm
              </label>
              <button className="ml-auto rounded-lg p-2 text-slate-400 hover:text-red-600" aria-label="Remove window" onClick={() => remove(w.id)}>
                <Trash2 size={16} />
              </button>
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}

function Position({ room, save }: { room: Room; save: Save }) {
  const [x, setX] = useState(room.position ? String(room.position.x) : '');
  const [y, setY] = useState(room.position ? String(room.position.y) : '');
  const bad = (x !== '' && !Number.isFinite(Number(x))) || (y !== '' && !Number.isFinite(Number(y)));
  return (
    <>
      <SectionTitle>Position on the plan</SectionTitle>
      <Card className="space-y-3">
        <p className="text-xs text-slate-500">Top-left corner in metres from the plan origin. Leave both empty for automatic arrangement.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="X (m)">
            <input className={inputClass} type="number" step="0.01" value={x} onChange={(e) => setX(e.target.value)} data-testid="pos-x" />
          </Field>
          <Field label="Y (m)">
            <input className={inputClass} type="number" step="0.01" value={y} onChange={(e) => setY(e.target.value)} data-testid="pos-y" />
          </Field>
        </div>
        <Button
          block
          variant="secondary"
          disabled={bad}
          onClick={() => save((r) => [{ ...r, position: x === '' && y === '' ? null : { x: Number(x) || 0, y: Number(y) || 0 } }])}
          data-testid="pos-save"
        >
          Save position
        </Button>
      </Card>
    </>
  );
}
