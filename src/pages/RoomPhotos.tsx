import { Check, Film, ImageOff, Loader2, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { Button, Card, LinkButton, Screen, SectionTitle } from '../components/ui';
import { SURFACES, type ExtractedFrame, type SurfaceAssignment, type SurfaceId } from '../home/types';
import { captureLink } from '../lib/assessment';
import { recordingKey } from '../lib/geometry';
import { deleteFrames, listRoomFrames, putFrames } from '../lib/storage/frames';
import { ensureRecording } from '../lib/storage/recordings';
import { cx, uid } from '../lib/util';
import { extractFrames } from '../tour/frameExtract';
import { useHome, useStore } from '../store';
import type { Room } from '../types';

export const SURFACE_LABEL: Record<SurfaceId, string> = {
  'wall-1': 'Front wall (1)',
  'wall-2': 'Right wall (2)',
  'wall-3': 'Back wall (3)',
  'wall-4': 'Left wall (4)',
  entrance: 'Entrance',
  floor: 'Floor',
  ceiling: 'Ceiling',
};
const CHECKPOINT_SURFACE: Record<string, SurfaceId> = { 'Wall 1': 'wall-1', 'Wall 2': 'wall-2', 'Wall 3': 'wall-3', 'Wall 4': 'wall-4', Floor: 'floor', Ceiling: 'ceiling' };

/**
 * The frame you were filming when you tapped a checkpoint during recording is
 * suggested for that surface. Only a suggestion: you confirm or pick another.
 */
export function suggestions(room: Room, frames: Pick<ExtractedFrame, 'id' | 'recordingId' | 'timeSec'>[]): Map<SurfaceId, { frameId: string; atSec: number }> {
  const out = new Map<SurfaceId, { frameId: string; atSec: number }>();
  const key = recordingKey(room);
  const times = room.capture?.checkpointTimes ?? {};
  for (const [cp, at] of Object.entries(times)) {
    const sid = CHECKPOINT_SURFACE[cp];
    if (!sid) continue;
    let best: { id: string; d: number } | null = null;
    for (const f of frames) if (f.recordingId === key && (!best || Math.abs(f.timeSec - at) < best.d)) best = { id: f.id, d: Math.abs(f.timeSec - at) };
    if (best && best.d <= 3) out.set(sid, { frameId: best.id, atSec: at });
  }
  return out;
}

function useUrls(frames: ExtractedFrame[]) {
  const [urls, setUrls] = useState(new Map<string, string>());
  useEffect(() => {
    const m = new Map(frames.map((f) => [f.id, URL.createObjectURL(f.blob)]));
    setUrls(m);
    return () => m.forEach((u) => URL.revokeObjectURL(u));
  }, [frames]);
  return urls;
}

export function RoomPhotos() {
  const { homeId, roomId } = useParams();
  const home = useHome(homeId);
  const { loading, updateRoom } = useStore();
  const room = home?.rooms.find((r) => r.id === roomId);
  const [frames, setFrames] = useState<ExtractedFrame[]>([]);
  const [interval, setIntervalSec] = useState(1.5);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [picking, setPicking] = useState<SurfaceId | null>(null);
  const [storage, setStorage] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const urls = useUrls(frames);

  // Video stills only; rectified wall images are derived data shown in the wall editor.
  const loadFrames = (id: string) => listRoomFrames(id).then((fs) => fs.filter((f) => f.kind !== 'rectified'));
  useEffect(() => {
    if (room) void loadFrames(room.id).then(setFrames);
  }, [room?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) => e.quota && setStorage(`${((e.usage ?? 0) / 1e6).toFixed(0)} MB of ~${(e.quota / 1e6).toFixed(0)} MB used on this device`));
  }, [frames.length]);
  useEffect(() => () => abort.current?.abort(), []);
  const sugg = useMemo(() => (room ? suggestions(room, frames) : new Map()), [room, frames]);

  if (loading) return null;
  if (!home || !room) return <Navigate to={home ? `/home/${home.id}/rooms` : '/'} replace />;
  const key = recordingKey(room);
  const current = frames.filter((f) => f.recordingId === key);
  const older = frames.filter((f) => f.recordingId !== key);
  const byId = new Map(frames.map((f) => [f.id, f]));
  const assigned = new Set(Object.values(room.surfaces ?? {}).map((a) => a?.frameId));

  const run = async () => {
    setMsg(null);
    const rec = await ensureRecording(home.id, room).catch(() => undefined);
    const blob = rec?.blob;
    if (!blob || !key || rec.id !== key) return setMsg('No walkthrough video is stored on this device for this room.');
    abort.current = new AbortController();
    setProgress({ done: 0, total: 1 });
    try {
      void navigator.storage?.persist?.();
      const res = await extractFrames(blob, { intervalSec: interval, signal: abort.current.signal, onProgress: (done, total) => setProgress({ done, total }) });
      const have = new Set(current.map((f) => f.timeSec.toFixed(1)));
      const t = Date.now();
      const fresh: ExtractedFrame[] = res.frames
        .filter((f) => !have.has(f.timeSec.toFixed(1)))
        .map((f) => ({ id: uid(), homeId: home.id, floorId: room.floorId, roomId: room.id, recordingId: key, timeSec: f.timeSec, width: f.width, height: f.height, blob: f.blob, sizeBytes: f.blob.size, sharpness: f.sharpness, selected: false, createdAt: t }));
      await putFrames(fresh);
      setFrames(await loadFrames(room.id));
      setMsg(`Extracted ${fresh.length} frames from ${res.durationSec.toFixed(1)} s of video · ${res.duplicatesDropped} near-duplicates skipped · ${(fresh.reduce((s, f) => s + f.sizeBytes, 0) / 1024).toFixed(0)} KB`);
    } catch (e) {
      const err = e as Error;
      setMsg(err.name === 'AbortError' ? 'Extraction cancelled.' : err.name === 'QuotaExceededError' ? 'This device is out of storage. Delete unused frames or videos.' : `Couldn't extract frames: ${err.message}`);
    } finally {
      setProgress(null);
      abort.current = null;
    }
  };

  const toggleKeep = async (f: ExtractedFrame) => {
    const next = { ...f, selected: !f.selected };
    await putFrames([next]);
    setFrames((fs) => fs.map((x) => (x.id === f.id ? next : x)));
  };
  const assign = (sid: SurfaceId, frameId: string | null, via: SurfaceAssignment['via'] = 'manual') => {
    const surfaces = { ...(room.surfaces ?? {}) };
    const prev = surfaces[sid];
    // A different frame invalidates corner marks and the corrected image made from the old one.
    if (prev?.rectifiedId && prev.frameId !== frameId) void deleteFrames([prev.rectifiedId]).catch(() => {});
    if (frameId) surfaces[sid] = prev?.frameId === frameId ? prev : { frameId, mode: 'panel', assignedAt: Date.now(), via };
    else delete surfaces[sid];
    updateRoom(home.id, room.id, { surfaces });
    const f = frameId && byId.get(frameId);
    if (f && !f.selected) void toggleKeep(f);
    setPicking(null);
  };
  const setMode = (sid: SurfaceId, mode: SurfaceAssignment['mode']) => {
    const cur = room.surfaces?.[sid];
    if (cur) updateRoom(home.id, room.id, { surfaces: { ...room.surfaces, [sid]: { ...cur, mode } } });
  };
  const prune = async () => {
    const ids = frames.filter((f) => !f.selected && !assigned.has(f.id)).map((f) => f.id);
    if (!ids.length || !confirm(`Delete ${ids.length} frames you didn't keep?`)) return;
    await deleteFrames(ids);
    setFrames(await loadFrames(room.id));
  };
  const pickList = frames.filter((f) => f.selected).length ? frames.filter((f) => f.selected) : frames;

  return (
    <Screen title="Tour photos" subtitle={room.name} back={`/home/${home.id}/rooms?floor=${room.floorId}`}>
      <Card>
        <div className="flex items-start gap-3">
          <span className="rounded-xl bg-slate-100 p-2 text-slate-700">
            <Film size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">Photos from your walkthrough</p>
            <p className="text-xs text-slate-500">
              Stills are taken from this room's video on your device and never uploaded. They show up on the walls in the virtual tour; they don't measure
              anything.
            </p>
          </div>
        </div>
        {!room.capture?.hasVideo ? (
          <LinkButton to={captureLink(home.id, room.id, 'tips')} block className="mt-3">
            Record a walkthrough first
          </LinkButton>
        ) : progress ? (
          <div className="mt-3 flex items-center gap-3">
            <Loader2 size={18} className="animate-spin text-slate-500" />
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200">
              <div className="h-full bg-slate-900 transition-all" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
            </div>
            <span className="text-xs tabular-nums text-slate-500" data-testid="fs-progress">
              {progress.done}/{progress.total}
            </span>
            <Button variant="ghost" className="px-2 py-1.5" onClick={() => abort.current?.abort()} data-testid="fs-cancel">
              <X size={16} /> Cancel
            </Button>
          </div>
        ) : (
          <div className="mt-3 flex items-center gap-2">
            <select className="rounded-xl bg-white px-3 py-3 text-sm ring-1 ring-slate-200" value={interval} onChange={(e) => setIntervalSec(Number(e.target.value))} aria-label="Frame interval">
              <option value={1}>Every 1 s</option>
              <option value={1.5}>Every 1.5 s</option>
              <option value={2}>Every 2 s</option>
            </select>
            <Button className="flex-1" onClick={() => void run()} data-testid="fs-extract">
              {current.length ? 'Extract again' : 'Extract photos from video'}
            </Button>
          </div>
        )}
        {msg && (
          <p className="mt-2 text-xs text-slate-600" data-testid="fs-msg">
            {msg}
          </p>
        )}
      </Card>

      {frames.length > 0 && (
        <>
          <SectionTitle
            right={
              <button onClick={() => void prune()} className="flex items-center gap-1 text-xs text-slate-500 hover:text-red-600">
                <Trash2 size={13} /> Delete unkept
              </button>
            }
          >
            Frames · tap to keep ({frames.filter((f) => f.selected).length}/{frames.length})
          </SectionTitle>
          <div className="grid grid-cols-3 gap-2" data-testid="fs-frames">
            {[...current, ...older].map((f) => (
              <button
                key={f.id}
                onClick={() => void toggleKeep(f)}
                className={cx('relative aspect-[4/3] overflow-hidden rounded-xl bg-slate-200 ring-2', f.selected ? 'ring-emerald-500' : 'ring-transparent', f.recordingId !== key && 'opacity-60')}
                data-testid="fs-frame"
              >
                {urls.get(f.id) && <img src={urls.get(f.id)} alt={`Frame at ${f.timeSec.toFixed(1)} s`} className="h-full w-full object-cover" />}
                <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1.5 text-[10px] font-medium text-white tabular-nums">{f.timeSec.toFixed(1)} s</span>
                {f.selected && (
                  <span className="absolute top-1 right-1 rounded-full bg-emerald-500 p-0.5 text-white">
                    <Check size={12} strokeWidth={3} />
                  </span>
                )}
              </button>
            ))}
          </div>
          {older.length > 0 && <p className="mt-1 text-xs text-slate-500">Faded frames come from an earlier recording of this room.</p>}
          <p className="mt-1 text-xs text-slate-500">
            {(frames.reduce((s, f) => s + f.sizeBytes, 0) / 1e6).toFixed(1)} MB of photos{storage ? ` · ${storage}` : ''}
          </p>

          <SectionTitle>Where does each photo go?</SectionTitle>
          <p className="-mt-1 mb-2 text-xs text-slate-500">
            You choose; the app doesn't detect walls in the video. "Flat on surface" only suits photos taken straight-on. "Photo panel" makes no geometric
            claim.
          </p>
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200" data-testid="fs-surfaces">
            {SURFACES.map((sid) => {
              const a = room.surfaces?.[sid];
              const f = a ? byId.get(a.frameId) : undefined;
              const s = sugg.get(sid);
              return (
                <li key={sid} className="px-3 py-3" data-testid="fs-surface" data-surface={sid}>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => setPicking(picking === sid ? null : sid)}
                      className="flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100 ring-1 ring-slate-200"
                      data-testid="fs-pick"
                      aria-label={`Choose photo for ${SURFACE_LABEL[sid]}`}
                    >
                      {f && urls.get(f.id) ? <img src={urls.get(f.id)} alt="" className="h-full w-full object-cover" /> : <ImageOff size={18} className="text-slate-400" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">{SURFACE_LABEL[sid]}</div>
                      <div className="text-xs text-slate-500">
                        {f
                          ? `Frame at ${f.timeSec.toFixed(1)} s${a!.via === 'checkpoint-suggestion' ? ' · from your checkpoint tap' : ''}${a!.rectifiedId ? ' · straightened' : a!.corners ? ' · corners marked' : ''}`
                          : 'Not captured'}
                      </div>
                      {f && sid.startsWith('wall-') && (
                        <LinkButton
                          to={`/home/${home.id}/room/${room.id}/wall/${sid}`}
                          variant="ghost"
                          className="mt-1 -ml-2 px-2 py-1 text-xs text-blue-600"
                          data-testid="fs-corners"
                        >
                          {a!.corners ? 'Edit corners & openings' : 'Mark wall corners & openings'}
                        </LinkButton>
                      )}
                      {!f && s && byId.get(s.frameId) && (
                        <button onClick={() => assign(sid, s.frameId, 'checkpoint-suggestion')} className="mt-1 text-xs font-medium text-blue-600" data-testid="fs-suggest">
                          Use frame at {byId.get(s.frameId)!.timeSec.toFixed(1)} s (you tapped {SURFACE_LABEL[sid]} at {s.atSec.toFixed(1)} s)
                        </button>
                      )}
                    </div>
                    {f && (
                      <button onClick={() => assign(sid, null)} className="rounded-lg p-2 text-slate-400 hover:text-red-600" aria-label="Remove photo">
                        <X size={16} />
                      </button>
                    )}
                  </div>
                  {f && !a!.rectifiedId && (
                    <div className="mt-2 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1" data-testid="fs-mode">
                      {(['panel', 'texture'] as const).map((m) => (
                        <button
                          key={m}
                          onClick={() => setMode(sid, m)}
                          className={cx('rounded-lg py-1.5 text-xs font-semibold', a!.mode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500')}
                          data-testid={`fs-mode-${m}`}
                        >
                          {m === 'panel' ? 'Photo panel' : 'Flat on surface'}
                        </button>
                      ))}
                    </div>
                  )}
                  {picking === sid && (
                    <div className="mt-2 grid grid-cols-4 gap-1.5" data-testid="fs-picker">
                      {pickList.map((pf) => (
                        <button key={pf.id} onClick={() => assign(sid, pf.id)} className="relative aspect-[4/3] overflow-hidden rounded-lg bg-slate-200" data-testid="fs-pick-frame">
                          {urls.get(pf.id) && <img src={urls.get(pf.id)} alt="" className="h-full w-full object-cover" />}
                          <span className="absolute bottom-0.5 left-0.5 rounded bg-black/60 px-1 text-[9px] text-white">{pf.timeSec.toFixed(1)} s</span>
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <LinkButton to={`/home/${home.id}/tour?floor=${room.floorId}&room=${room.id}`} block className="mt-4" data-testid="photos-tour">
            See it in the virtual tour
          </LinkButton>
        </>
      )}
    </Screen>
  );
}
