import { Footprints, Info } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FloorPlan2D } from '../../components/FloorPlan2D';
import { RoomSheet } from '../../components/RoomSheet';
import { Legend } from '../../components/status';
import { LinkButton } from '../../components/ui';
import { cx } from '../../lib/util';
import type { Floor, Home } from '../../types';

// Three.js is heavy; only load it when someone opens the 3D view.
const FloorPlan3D = lazy(() => import('../../components/FloorPlan3D'));

type Mode = '2d' | '3d';
const MODES: { id: Mode | 'tour'; label: string }[] = [
  { id: '2d', label: '2D plan' },
  { id: '3d', label: '3D view' },
  { id: 'tour', label: 'Virtual tour' },
];

export function PlanTab({ home, floor }: { home: Home; floor: Floor }) {
  const [params, setParams] = useSearchParams();
  const mode: Mode = params.get('view') === '3d' ? '3d' : '2d';
  const setMode = (m: Mode) => setParams((p) => (p.set('view', m), p), { replace: true });
  const [openId, setOpenId] = useState<string | null>(null);
  const rooms = home.rooms.filter((r) => r.floorId === floor.id);
  const measured = rooms.filter((r) => r.dimensions).length;
  const tourLink = `/home/${home.id}/tour?floor=${floor.id}${openId ? `&room=${openId}` : ''}`;

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-semibold">{floor.name}</h2>
          <p className="text-xs text-slate-500">
            {rooms.length} room{rooms.length === 1 ? '' : 's'} · {measured}/{rooms.length} measured
          </p>
        </div>
        <div className="flex rounded-xl bg-slate-200/70 p-1" data-testid="plan-mode">
          {MODES.map((m) =>
            m.id === 'tour' ? (
              <LinkButton key={m.id} to={tourLink} variant="ghost" className="rounded-lg px-2.5 py-1.5 text-sm text-slate-500" data-testid="mode-tour">
                {m.label}
              </LinkButton>
            ) : (
              <button
                key={m.id}
                onClick={() => setMode(m.id as Mode)}
                className={cx('rounded-lg px-2.5 py-1.5 text-sm font-semibold transition', mode === m.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500')}
                data-testid={`mode-${m.id}`}
              >
                {m.label}
              </button>
            ),
          )}
        </div>
      </div>
      {mode === '2d' || rooms.length === 0 ? (
        <FloorPlan2D home={home} rooms={rooms} units={home.units} selectedId={openId} onRoomClick={(r) => setOpenId(r.id)} />
      ) : (
        <Suspense fallback={<div className="aspect-[4/3] animate-pulse rounded-2xl bg-slate-200" />}>
          <FloorPlan3D home={home} floorId={floor.id} onSelectRoom={(id) => setOpenId(id)} />
        </Suspense>
      )}
      <div className="mt-3">
        <Legend />
      </div>
      {rooms.length > 0 && (
        <LinkButton to={tourLink} block variant="secondary" className="mt-3">
          <Footprints size={16} /> Walk through in the virtual tour
        </LinkButton>
      )}
      <p className="mt-4 flex gap-2 rounded-xl bg-slate-100 p-3 text-xs text-slate-600">
        <Info size={16} className="mt-px shrink-0" />
        <span>
          Drawn to scale from the sizes you measured and confirmed. Rooms you haven't measured are shown dashed at a typical size. Rooms are arranged
          automatically unless you set their position.
          {mode === '2d' ? ' Tap a room for details.' : ' Drag to rotate, pinch to zoom, two fingers to pan; tap a room for details.'}
        </span>
      </p>
      <RoomSheet home={home} room={home.rooms.find((r) => r.id === openId) ?? null} onClose={() => setOpenId(null)} />
    </>
  );
}
