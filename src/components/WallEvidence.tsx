import { Camera, ImageOff, PencilLine, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { buildFloor3D } from '../home/geometry3d';
import type { ExtractedFrame } from '../home/types';
import { WALL_NAME, WALL_SURFACE, wallSurfaces } from '../home/walls';
import { captureLink } from '../lib/assessment';
import { toGeoRoom } from '../lib/geometry';
import { getFrames } from '../lib/storage/frames';
import { ensureRecording, getRecording } from '../lib/storage/recordings';
import { fmtLen } from '../lib/util';
import type { Home, Room } from '../types';
import { EVIDENCE } from './FloorPlan2D';
import { LinkButton, Sheet } from './ui';

type Wall = 1 | 2 | 3 | 4;

/**
 * The captured evidence for one wall: the assigned video frame (and its
 * perspective-corrected version), its source recording and timestamp, the
 * original video cued to that moment, and openings marked on frames.
 */
export function WallEvidenceSheet({ home, room, wall, onClose }: { home: Home; room: Room | null; wall: Wall | null; onClose: () => void }) {
  if (!room || !wall) return null;
  return (
    <Sheet open onClose={onClose}>
      <WallEvidence home={home} room={room} wall={wall} />
    </Sheet>
  );
}

export function WallEvidence({ home, room, wall }: { home: Home; room: Room; wall: Wall }) {
  const a = room.surfaces?.[WALL_SURFACE[wall]];
  const [frames, setFrames] = useState<Map<string, ExtractedFrame>>(new Map());
  const ws = wallSurfaces(buildFloor3D([toGeoRoom(home.id, room)])[0], frames).find((w) => w.wall === wall)!;
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  const [video, setVideo] = useState<{ url: string; at: number; recordingId: string } | null>(null);
  const [videoErr, setVideoErr] = useState<string | null>(null);
  const vref = useRef<HTMLVideoElement>(null);
  const openings = [...(room.doorways ?? []).filter((d) => d.wall === wall).map((d) => ({ kind: 'Door', ...d })), ...(room.windows ?? []).filter((w) => w.wall === wall).map((w) => ({ kind: 'Window', ...w }))];
  const ids = [a?.frameId, a?.rectifiedId, ...openings.map((o) => o.source?.frameId)].filter((x): x is string => !!x);
  const key = ids.join(',');

  useEffect(() => {
    let alive = true;
    const made: string[] = [];
    void getFrames(ids).then((fs) => {
      if (!alive) return;
      setFrames(new Map(fs.map((f) => [f.id, f])));
      setUrls(new Map(fs.map((f) => {
        const u = URL.createObjectURL(f.blob);
        made.push(u);
        return [f.id, u];
      })));
    });
    return () => {
      alive = false;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      if (video) URL.revokeObjectURL(video.url);
    },
    [video],
  );

  const frame = a ? frames.get(a.frameId) : undefined;
  const play = async (recordingId: string | undefined, at: number) => {
    setVideoErr(null);
    const rec = (recordingId && (await getRecording(recordingId))) || (await ensureRecording(home.id, room));
    if (!rec?.blob) return setVideoErr('The original recording is no longer stored on this device.');
    setVideo({ url: URL.createObjectURL(rec.blob), at, recordingId: rec.id });
  };
  const s = EVIDENCE[ws.status];

  return (
    <div data-testid="wall-evidence-sheet">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">
            {room.name} · {WALL_NAME[wall]}
          </h2>
          <p className="text-sm text-slate-500">
            Wall {wall} · {fmtLen(ws.lengthM, home.units, 2)} × {fmtLen(ws.heightM, home.units, 2)}
            {room.dimensions ? '' : ' · typical size, not measured'}
          </p>
        </div>
        <span className="shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ring-1" style={{ color: s.stroke, borderColor: s.stroke }} data-testid="wall-status">
          {ws.status === 'photo' ? 'Photo' : ws.status === 'covered' ? 'Filmed' : 'Not captured'}
        </span>
      </div>

      {a ? (
        <>
          <div className={ws.rectified ? 'grid grid-cols-2 gap-2' : ''}>
            <figure>
              {frame && urls.get(frame.id) ? (
                <img src={urls.get(frame.id)} alt={`Frame at ${frame.timeSec.toFixed(1)} s`} className="w-full rounded-xl bg-slate-100" data-testid="evidence-frame" />
              ) : (
                <div className="aspect-video animate-pulse rounded-xl bg-slate-100" />
              )}
              <figcaption className="mt-1 text-[11px] text-slate-500">Video frame{frame ? ` at ${frame.timeSec.toFixed(1)} s` : ''}</figcaption>
            </figure>
            {ws.rectified && a.rectifiedId && urls.get(a.rectifiedId) && (
              <figure>
                <img src={urls.get(a.rectifiedId)} alt="Perspective-corrected wall" className="w-full rounded-xl bg-slate-100" data-testid="evidence-rectified" />
                <figcaption className="mt-1 text-[11px] text-slate-500">Corrected from your corner marks</figcaption>
              </figure>
            )}
          </div>
          {frame && (
            <button
              onClick={() => void play(frame.recordingId, frame.timeSec)}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white"
              data-testid="evidence-play"
            >
              <Play size={16} /> Play recording from {frame.timeSec.toFixed(1)} s
            </button>
          )}
        </>
      ) : (
        <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-600 ring-1 ring-slate-200">
          <ImageOff size={20} className="shrink-0 text-slate-400" />
          {ws.status === 'covered'
            ? 'You filmed this wall during the walkthrough but haven’t chosen a photo for it yet.'
            : 'No photo or video evidence for this wall yet.'}
        </div>
      )}
      {videoErr && <p className="mt-2 text-xs text-red-700">{videoErr}</p>}
      {video && (
        <video
          ref={vref}
          src={video.url}
          controls
          playsInline
          muted
          className="mt-3 w-full rounded-xl bg-black"
          onLoadedMetadata={(e) => {
            e.currentTarget.currentTime = video.at;
            void e.currentTarget.play().catch(() => {});
          }}
          data-testid="evidence-video"
          data-recording={video.recordingId}
        />
      )}

      {openings.length > 0 && (
        <>
          <h3 className="mt-4 mb-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">Openings on this wall</h3>
          <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
            {openings.map((o) => (
              <li key={o.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                {o.source && urls.get(o.source.frameId) ? (
                  <img src={urls.get(o.source.frameId)} alt="" className="h-10 w-14 rounded-md object-cover" />
                ) : (
                  <span className="flex h-10 w-14 items-center justify-center rounded-md bg-slate-100 text-slate-400">
                    <Camera size={14} />
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">
                    {o.kind} · {(o.widthMm / 1000).toFixed(2)} m wide at {(o.offsetMm / 1000).toFixed(2)} m
                  </span>
                  <span className="block text-xs text-slate-500">{o.source ? `Marked on the frame at ${o.source.timeSec.toFixed(1)} s · approximate` : 'Entered by hand'}</span>
                </span>
                {o.source && (
                  <button onClick={() => void play(o.source!.recordingId, o.source!.timeSec)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Play from this moment">
                    <Play size={15} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="mt-4 grid gap-2">
        <LinkButton to={`/home/${home.id}/room/${room.id}/wall/${WALL_SURFACE[wall]}`} block variant={a ? 'secondary' : 'primary'} data-testid="evidence-edit">
          <PencilLine size={16} /> {a ? 'Edit photo, corners & openings' : 'Choose a photo for this wall'}
        </LinkButton>
        {!room.capture?.hasVideo && (
          <LinkButton to={captureLink(home.id, room.id, 'tips')} block variant="ghost">
            Record a walkthrough
          </LinkButton>
        )}
      </div>
    </div>
  );
}
