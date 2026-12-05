import { useCallback, useEffect, useRef, useState } from 'react';
import { attachStream, describeStream, resolutionLabel, startCamera, stopStream, type CameraInfo } from '../../camera/camera';
import type { RecordingRef, Room } from '../../home/types';

interface Props {
  room: Room;
  recordings: RecordingRef[];
  onRecording: (r: RecordingRef) => Promise<void>;
  /** Id of the recording currently running (for checkpoint references). */
  onActiveRecording: (id: string | null) => void;
  newId: () => string;
}

function pickMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  for (const t of ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'])
    if (MediaRecorder.isTypeSupported?.(t)) return t;
  return '';
}

/** Live camera + local walkthrough recording. Footage stays in IndexedDB on this device. */
export function RoomCapture({ room, recordings, onRecording, onActiveRecording, newId }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<{ rec: MediaRecorder; chunks: Blob[]; id: string; start: number; mime: string } | null>(null);
  const [info, setInfo] = useState<CameraInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [playUrl, setPlayUrl] = useState<string | null>(null);
  const canRecord = typeof MediaRecorder !== 'undefined';

  const stopCamera = useCallback(() => {
    if (recRef.current && recRef.current.rec.state !== 'inactive') recRef.current.rec.stop();
    stopStream(streamRef.current, videoRef.current);
    streamRef.current = null;
    setInfo(null);
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);
  useEffect(() => () => {
    if (playUrl) URL.revokeObjectURL(playUrl);
  }, [playUrl]);

  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setElapsed(Date.now() - (recRef.current?.start ?? Date.now())), 500);
    return () => clearInterval(t);
  }, [recording]);

  const start = async () => {
    setError(null);
    try {
      const { stream } = await startCamera(null);
      streamRef.current = stream;
      await attachStream(videoRef.current!, stream);
      setInfo(describeStream(stream));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const record = () => {
    const s = streamRef.current;
    if (!s || !canRecord) return;
    const mime = pickMime();
    let rec: MediaRecorder;
    try {
      rec = mime ? new MediaRecorder(s, { mimeType: mime, videoBitsPerSecond: 4_000_000 }) : new MediaRecorder(s);
    } catch (e) {
      setError(`Recording not supported: ${(e as Error).message}`);
      return;
    }
    const id = newId();
    const ctx = { rec, chunks: [] as Blob[], id, start: Date.now(), mime: rec.mimeType || mime || 'video/webm' };
    recRef.current = ctx;
    rec.ondataavailable = (e) => e.data.size && ctx.chunks.push(e.data);
    rec.onstop = () => setTimeout(finish, 250); // some browsers deliver the last chunk after 'stop'
    const finish = () => {
      const blob = new Blob(ctx.chunks, { type: ctx.mime });
      if (!blob.size) {
        setError('Recording produced no data and was not saved. Record for a few seconds and try again.');
        setRecording(false);
        onActiveRecording(null);
        return;
      }
      const i = describeStream(s);
      void onRecording({
        id,
        homeId: room.homeId,
        floorId: room.floorId,
        roomId: room.id,
        startedAt: ctx.start,
        durationMs: Date.now() - ctx.start,
        mimeType: ctx.mime,
        sizeBytes: blob.size,
        blob,
        width: i?.width ?? 0,
        height: i?.height ?? 0,
      }).catch((e: Error) => setError(`Could not save recording locally: ${e.message}`));
      setRecording(false);
      onActiveRecording(null);
    };
    rec.start(1000);
    setRecording(true);
    setElapsed(0);
    onActiveRecording(id);
  };

  const stopRec = () => {
    const r = recRef.current?.rec;
    if (!r || r.state === 'inactive') return;
    try {
      r.requestData();
    } catch {
      /* not supported in every browser */
    }
    r.stop();
  };

  return (
    <div className="capture">
      <div className="viewport small-vp">
        <video ref={videoRef} playsInline muted />
        {!info && <div className="placeholder">Camera off</div>}
        {recording && <div className="rec-dot">● REC {Math.floor(elapsed / 1000)} s</div>}
      </div>
      <div className="controls">
        {!info ? (
          <button className="btn start" onClick={() => void start()} data-testid="cap-camera">
            Start camera
          </button>
        ) : recording ? (
          <button className="btn stop" onClick={stopRec} data-testid="cap-stop">
            Stop recording
          </button>
        ) : (
          <>
            <button className="btn start" onClick={record} disabled={!canRecord} data-testid="cap-record">
              {canRecord ? 'Record walkthrough' : 'Recording unsupported'}
            </button>
            <button className="btn secondary" onClick={stopCamera}>
              Camera off
            </button>
          </>
        )}
      </div>
      {info && <p className="muted small">Camera {resolutionLabel(info.width, info.height)}. Footage is stored on this device only.</p>}
      {error && <p className="error small">{error}</p>}
      {recordings.length > 0 && (
        <ul className="list small" data-testid="cap-recordings">
          {recordings.map((r) => (
            <li key={r.id}>
              {new Date(r.startedAt).toLocaleTimeString()} · {(r.durationMs / 1000).toFixed(0)} s · {(r.sizeBytes / 1e6).toFixed(1)} MB · {r.width}×{r.height}
              {r.blob && (
                <button
                  className="link"
                  onClick={() => {
                    if (playUrl) URL.revokeObjectURL(playUrl);
                    setPlayUrl(URL.createObjectURL(r.blob!));
                  }}
                >
                  play
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {playUrl && <video className="playback" src={playUrl} controls playsInline />}
      <p className="muted small">A recording is a visual reference only. It does not measure the room and does not complete checkpoints by itself.</p>
    </div>
  );
}
