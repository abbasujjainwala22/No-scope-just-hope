import { bounds, dimsValid, layoutRooms, roomAreaM2, roomCoverage, roomPolygon } from '../../home/geometry';
import { buildFloor3D } from '../../home/geometry3d';
import type { Room } from '../../home/types';

const m = (mm: number) => (mm / 1000).toFixed(2);

/**
 * To-scale SVG floor plan. SVG user units are millimetres, so the drawing is
 * exactly proportional to the USER-CONFIRMED dimensions. Unconfirmed rooms are
 * drawn as dashed 3 m placeholders labelled UNVERIFIED. Wall strokes show
 * capture status: solid = captured, dashed orange = not captured, red = missing.
 */
export function FloorPlan({ rooms, title, onSelect }: { rooms: Room[]; title: string; onSelect?: (id: string) => void }) {
  if (!rooms.length) return <p className="muted">No rooms on this floor yet.</p>;
  const pos = layoutRooms(rooms);
  let maxX = 0, maxY = 0;
  for (const r of rooms) {
    const p = pos.get(r.id)!, b = bounds(r.dims);
    maxX = Math.max(maxX, p.x + b.w);
    maxY = Math.max(maxY, p.y + b.h);
  }
  const pad = 900;
  const vbW = maxX + pad * 2, vbH = maxY + pad * 2 + 600;
  const font = Math.max(180, Math.min(320, vbW / 40));
  return (
    <svg className="plan" viewBox={`${-pad} ${-pad} ${vbW} ${vbH}`} role="img" aria-label={`${title} floor plan`} data-testid="floorplan">
      <rect x={-pad} y={-pad} width={vbW} height={vbH} fill="#f8fafc" />
      {rooms.map((r) => {
        const o = pos.get(r.id)!;
        const poly = roomPolygon(r.dims).map((p) => ({ x: p.x + o.x, y: p.y + o.y }));
        const ok = r.dims.confirmed && dimsValid(r.dims);
        const cov = roomCoverage(r);
        const b = bounds(r.dims);
        const wallStatus = (i: number) => r.checkpoints.find((c) => c.id === `wall-${i + 1}`)?.status ?? 'pending';
        // Map the 4 logical walls onto polygon edges: top, right, bottom, left (L-shape: notch edges count as top/right).
        const edgeWall = (k: number) => {
          if (poly.length === 4) return k;
          return [0, 1, 0, 1, 2, 3][k];
        };
        return (
          <g key={r.id} onClick={() => onSelect?.(r.id)} style={{ cursor: onSelect ? 'pointer' : undefined }} data-testid="plan-room" data-verified={ok}>
            <polygon points={poly.map((p) => `${p.x},${p.y}`).join(' ')} fill={ok ? (cov.complete ? '#dcfce7' : '#e0f2fe') : 'url(#hatch)'} stroke="none" />
            {poly.map((p, k) => {
              const q = poly[(k + 1) % poly.length];
              const st = wallStatus(edgeWall(k));
              return (
                <line
                  key={k}
                  x1={p.x}
                  y1={p.y}
                  x2={q.x}
                  y2={q.y}
                  stroke={!ok ? '#94a3b8' : st === 'captured' ? '#0f172a' : st === 'missing' ? '#dc2626' : '#f97316'}
                  strokeWidth={ok ? 90 : 50}
                  strokeDasharray={!ok || st !== 'captured' ? '250 160' : undefined}
                  strokeLinecap="square"
                />
              );
            })}
            <text x={o.x + b.w / 2} y={o.y + b.h / 2 - font * 0.4} fontSize={font} textAnchor="middle" fontWeight={700} fill="#0f172a">
              {r.name}
            </text>
            <text x={o.x + b.w / 2} y={o.y + b.h / 2 + font * 0.9} fontSize={font * 0.75} textAnchor="middle" fill={ok ? '#334155' : '#b91c1c'}>
              {ok ? `${roomAreaM2(r)!.toFixed(2)} m² · ${Math.round(cov.fraction * 100)}% captured` : 'UNVERIFIED – dimensions not confirmed'}
            </text>
            {ok && (
              <>
                {/* Length annotation above, width annotation left. */}
                <line x1={o.x} y1={o.y - 300} x2={o.x + r.dims.lengthMm!} y2={o.y - 300} stroke="#475569" strokeWidth={20} />
                <line x1={o.x} y1={o.y - 380} x2={o.x} y2={o.y - 220} stroke="#475569" strokeWidth={20} />
                <line x1={o.x + r.dims.lengthMm!} y1={o.y - 380} x2={o.x + r.dims.lengthMm!} y2={o.y - 220} stroke="#475569" strokeWidth={20} />
                <text x={o.x + r.dims.lengthMm! / 2} y={o.y - 380} fontSize={font * 0.7} textAnchor="middle" fill="#334155">
                  {r.dims.lengthMm} mm ({m(r.dims.lengthMm!)} m)
                </text>
                <line x1={o.x - 300} y1={o.y} x2={o.x - 300} y2={o.y + r.dims.widthMm!} stroke="#475569" strokeWidth={20} />
                <text
                  x={o.x - 380}
                  y={o.y + r.dims.widthMm! / 2}
                  fontSize={font * 0.7}
                  textAnchor="middle"
                  fill="#334155"
                  transform={`rotate(-90 ${o.x - 380} ${o.y + r.dims.widthMm! / 2})`}
                >
                  {r.dims.widthMm} mm ({m(r.dims.widthMm!)} m)
                </text>
              </>
            )}
          </g>
        );
      })}
      {/* Openings from the shared 3D geometry (same layout): doors white gap + green tick, windows blue. */}
      {buildFloor3D(rooms).flatMap((r) =>
        r.edges.flatMap((e) =>
          e.openings.map((o) => {
            const tx = (e.b.x - e.a.x) / e.length, ty = (e.b.y - e.a.y) / e.length;
            const p0 = { x: (e.a.x + tx * o.u0) * 1000, y: (e.a.y + ty * o.u0) * 1000 };
            const p1 = { x: (e.a.x + tx * o.u1) * 1000, y: (e.a.y + ty * o.u1) * 1000 };
            return (
              <g key={`${r.room.id}-${o.id}`} data-testid={o.kind === 'door' ? 'plan-door' : 'plan-window'}>
                <line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke="#f8fafc" strokeWidth={110} />
                <line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke={o.kind === 'door' ? '#16a34a' : '#38bdf8'} strokeWidth={o.kind === 'door' ? 30 : 45} />
              </g>
            );
          }),
        ),
      )}
      <defs>
        <pattern id="hatch" width="300" height="300" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="300" height="300" fill="#f1f5f9" />
          <line x1="0" y1="0" x2="0" y2="300" stroke="#cbd5e1" strokeWidth="80" />
        </pattern>
      </defs>
      {/* 1 m scale bar */}
      <g transform={`translate(0 ${maxY + 500})`}>
        <rect x={0} y={0} width={1000} height={80} fill="#0f172a" />
        <text x={1100} y={80} fontSize={font * 0.7} fill="#0f172a">
          1 m · to scale · dimensions USER-CONFIRMED
        </text>
      </g>
    </svg>
  );
}
