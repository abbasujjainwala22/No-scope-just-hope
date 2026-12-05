import { useEffect, useMemo, useRef, useState } from 'react';
import type { HomeStore } from '../../home/homeStore';
import { SURFACES, type ExtractedFrame, type RecordingRef, type Room, type SurfaceAssignment, type SurfaceId } from '../../home/types';
import { extractFrames, suggestFromCheckpoints } from '../../tour/frameExtract';

const SURFACE_LABEL: Record<SurfaceId, string> = {
  'wall-1': 'Wall 1',
  'wall-2': 'Wall 2',
  'wall-3': 'Wall 3',
  'wall-4': 'Wall 4',
  entrance: 'Entrance',
  floor: 'Floor',
  ceiling: 'Ceiling',
};

/** Object URLs for frame thumbnails, revoked when frames change or on unmount. */
function useFrameUrls(frames: ExtractedFrame[]): Map<string, string> {
  const [urls, setUrls] = useState(new Map<string, string>());
  useEffect(() => {
    const m = new Map(frames.map((f) => [f.id, URL.createObjectURL(f.blob)]));
    setUrls(m);
    return () => m.forEach((u) => URL.revokeObjectURL(u));
  }, [frames]);
  return urls;
}

interface Props {
  room: Room;
  recordings: RecordingRef[];
  store: HomeStore;
  newId: () => string;
  onSaveRoom: (r: Room) => Promise<void>;
}

/** Extract stills from this room's own recording, keep the good ones, and assign them to surfaces. */
export function FrameStudio({ room, recordings, store, newId, onSaveRoom }: Props) {
  const [frames, setFrames] = useState<ExtractedFrame[]>([]);
  const [recId, setRecId] = useState<string>('');
  const [interval, setIntervalSec] = useState(1.5);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [picking, setPicking] = useState<SurfaceId | null>(null);
  const [storage, setStorage] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const urls = useFrameUrls(frames);
  const withBlob = recordings.filter((r) => r.blob && r.sizeBytes > 0);

  useEffect(() => {
    void store.listFrames(room.id).then(setFrames);
    setRecId((cur) => cur || (withBlob.at(-1)?.id ?? ''));
  }, [room.id, store]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (withBlob.length && !withBlob.some((r) => r.id === recId)) setRecId(withBlob.at(-1)!.id);
  }, [withBlob, recId]);
  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) => e.quota && setStorage(`${((e.usage ?? 0) / 1e6).toFixed(0)} MB of ~${(e.quota / 1e6).toFixed(0)} MB used`));
  }, [frames.length]);
  useEffect(() => () => abort.current?.abort(), []);

  const run = async () => {
    const rec = withBlob.find((r) => r.id === recId);
    if (!rec?.blob) return setMsg('Choose a recording first.');
    abort.current = new AbortController();
    setMsg(null);
    setProgress({ done: 0, total: 1 });
    try {
      void navigator.storage?.persist?.();
      const res = await extractFrames(rec.blob, { intervalSec: interval, signal: abort.current.signal, onProgress: (done, total) => setProgress({ done, total }) });
      const now = Date.now();
      const existing = new Set(frames.filter((f) => f.recordingId === rec.id).map((f) => f.timeSec.toFixed(1)));
      const fresh: ExtractedFrame[] = res.frames
        .filter((f) => !existing.has(f.timeSec.toFixed(1)))
        .map((f) => ({ id: newId(), homeId: room.homeId, floorId: room.floorId, roomId: room.id, recordingId: rec.id, timeSec: f.timeSec, width: f.width, height: f.height, blob: f.blob, sizeBytes: f.blob.size, sharpness: f.sharpness, selected: false, createdAt: now }));
      await store.putFrames(fresh);
      setFrames(await store.listFrames(room.id));
      const kb = fresh.reduce((s, f) => s + f.sizeBytes, 0) / 1024;
      setMsg(`Extracted ${fresh.length} frames from ${res.durationSec.toFixed(1)} s of video (${res.sampled} sampled, ${res.duplicatesDropped} near-duplicates skipped, ${kb.toFixed(0)} KB).`);
    } catch (e) {
      const err = e as Error;
      setMsg(err.name === 'AbortError' ? 'Extraction cancelled.' : err.name === 'QuotaExceededError' ? 'Device storage is full. Delete unused frames or recordings.' : `Extraction failed: ${err.message}`);
    } finally {
      setProgress(null);
      abort.current = null;
    }
  };

  const toggle = async (f: ExtractedFrame) => {
    const next = { ...f, selected: !f.selected };
    await store.putFrames([next]);
    setFrames((fs) => fs.map((x) => (x.id === f.id ? next : x)));
  };

  const assigned = new Set(Object.values(room.surfaces ?? {}).map((a) => a?.frameId));
  const pruneUnselected = async () => {
    const ids = frames.filter((f) => !f.selected && !assigned.has(f.id)).map((f) => f.id);
    if (!ids.length || !window.confirm(`Delete ${ids.length} unselected frames from this device?`)) return;
    await store.deleteFrames(ids);
    setFrames(await store.listFrames(room.id));
  };

  const assign = async (sid: SurfaceId, frameId: string | null, via: SurfaceAssignment['via'] = 'manual') => {
    const surfaces = { ...(room.surfaces ?? {}) };
    if (frameId) surfaces[sid] = { frameId, mode: surfaces[sid]?.mode ?? 'panel', assignedAt: Date.now(), via };
    else delete surfaces[sid];
    await onSaveRoom({ ...room, surfaces });
    if (frameId && !frames.find((f) => f.id === frameId)?.selected) {
      const f = frames.find((x) => x.id === frameId)!;
      await toggle(f);
    }
    setPicking(null);
  };

  const setMode = async (sid: SurfaceId, mode: SurfaceAssignment['mode']) => {
    const cur = room.surfaces?.[sid];
    if (!cur) return;
    await onSaveRoom({ ...room, surfaces: { ...room.surfaces, [sid]: { ...cur, mode } } });
  };

  const suggestions = useMemo(() => suggestFromCheckpoints(frames, room.checkpoints, recordings), [frames, room.checkpoints, recordings]);
  const byId = new Map(frames.map((f) => [f.id, f]));
  const pickList = frames.some((f) => f.selected) ? frames.filter((f) => f.selected) : frames;

  return (
    <section className="card" data-testid="frame-studio">
      <h2>
        Photos from your recording <span className="badge uncal">ON-DEVICE</span>
      </h2>
      {!withBlob.length ? (
        <p className="muted">Record a walkthrough above first. Frames are extracted from that video on this device.</p>
      ) : (
        <>
          <div className="row2">
            <label className="field">
              <span>Recording</span>
              <select value={recId} onChange={(e) => setRecId(e.target.value)} data-testid="fs-rec">
                {withBlob.map((r) => (
                  <option key={r.id} value={r.id}>
                    {new Date(r.startedAt).toLocaleTimeString()} · {(r.durationMs / 1000).toFixed(0)} s
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>One frame every</span>
              <select value={interval} onChange={(e) => setIntervalSec(Number(e.target.value))}>
                <option value={1}>1 s</option>
                <option value={1.5}>1.5 s</option>
                <option value={2}>2 s</option>
              </select>
            </label>
          </div>
          {progress ? (
            <div className="controls">
              <div className="bar grow">
                <div style={{ width: `${(progress.done / progress.total) * 100}%` }} />
              </div>
              <span className="small" data-testid="fs-progress">
                {progress.done}/{progress.total}
              </span>
              <button className="btn stop small" onClick={() => abort.current?.abort()} data-testid="fs-cancel">
                Cancel
              </button>
            </div>
          ) : (
            <button className="btn start" onClick={() => void run()} data-testid="fs-extract">
              Extract frames from video
            </button>
          )}
        </>
      )}
      {msg && (
        <p className="small muted" data-testid="fs-msg">
          {msg}
        </p>
      )}
      {frames.length > 0 && (
        <>
          <h3>
            Frames ({frames.length}, {frames.filter((f) => f.selected).length} kept) <span className="muted small">tap to keep</span>
          </h3>
          <div className="thumbs" data-testid="fs-frames">
            {frames.map((f) => (
              <button key={f.id} className={`thumb ${f.selected ? 'on' : ''}`} onClick={() => void toggle(f)} data-testid="fs-frame">
                {urls.get(f.id) && <img src={urls.get(f.id)} alt={`Frame at ${f.timeSec.toFixed(1)} s`} />}
                <span>{f.timeSec.toFixed(1)} s</span>
              </button>
            ))}
          </div>
          <p className="muted small">
            {(frames.reduce((s, f) => s + f.sizeBytes, 0) / 1e6).toFixed(1)} MB of JPEG stills (≤ 960 px).{storage ? ` Storage: ${storage}.` : ''}{' '}
            <button className="link" onClick={() => void pruneUnselected()}>
              Delete unkept frames
            </button>
          </p>
          <h3>Assign photos to surfaces</h3>
          <p className="muted small">
            You decide which photo shows which surface; the app does not detect walls in the video. Use "flat on wall" only for straight-on shots; otherwise keep
            "photo panel", which makes no geometric claim.
          </p>
          <div className="surfaces" data-testid="fs-surfaces">
            {SURFACES.map((sid) => {
              const a = room.surfaces?.[sid];
              const f = a ? byId.get(a.frameId) : undefined;
              const sug = suggestions.get(sid);
              return (
                <div key={sid} className="surface" data-testid="fs-surface" data-surface={sid}>
                  <button className="thumb sm" onClick={() => setPicking(picking === sid ? null : sid)} data-testid="fs-pick">
                    {f && urls.get(f.id) ? <img src={urls.get(f.id)} alt="" /> : <span className="muted">none</span>}
                  </button>
                  <div className="grow">
                    <strong>{SURFACE_LABEL[sid]}</strong>
                    <div className="small muted">{f ? `frame @ ${f.timeSec.toFixed(1)} s${a!.via === 'checkpoint-suggestion' ? ' (accepted suggestion)' : ''}` : 'not captured'}</div>
                    {f && (
                      <select value={a!.mode} onChange={(e) => void setMode(sid, e.target.value as SurfaceAssignment['mode'])} data-testid="fs-mode">
                        <option value="panel">Photo panel</option>
                        <option value="texture">Flat on surface (straight-on shot)</option>
                      </select>
                    )}
                    {!f && sug && byId.get(sug.frameId) && (
                      <button className="link small" onClick={() => void assign(sid, sug.frameId, 'checkpoint-suggestion')} data-testid="fs-suggest">
                        Suggest: frame @ {byId.get(sug.frameId)!.timeSec.toFixed(1)} s (you marked this wall captured at {sug.atSec.toFixed(1)} s) – accept
                      </button>
                    )}
                    {f && (
                      <button className="link small" onClick={() => void assign(sid, null)}>
                        remove
                      </button>
                    )}
                  </div>
                  {picking === sid && (
                    <div className="thumbs picker" data-testid="fs-picker">
                      {pickList.map((pf) => (
                        <button key={pf.id} className="thumb" onClick={() => void assign(sid, pf.id)} data-testid="fs-pick-frame">
                          {urls.get(pf.id) && <img src={urls.get(pf.id)} alt="" />}
                          <span>{pf.timeSec.toFixed(1)} s</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
