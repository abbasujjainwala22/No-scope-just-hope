import { Check, DoorOpen, Loader2, RectangleHorizontal, Wand2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPE } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Button, Card, Chip, Field, inputClass, Screen, SectionTitle } from '../components/ui';
import { buildFloor3D } from '../home/geometry3d';
import type { Doorway, ExtractedFrame, NPoint, SurfaceAssignment, SurfaceId, WallExtent, WindowSpec } from '../home/types';
import { FULL_EXTENT, WALL_NAME, extentMetres, wallSurfaces } from '../home/walls';
import { recordingKey, toGeoRoom } from '../lib/geometry';
import { deleteFrames, listRoomFrames, putFrames } from '../lib/storage/frames';
import { cx, uid } from '../lib/util';
import { frameToWall, isConvexQuad, rectToWallOpening } from '../tour/homography';
import { rectifyAvailable, rectifyWall } from '../tour/rectify';
import { useHome, useStore } from '../store';
import { SURFACE_LABEL } from './RoomPhotos';

type Quad = [NPoint, NPoint, NPoint, NPoint];
const DEFAULT_QUAD: Quad = [
  { x: 0.15, y: 0.85 },
  { x: 0.85, y: 0.85 },
  { x: 0.85, y: 0.15 },
  { x: 0.15, y: 0.15 },
];
const CORNER_LABEL = ['Bottom-left', 'Bottom-right', 'Top-right', 'Top-left'];

/**
 * Assign a real video frame to one surface. For walls: mark the four corners
 * of the visible wall area, say which part of the wall it is, preview the
 * perspective-corrected image (OpenCV warpPerspective), and mark doors or
 * windows on the frame. Openings are mapped to wall positions through the
 * homography defined by your corner marks: approximate, editable.
 */
export function WallEditor() {
  const { homeId, roomId, surface } = useParams();
  const home = useHome(homeId);
  const { loading, updateRoom } = useStore();
  const navigate = useNavigate();
  const room = home?.rooms.find((r) => r.id === roomId);
  const sid = surface as SurfaceId;
  const wall = /^wall-[1-4]$/.test(sid ?? '') ? (Number(sid.slice(5)) as 1 | 2 | 3 | 4) : null;
  const existing = room?.surfaces?.[sid];
  const [frames, setFrames] = useState<ExtractedFrame[]>([]);
  const [frameId, setFrameId] = useState<string | null>(existing?.frameId ?? null);
  const [quad, setQuad] = useState<Quad>(existing?.corners ?? DEFAULT_QUAD);
  const [extent, setExtent] = useState<WallExtent>(existing?.extent ?? FULL_EXTENT);
  const [mode, setMode] = useState<SurfaceAssignment['mode']>(existing?.mode ?? 'panel');
  const [preview, setPreview] = useState<{ url: string; blob: Blob; w: number; h: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [cvOk, setCvOk] = useState<boolean | null>(null);
  const [draw, setDraw] = useState<'door' | 'window' | null>(null);
  const [rect, setRect] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    if (room) void listRoomFrames(room.id).then((fs) => setFrames(fs.filter((f) => f.kind !== 'rectified')));
  }, [room?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const m = new Map(frames.map((f) => [f.id, URL.createObjectURL(f.blob)]));
    setThumbs(m);
    return () => m.forEach((u) => URL.revokeObjectURL(u));
  }, [frames]);
  const frame = frames.find((f) => f.id === frameId) ?? null;
  useEffect(() => {
    if (!frame) return setFrameUrl(null);
    const u = URL.createObjectURL(frame.blob);
    setFrameUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [frame]);
  useEffect(() => {
    if (wall) void rectifyAvailable().then(setCvOk);
  }, [wall]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );

  const ws = useMemo(() => (home && room && wall ? wallSurfaces(buildFloor3D([toGeoRoom(home.id, room)])[0]).find((w) => w.wall === wall) : undefined), [home, room, wall]);
  if (loading) return null;
  if (!home || !room || !sid) return <Navigate to="/" replace />;
  const back = `/home/${home.id}/room/${room.id}/photos`;
  const L = ws?.lengthM ?? 3, H = ws?.heightM ?? 2.5;
  const ex = extentMetres(extent, L, H);
  const aspect = (ex.u1 - ex.u0) / Math.max(0.01, ex.v1 - ex.v0);
  const quadOk = isConvexQuad(quad);
  const key = recordingKey(room);
  const ordered = [...frames].sort((a, b) => Number(b.recordingId === key) - Number(a.recordingId === key) || Number(b.selected) - Number(a.selected) || a.timeSec - b.timeSec);

  const runPreview = async () => {
    if (!frame || !wall) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await rectifyWall(frame.blob, quad, aspect);
      if (!r) {
        setMsg('Perspective correction is not available in this browser; the original photo will be shown as a correctly proportioned panel.');
        setPreview(null);
      } else setPreview({ url: URL.createObjectURL(r.blob), blob: r.blob, w: r.width, h: r.height });
    } catch (e) {
      setMsg(`Correction failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!frame) return;
    setBusy(true);
    setMsg(null);
    try {
      let rectifiedId: string | undefined;
      if (wall && quadOk) {
        const r = preview ?? (await rectifyWall(frame.blob, quad, aspect).then((x) => x && { url: '', blob: x.blob, w: x.width, h: x.height }));
        if (r) {
          rectifiedId = uid();
          await putFrames([
            {
              id: rectifiedId,
              kind: 'rectified',
              sourceFrameId: frame.id,
              homeId: home.id,
              floorId: room.floorId,
              roomId: room.id,
              recordingId: frame.recordingId,
              timeSec: frame.timeSec,
              width: r.w,
              height: r.h,
              blob: r.blob,
              sizeBytes: r.blob.size,
              sharpness: frame.sharpness,
              selected: true,
              createdAt: Date.now(),
            },
          ]);
        }
      }
      if (existing?.rectifiedId && existing.rectifiedId !== rectifiedId) await deleteFrames([existing.rectifiedId]).catch(() => {});
      const a: SurfaceAssignment = {
        frameId: frame.id,
        mode: rectifiedId ? 'texture' : mode,
        assignedAt: Date.now(),
        via: existing?.frameId === frame.id ? existing.via : 'manual',
        ...(wall ? { corners: quad, extent } : {}),
        ...(rectifiedId ? { rectifiedId } : {}),
      };
      updateRoom(home.id, room.id, { surfaces: { ...(room.surfaces ?? {}), [sid]: a } });
      if (!frame.selected) await putFrames([{ ...frame, selected: true }]);
      navigate(back);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Opening drafted from a rectangle drawn on the frame.
  const draft = (() => {
    if (!rect || !draw || !quadOk || !wall) return null;
    try {
      const o = rectToWallOpening(frameToWall(quad, ex), rect);
      const u0 = Math.max(0, o.u0), u1 = Math.min(L, o.u1), v0 = Math.max(0, o.v0), v1 = Math.min(H, o.v1);
      if (u1 - u0 < 0.1 || v1 - v0 < 0.1) return null;
      return { offsetMm: Math.round(((u0 + u1) / 2) * 1000), widthMm: Math.round((u1 - u0) * 1000), heightMm: Math.round((v1 - v0) * 1000), sillMm: Math.round(v0 * 1000) };
    } catch {
      return null;
    }
  })();

  return (
    <Screen title={wall ? WALL_NAME[wall] : SURFACE_LABEL[sid]} subtitle={`${room.name} · ${wall ? `Wall ${wall}, ${L.toFixed(2)} × ${H.toFixed(2)} m` : 'surface photo'}`} back={back}>
      <SectionTitle>1 · Pick a frame from the video</SectionTitle>
      {frames.length === 0 ? (
        <Card className="text-sm text-slate-500">No frames yet. Extract photos from the walkthrough first.</Card>
      ) : (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" data-testid="we-frames">
          {ordered.map((f) => (
            <button
              key={f.id}
              onClick={() => {
                setFrameId(f.id);
                setPreview(null);
                setRect(null);
              }}
              className={cx('relative h-16 w-24 shrink-0 overflow-hidden rounded-lg ring-2', f.id === frameId ? 'ring-blue-600' : 'ring-transparent', f.recordingId !== key && 'opacity-60')}
              data-testid="we-frame"
            >
              {thumbs.get(f.id) && <img src={thumbs.get(f.id)} alt="" className="h-full w-full object-cover" />}
              <span className="absolute bottom-0.5 left-0.5 rounded bg-black/60 px-1 text-[9px] text-white">{f.timeSec.toFixed(1)} s</span>
            </button>
          ))}
        </div>
      )}

      {frame && frameUrl && (
        <>
          <SectionTitle>{wall ? '2 · Mark the corners of the visible wall' : '2 · Check the photo'}</SectionTitle>
          {wall && <p className="-mt-1 mb-2 text-xs text-slate-500">Drag the four dots onto the corners of the wall area you can see (as if facing it from inside the room).</p>}
          <QuadEditor
            url={frameUrl}
            aspect={frame.width / frame.height}
            quad={wall ? quad : null}
            onQuad={(q) => {
              setQuad(q);
              setPreview(null);
            }}
            draw={draw}
            rect={rect}
            onRect={setRect}
          />
          <p className="mt-1 text-[11px] text-slate-500">
            Frame at {frame.timeSec.toFixed(1)} s of recording {frame.recordingId.slice(0, 8)} · {frame.width}×{frame.height}
          </p>
          {wall && !quadOk && <p className="mt-1 text-xs text-red-700">The four corners must form a convex shape in order bottom-left, bottom-right, top-right, top-left.</p>}

          {wall && (
            <>
              <SectionTitle>3 · Which part of the wall is that?</SectionTitle>
              <Card className="space-y-3">
                <p className="text-xs text-slate-500">If the photo doesn't show the whole wall, say which part it covers. The rest stays marked as not captured.</p>
                <div className="grid grid-cols-2 gap-3">
                  {(
                    [
                      ['u0', 'From (along wall)', L],
                      ['u1', 'To (along wall)', L],
                      ['v0', 'Bottom (height)', H],
                      ['v1', 'Top (height)', H],
                    ] as const
                  ).map(([k, label, total]) => (
                    <Field key={k} label={`${label} · ${(extent[k] * total).toFixed(2)} m`}>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={Math.round(extent[k] * 100)}
                        onChange={(e) => {
                          const v = Number(e.target.value) / 100;
                          const next = { ...extent, [k]: v };
                          if (next.u1 - next.u0 >= 0.05 && next.v1 - next.v0 >= 0.05) {
                            setExtent(next);
                            setPreview(null);
                          }
                        }}
                        className="w-full"
                        data-testid={`we-extent-${k}`}
                      />
                    </Field>
                  ))}
                </div>
              </Card>

              <SectionTitle>4 · Preview</SectionTitle>
              <Card>
                {cvOk === false && <p className="text-xs text-amber-800">Perspective correction isn't available here; the original photo will be used as a correctly proportioned panel.</p>}
                <Button block variant="secondary" disabled={!quadOk || busy || cvOk === false} onClick={() => void runPreview()} data-testid="we-preview">
                  {busy ? <Loader2 size={16} className="animate-spin" /> : <Wand2 size={16} />} Straighten wall image
                </Button>
                {preview && (
                  <figure className="mt-3">
                    <img src={preview.url} alt="Perspective-corrected wall" className="w-full rounded-xl ring-1 ring-slate-200" data-testid="we-rectified" />
                    <figcaption className="mt-1 text-[11px] text-slate-500">
                      {preview.w}×{preview.h} px for {(ex.u1 - ex.u0).toFixed(2)} × {(ex.v1 - ex.v0).toFixed(2)} m of wall · corrected from your marks, not measured
                    </figcaption>
                  </figure>
                )}
              </Card>

              <SectionTitle>5 · Mark doors and windows (optional)</SectionTitle>
              <Card className="space-y-3">
                <div className="flex gap-2">
                  <Chip active={draw === 'door'} onClick={() => (setDraw(draw === 'door' ? null : 'door'), setRect(null))}>
                    <span className="flex items-center gap-1">
                      <DoorOpen size={14} /> Door
                    </span>
                  </Chip>
                  <Chip active={draw === 'window'} onClick={() => (setDraw(draw === 'window' ? null : 'window'), setRect(null))}>
                    <span className="flex items-center gap-1">
                      <RectangleHorizontal size={14} /> Window
                    </span>
                  </Chip>
                </div>
                {draw && <p className="text-xs text-slate-500">Drag a box around the {draw} on the photo above.</p>}
                {draft && (
                  <OpeningDraft
                    key={`${draft.offsetMm}-${draft.widthMm}-${draft.heightMm}-${draft.sillMm}`}
                    kind={draw!}
                    draft={draft}
                    otherRooms={home.rooms.filter((r) => r.id !== room.id).map((r) => ({ id: r.id, name: r.name }))}
                    onAdd={(o) => {
                      const source = { frameId: frame.id, recordingId: frame.recordingId, timeSec: frame.timeSec, rect: rect! };
                      if (draw === 'door') {
                        const d: Doorway = { id: uid(), wall, offsetMm: o.offsetMm, widthMm: o.widthMm, heightMm: o.heightMm, toRoomId: o.toRoomId ?? null, source };
                        updateRoom(home.id, room.id, { doorways: [...(room.doorways ?? []), d] });
                      } else {
                        const w: WindowSpec = { id: uid(), wall, offsetMm: o.offsetMm, widthMm: o.widthMm, heightMm: o.heightMm, sillMm: o.sillMm, source };
                        updateRoom(home.id, room.id, { windows: [...(room.windows ?? []), w] });
                      }
                      setMsg(`${draw === 'door' ? 'Door' : 'Window'} added to ${WALL_NAME[wall]}.`);
                      setRect(null);
                      setDraw(null);
                    }}
                  />
                )}
                <p className="text-xs text-slate-500">
                  Already on this wall: {(room.doorways ?? []).filter((d) => d.wall === wall).length} door(s), {(room.windows ?? []).filter((w) => w.wall === wall).length} window(s).
                </p>
              </Card>
            </>
          )}
          {!wall && (
            <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
              {(['panel', 'texture'] as const).map((m) => (
                <button key={m} onClick={() => setMode(m)} className={cx('rounded-lg py-2 text-xs font-semibold', mode === m ? 'bg-white shadow-sm' : 'text-slate-500')}>
                  {m === 'panel' ? 'Photo panel' : 'Flat on surface'}
                </button>
              ))}
            </div>
          )}
          {msg && (
            <p className="mt-3 text-xs text-slate-600" data-testid="we-msg">
              {msg}
            </p>
          )}
          <Button block className="mt-4" disabled={busy || (!!wall && !quadOk)} onClick={() => void save()} data-testid="we-save">
            <Check size={16} /> Save {wall ? WALL_NAME[wall].toLowerCase() : SURFACE_LABEL[sid].toLowerCase()} photo
          </Button>
        </>
      )}
    </Screen>
  );
}

function OpeningDraft({
  kind,
  draft,
  otherRooms,
  onAdd,
}: {
  kind: 'door' | 'window';
  draft: { offsetMm: number; widthMm: number; heightMm: number; sillMm: number };
  otherRooms: { id: string; name: string }[];
  onAdd: (o: { offsetMm: number; widthMm: number; heightMm: number; sillMm: number; toRoomId?: string | null }) => void;
}) {
  const [v, setV] = useState({ ...draft, sillMm: kind === 'door' ? 0 : draft.sillMm });
  const [to, setTo] = useState('');
  const n = (k: keyof typeof v) => (
    <Field label={`${{ offsetMm: 'Centre along wall', widthMm: 'Width', heightMm: 'Height', sillMm: 'Sill height' }[k]} (mm)`}>
      <input className={inputClass} type="number" value={v[k]} onChange={(e) => setV({ ...v, [k]: Math.max(0, Number(e.target.value) || 0) })} data-testid={`we-op-${k}`} />
    </Field>
  );
  return (
    <div className="space-y-2 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200" data-testid="we-opening">
      <p className="text-xs text-slate-600">Estimated from your box and corner marks. Check and correct if needed.</p>
      <div className="grid grid-cols-2 gap-2">
        {n('offsetMm')}
        {n('widthMm')}
        {n('heightMm')}
        {kind === 'window' && n('sillMm')}
      </div>
      {kind === 'door' && (
        <select className={`${inputClass} text-sm`} value={to} onChange={(e) => setTo(e.target.value)} aria-label="Leads to">
          <option value="">Leads to… (not linked)</option>
          {otherRooms.map((r) => (
            <option key={r.id} value={r.id}>
              → {r.name}
            </option>
          ))}
        </select>
      )}
      <Button block onClick={() => onAdd({ ...v, toRoomId: to || null })} data-testid="we-op-add">
        Add {kind}
      </Button>
    </div>
  );
}

/** Image with four draggable corner handles (normalised coordinates) and an optional rectangle-draw mode. */
function QuadEditor({
  url,
  aspect,
  quad,
  onQuad,
  draw,
  rect,
  onRect,
}: {
  url: string;
  aspect: number;
  quad: Quad | null;
  onQuad: (q: Quad) => void;
  draw: 'door' | 'window' | null;
  rect: { x0: number; y0: number; x1: number; y1: number } | null;
  onRect: (r: { x0: number; y0: number; x1: number; y1: number } | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: 'corner'; i: number } | { kind: 'rect'; x: number; y: number } | null>(null);
  const norm = (e: RPE) => {
    const r = box.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  };
  const down = (e: RPE, i: number | null) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    if (i !== null) drag.current = { kind: 'corner', i };
    else if (draw) {
      const p = norm(e);
      drag.current = { kind: 'rect', ...p };
      onRect({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
    }
  };
  const move = (e: RPE) => {
    const d = drag.current;
    if (!d) return;
    const p = norm(e);
    if (d.kind === 'corner' && quad) {
      const q = [...quad] as Quad;
      q[d.i] = p;
      onQuad(q);
    } else if (d.kind === 'rect') onRect({ x0: Math.min(d.x, p.x), y0: Math.min(d.y, p.y), x1: Math.max(d.x, p.x), y1: Math.max(d.y, p.y) });
  };
  const up = () => (drag.current = null);
  return (
    <div
      ref={box}
      className="relative w-full touch-none overflow-hidden rounded-xl bg-black select-none"
      style={{ aspectRatio: String(aspect) }}
      onPointerDown={(e) => down(e, null)}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      data-testid="we-quad"
    >
      <img src={url} alt="Selected video frame" className="pointer-events-none absolute inset-0 h-full w-full" draggable={false} />
      <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
        {quad && <polygon points={quad.map((p) => `${p.x},${p.y}`).join(' ')} fill="rgba(37,99,235,0.18)" stroke="#2563eb" strokeWidth={0.006} />}
        {rect && <rect x={rect.x0} y={rect.y0} width={rect.x1 - rect.x0} height={rect.y1 - rect.y0} fill="rgba(5,150,105,0.2)" stroke="#059669" strokeWidth={0.005} />}
      </svg>
      {quad &&
        quad.map((p, i) => (
          <button
            key={i}
            type="button"
            aria-label={CORNER_LABEL[i]}
            onPointerDown={(e) => {
              e.stopPropagation();
              down(e, i);
            }}
            className="absolute flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-blue-600 text-[10px] font-bold text-white shadow"
            style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
            data-testid={`we-corner-${i}`}
          >
            {['BL', 'BR', 'TR', 'TL'][i]}
          </button>
        ))}
    </div>
  );
}
