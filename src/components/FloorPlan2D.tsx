import { layoutFloor } from '../lib/layout';
import { roomStatus } from '../lib/status';
import { toDisplay } from '../lib/util';
import type { Room, Units } from '../types';
import { STATUS_STYLE } from '../lib/statusStyle';

const PAD = 0.6;
const WALL = 0.1;

export function FloorPlan2D({ rooms, units, onRoomClick, compact }: { rooms: Room[]; units: Units; onRoomClick?: (room: Room) => void; compact?: boolean }) {
  const layout = layoutFloor(rooms);
  if (layout.rooms.length === 0) {
    return (
      <div className="flex aspect-[4/3] items-center justify-center rounded-2xl border-2 border-dashed border-slate-200 text-sm text-slate-400">
        No rooms on this floor yet
      </div>
    );
  }

  const vbW = layout.width + PAD * 2;
  const vbH = layout.depth + PAD * 2;
  // Text sizes are in metres (the viewBox unit), scaled to the plan so labels stay legible.
  const base = Math.max(0.28, Math.min(0.42, Math.max(vbW, vbH) / 28));

  return (
    <svg
      viewBox={`${-PAD} ${-PAD} ${vbW} ${vbH}`}
      className="w-full rounded-2xl bg-white ring-1 ring-slate-200"
      style={{ maxHeight: compact ? 220 : 480 }}
      role="img"
      aria-label={layout.rooms.some((p) => p.outline) ? 'Photogrammetry floor plan' : 'Schematic floor plan'}
    >
      <defs>
        <pattern id="grid" width="1" height="1" patternUnits="userSpaceOnUse">
          <path d="M 1 0 L 0 0 0 1" fill="none" stroke="#f1f5f9" strokeWidth="0.02" />
        </pattern>
      </defs>
      <rect x={-PAD} y={-PAD} width={vbW} height={vbH} fill="url(#grid)" />
      {layout.rooms.map((p) => {
        const status = roomStatus(p.room).status;
        const style = STATUS_STYLE[status];
        const small = Math.min(p.w, p.d) < 2;
        const dims = `${toDisplay(p.w, units).toFixed(1)} × ${toDisplay(p.d, units).toFixed(1)}${units === 'ft' ? ' ft' : ' m'}`;
        return (
          <g
            key={p.room.id}
            onClick={() => onRoomClick?.(p.room)}
            className={onRoomClick ? 'cursor-pointer' : undefined}
            role={onRoomClick ? 'button' : undefined}
            aria-label={`${p.room.name}, ${status.replace('_', ' ')}`}
          >
            {p.outline ? <polygon points={p.outline.map(([x, y]) => `${x},${y}`).join(' ')}
              fill={style.fill} stroke="#334155" strokeWidth={WALL} className="transition-opacity hover:opacity-80" /> : <rect
              x={p.x + WALL / 2}
              y={p.y + WALL / 2}
              width={p.w - WALL}
              height={p.d - WALL}
              fill={style.fill}
              stroke="#334155"
              strokeWidth={WALL}
              className="transition-opacity hover:opacity-80"
            />}
            <text
              x={p.x + p.w / 2}
              y={p.y + p.d / 2 - (small ? 0 : base * 0.35)}
              textAnchor="middle"
              dominantBaseline="middle"
              fontSize={small ? base * 0.8 : base}
              fontWeight={600}
              fill="#0f172a"
            >
              {p.room.name}
            </text>
            {!small && (
              <text x={p.x + p.w / 2} y={p.y + p.d / 2 + base * 0.85} textAnchor="middle" dominantBaseline="middle" fontSize={base * 0.75} fill="#64748b">
                {p.outline ? 'photo outline' : p.estimated ? 'typical size' : dims}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
