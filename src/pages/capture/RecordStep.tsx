import { Check, CameraOff, SkipForward, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui';
import { resolutionLabel, startCamera } from '../../camera/camera';
import { CHECKPOINTS } from '../../lib/constants';
import { cx } from '../../lib/util';
import type { Draft } from './Capture';

const MIME_TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];

// mediaDevices is missing entirely on insecure (http) origins, whatever the types say.
const hasCamera = () => typeof navigator.mediaDevices?.getUserMedia === 'function';

function pickMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  return MIME_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
}

export function RecordStep({ onRecorded, onSkip }: { onRecorded: (d: Draft) => void; onSkip: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const startedAt = useRef(0);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(() =>
    hasCamera()
      ? null
      : window.isSecureContext
        ? "This browser can't open the camera."
        : 'The camera needs a secure (https) connection. Open the deployed https link, or upload a video instead.',
  );
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [checkpoints, setCheckpoints] = useState<string[]>([]);
  const checkpointsRef = useRef<string[]>([]);
  const timesRef = useRef<Record<string, number>>({});
  const [resolution, setResolution] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!hasCamera()) return;
    // Rear camera at up to 1920×1080 @ 30 fps (ideal constraints, falls back to 720p).
    startCamera(null)
      .then(({ stream, report }) => {
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        setResolution(resolutionLabel(report.final.width, report.final.height));
        setReady(true);
      })
      .catch((err: DOMException & { kind?: string }) => {
        if (cancelled) return;
        setError(
          err.name === 'NotAllowedError' || err.kind === 'permission-denied'
            ? 'Camera access was blocked. Allow it in your browser settings, or upload a video instead.'
            : 'No camera could be opened on this device.',
        );
      });
    return () => {
      cancelled = true;
      const rec = recorderRef.current;
      if (rec?.state === 'recording') {
        // Leaving mid-recording discards it rather than jumping to review.
        rec.onstop = null;
        rec.stop();
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    if (!recording) return;
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt.current) / 1000)), 250);
    return () => clearInterval(id);
  }, [recording]);

  const start = () => {
    const stream = streamRef.current;
    const mime = pickMime();
    if (!stream || mime === null) {
      setError("This browser can't record video. Upload one instead.");
      return;
    }
    const chunks: Blob[] = [];
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      const blob = new Blob(chunks, { type: rec.mimeType || 'video/webm' });
      onRecorded({
        blob,
        source: 'camera',
        durationSec: Math.round((Date.now() - startedAt.current) / 1000),
        checkpoints: checkpointsRef.current,
        checkpointTimes: { ...timesRef.current },
      });
    };
    recorderRef.current = rec;
    startedAt.current = Date.now();
    setElapsed(0);
    rec.start(1000);
    setRecording(true);
  };

  const stop = () => {
    setRecording(false);
    recorderRef.current?.stop();
  };

  const toggle = (c: string) => {
    const prev = checkpointsRef.current;
    const next = prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c];
    checkpointsRef.current = next;
    // Remember when each area was tapped; the tour suggests the frame from that moment.
    if (!prev.includes(c)) timesRef.current[c] = (Date.now() - startedAt.current) / 1000;
    else delete timesRef.current[c];
    setCheckpoints(next);
  };

  const upload = (file: File | undefined) => {
    if (!file) return;
    onRecorded({ blob: file, source: 'upload', durationSec: 0, checkpoints: [] });
  };

  const uploadButton = (
    <label className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-semibold text-slate-900 ring-1 ring-slate-200 hover:bg-slate-50">
      <Upload size={16} /> Upload a video
      <input type="file" accept="video/*" capture="environment" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
    </label>
  );

  if (error) {
    return (
      <div className="flex flex-1 flex-col px-4 py-8">
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 rounded-2xl bg-slate-100 p-4 text-slate-500">
            <CameraOff size={32} />
          </div>
          <h2 className="font-semibold">Camera unavailable</h2>
          <p className="mt-1 max-w-xs text-sm text-slate-500">{error}</p>
        </div>
        <div className="mt-auto grid gap-2 pt-6">
          {uploadButton}
          <Button block variant="ghost" onClick={onSkip}>
            <SkipForward size={16} /> Skip walkthrough
          </Button>
        </div>
      </div>
    );
  }

  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(elapsed % 60).padStart(2, '0');

  return (
    <div className="flex flex-1 flex-col bg-slate-950">
      <div className="relative flex-1">
        <video ref={videoRef} autoPlay playsInline muted className="absolute inset-0 h-full w-full object-cover" />
        {!ready && <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-400">Opening camera…</div>}

        <div className="absolute inset-x-0 top-0 bg-gradient-to-b from-black/60 to-transparent p-3">
          <div className="mb-2 flex items-center justify-between text-xs text-white/80">
            <span>
              Tap each area as you cover it{resolution && <span className="ml-1.5 rounded bg-black/40 px-1.5 py-0.5 text-[10px]">{resolution}</span>}
            </span>
            <span className="font-semibold text-white">{checkpoints.length}/6</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CHECKPOINTS.map((c) => {
              const done = checkpoints.includes(c);
              return (
                <button
                  key={c}
                  onClick={() => toggle(c)}
                  disabled={!recording}
                  className={cx(
                    'flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-semibold backdrop-blur transition',
                    done ? 'bg-emerald-500 text-white' : 'bg-white/20 text-white',
                    !recording && 'opacity-60',
                  )}
                >
                  {done && <Check size={12} strokeWidth={3} />}
                  {c}
                </button>
              );
            })}
          </div>
        </div>

        {recording && (
          <div className="absolute top-24 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/60 px-3 py-1 text-sm font-semibold text-white tabular-nums">
            <span className="size-2 animate-pulse rounded-full bg-red-500" /> {mm}:{ss}
          </div>
        )}
      </div>

      <div className="pb-safe flex items-center justify-between gap-4 bg-slate-950 px-6 pt-4">
        <label className="w-16 cursor-pointer text-center text-[11px] text-white/70">
          <Upload size={20} className="mx-auto mb-0.5" />
          Upload
          <input type="file" accept="video/*" className="hidden" disabled={recording} onChange={(e) => upload(e.target.files?.[0])} />
        </label>
        <button
          onClick={recording ? stop : start}
          disabled={!ready}
          aria-label={recording ? 'Stop recording' : 'Start recording'}
          className="flex size-18 items-center justify-center rounded-full border-4 border-white disabled:opacity-40"
        >
          <span className={cx('bg-red-500 transition-all', recording ? 'size-7 rounded-md' : 'size-14 rounded-full')} />
        </button>
        <button onClick={onSkip} disabled={recording} className="w-16 text-center text-[11px] text-white/70 disabled:opacity-40">
          <SkipForward size={20} className="mx-auto mb-0.5" />
          Skip
        </button>
      </div>
    </div>
  );
}
