import { bounds, layoutRooms, roomPolygon } from '../home/geometry';
import { buildFloor3D } from '../home/geometry3d';
import { toGeoRooms } from '../lib/geometry';
import { roomStatus } from '../lib/status';
import { STATUS_STYLE } from '../lib/statusStyle';
import { toDisplay } from '../lib/util';
import type { Home, Room, Units } from '../types';

const PAD = 0.6;
const WALL = 0.1;

/**
 * To-scale floor plan (metres) from the rooms' user-confirmed dimensions and
 * saved positions, shared with the 3D views. Rooms without confirmed
 * dimensions are drawn at a typical size, dashed, and labelled.
 */
export function FloorPlan2D({
  home,
  rooms,
  units,
  onRoomClick,
  selectedId,
  compact,
}: {
  home: Home;
  rooms: Room[];
  units: Units;
  onRoomClick?: (room: Room) => void;
  selectedId?: string | null;
  compact?: boolean;
}) {
  if (rooms.length === 0) {
    return (
      <div className="flex aspect-[4/3] items-center justify-center rounded-2xl border-2 border-dashed border-slate-200 text-sm text-slate-400">
        No rooms on this floor yet
      </div>
    );
  }
  const geo = toGeoRooms(home, rooms);
  const pos = layoutRooms(geo);
  const r3 = buildFloor3D(geo);
  let maxX = 0, maxY = 0;
  for (const g of geo) {
    const p = pos.get(g.id)!, b = bounds(g.dims);
    maxX = Math.max(maxX, (p.x + b.w) / 1000);
    maxY = Math.max(maxY, (p.y + b.h) / 1000);
  }
  const vbW = maxX + PAD * 2;
  const vbH = maxY + PAD * 2 + 0.5;
  const base = Math.max(0.24, Math.min(0.4, Math.max(vbW, vbH) / 28));
  const fmt = (m: number) => toDisplay(m, units).toFixed(2);
  const unit = units === 'ft' ? 'ft' : 'm';

  return (
    <svg
      viewBox={`${-PAD} ${-PAD} ${vbW} ${vbH}`}
      className="w-full rounded-2xl bg-white ring-1 ring-slate-200"
      style={{ maxHeight: compact ? 220 : 480 }}
      role="img"
      aria-label="Floor plan"
      data-testid="floorplan"
    >
      <defs>
        <pattern id="grid" width="1" height="1" patternUnits="userSpaceOnUse">
          <path d="M 1 0 L 0 0 0 1" fill="none" stroke="#f1f5f9" strokeWidth="0.02" />
        </pattern>
        <pattern id="est" width="0.3" height="0.3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="0.3" height="0.3" fill="#f8fafc" />
          <line x1="0" y1="0" x2="0" y2="0.3" stroke="#e2e8f0" strokeWidth="0.08" />
        </pattern>
      </defs>
      <rect x={-PAD} y={-PAD} width={vbW} height={vbH} fill="url(#grid)" />
      {rooms.map((room, i) => {
        const g = geo[i];
        const o = pos.get(g.id)!;
        const poly = roomPolygon(g.dims).map((p) => ({ x: (p.x + o.x) / 1000, y: (p.y + o.y) / 1000 }));
        const b = bounds(g.dims);
        const cx = o.x / 1000 + b.w / 2000, cy = o.y / 1000 + b.h / 2000;
        const status = roomStatus(room).status;
        const style = STATUS_STYLE[status];
        const confirmed = !!room.dimensions;
        const small = Math.min(b.w, b.h) / 1000 < 2;
        const sel = selectedId === room.id;
        return (
          <g
            key={room.id}
            onClick={() => onRoomClick?.(room)}
            className={onRoomClick ? 'cursor-pointer' : undefined}
            role={onRoomClick ? 'button' : undefined}
            aria-label={`${room.name}, ${status.replace('_', ' ')}`}
            data-testid="plan-room"
            data-verified={confirmed}
          >
            <polygon
              points={poly.map((p) => `${p.x},${p.y}`).join(' ')}
              fill={confirmed ? style.fill : 'url(#est)'}
              stroke={sel ? '#2563eb' : confirmed ? '#334155' : '#94a3b8'}
              strokeWidth={sel ? WALL * 1.6 : WALL}
              strokeDasharray={confirmed ? undefined : '0.25 0.15'}
              strokeLinejoin="miter"
              className="transition-opacity hover:opacity-80"
            />
            <text x={cx} y={cy - (small ? 0 : base * 0.35)} textAnchor="middle" dominantBaseline="middle" fontSize={small ? base * 0.8 : base} fontWeight={600} fill="#0f172a">
              {room.name}
            </text>
            {!small && (
              <text x={cx} y={cy + base * 0.85} textAnchor="middle" dominantBaseline="middle" fontSize={base * 0.72} fill={confirmed ? '#64748b' : '#b45309'}>
                {confirmed ? `${fmt(room.dimensions!.length)} × ${fmt(room.dimensions!.width)} ${unit}` : 'typical size · not measured'}
              </text>
            )}
          </g>
        );
      })}
      {/* Door and window openings from the shared geometry. */}
      {r3.flatMap((r) =>
        r.edges.flatMap((e) =>
          e.openings.map((op) => {
            const tx = (e.b.x - e.a.x) / e.length, ty = (e.b.y - e.a.y) / e.length;
            return (
              <g key={`${r.room.id}-${op.id}`} data-testid={op.kind === 'door' ? 'plan-door' : 'plan-window'}>
                <line x1={e.a.x + tx * op.u0} y1={e.a.y + ty * op.u0} x2={e.a.x + tx * op.u1} y2={e.a.y + ty * op.u1} stroke="#ffffff" strokeWidth={WALL * 1.3} />
                <line
                  x1={e.a.x + tx * op.u0}
                  y1={e.a.y + ty * op.u0}
                  x2={e.a.x + tx * op.u1}
                  y2={e.a.y + ty * op.u1}
                  stroke={op.kind === 'door' ? '#059669' : '#38bdf8'}
                  strokeWidth={op.kind === 'door' ? 0.035 : 0.05}
                />
              </g>
            );
          }),
        ),
      )}
      <g transform={`translate(0 ${maxY + 0.35})`}>
        <rect x={0} y={0} width={1} height={0.06} fill="#0f172a" />
        <text x={1.1} y={0.06} fontSize={base * 0.6} fill="#64748b">
          1 m · to scale
        </text>
      </g>
    </svg>
  );
}
