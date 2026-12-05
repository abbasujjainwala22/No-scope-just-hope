import { Info } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { FloorPlan2D } from '../../components/FloorPlan2D';
import { RoomSheet } from '../../components/RoomSheet';
import { Legend } from '../../components/status';
import { cx } from '../../lib/util';
import type { Floor, Home } from '../../types';

// Three.js is heavy; only load it when someone opens the 3D view.
const FloorPlan3D = lazy(() => import('../../components/FloorPlan3D'));

export function PlanTab({ home, floor }: { home: Home; floor: Floor }) {
  const [mode, setMode] = useState<'2d' | '3d'>('2d');
  const [openId, setOpenId] = useState<string | null>(null);
  const rooms = home.rooms.filter((r) => r.floorId === floor.id);
  const measured = rooms.filter((r) => r.dimensions).length;

  return (
    <>
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="font-semibold">{floor.name}</h2>
          <p className="text-xs text-slate-500">
            {rooms.length} room{rooms.length === 1 ? '' : 's'} · {measured ? `${measured} measured` : 'typical sizes'}
          </p>
        </div>
        <div className="flex rounded-xl bg-slate-200/70 p-1">
          {(['2d', '3d'] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={cx(
                'rounded-lg px-3 py-1.5 text-sm font-semibold uppercase transition',
                mode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500',
              )}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {mode === '2d' ? (
        <FloorPlan2D rooms={rooms} units={home.units} onRoomClick={(r) => setOpenId(r.id)} />
      ) : rooms.length === 0 ? (
        <FloorPlan2D rooms={rooms} units={home.units} />
      ) : (
        <Suspense fallback={<div className="aspect-[4/3] animate-pulse rounded-2xl bg-slate-200" />}>
          <FloorPlan3D rooms={rooms} />
        </Suspense>
      )}

      <div className="mt-3">
        <Legend />
      </div>

      <p className="mt-4 flex gap-2 rounded-xl bg-slate-100 p-3 text-xs text-slate-600">
        <Info size={16} className="mt-px shrink-0" />
        <span>
          Schematic layout: each room is drawn at a typical size for its type and placed automatically, not at its real size or position. Measured sizes will
          replace these once the scanner can measure rooms.
          {mode === '2d' ? ' Tap a room for details.' : ' Drag to rotate, pinch to zoom.'}
        </span>
      </p>

      <RoomSheet home={home} room={home.rooms.find((r) => r.id === openId) ?? null} onClose={() => setOpenId(null)} />
    </>
  );
}
