import { Info } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { FloorPlan2D } from '../../components/FloorPlan2D';
import { RoomSheet } from '../../components/RoomSheet';
import { Legend } from '../../components/status';
import { LinkButton } from '../../components/ui';
import { cx } from '../../lib/util';
import type { Floor, Home } from '../../types';

// Three.js is heavy; only load it when someone opens the 3D view.
const FloorPlan3D = lazy(() => import('../../components/FloorPlan3D'));

export function PlanTab({ home, floor }: { home: Home; floor: Floor }) {
  const [mode, setMode] = useState<'2d' | '3d'>('2d');
  const [openId, setOpenId] = useState<string | null>(null);
  const rooms = home.rooms.filter((r) => r.floorId === floor.id);
  const measured = rooms.filter((r) => r.footprint).length;
  const next = rooms.find((r) => !r.footprint);

  return (
    <>
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="font-semibold">{floor.name}</h2>
          <p className="text-xs text-slate-500">
            {measured}/{rooms.length} rooms mapped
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

      {next && <LinkButton className="mb-3" block to={`/home/${home.id}/room/${next.id}/map`}>Map {next.name} with photos</LinkButton>}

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
          {measured ? 'Photo-based outlines share the same floor coordinates. Unmapped rooms are listed in Rooms. '
            : 'Schematic layout uses typical sizes and positions until a room is mapped. '}
          {measured > 0 && mode === '3d' && 'Default height is shown for rooms without a ceiling measurement. '}
          {mode === '2d' ? ' Tap a room for details.' : ' Drag to rotate, pinch to zoom.'}
        </span>
      </p>

      <RoomSheet home={home} room={home.rooms.find((r) => r.id === openId) ?? null} onClose={() => setOpenId(null)} />
    </>
  );
}
