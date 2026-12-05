import { useCallback, useEffect, useRef, useState } from 'react';
import { attachStream, cameraSupport, describeStream, openRearCamera, stopStream, type CameraInfo } from '../camera/camera';
import { AprilTagClient, type DetectorStats } from '../detection/aprilTagClient';
import { FrameSampler, imageFileToGray } from '../detection/frameSampler';
import type { DetectionResult } from '../detection/types';
import {
  MotionCollector,
  motionCapabilities,
  requestMotionPermission,
  type MotionStats,
  type SensorPermission,
  type SensorSample,
} from '../motion/motion';
import { buildCalibration } from '../calibration/quickCalibration';
import type { CalibrationSample, CameraCalibration, CameraIdentity } from '../geometry/types';
import { PoseService, type FramePoses, type PoseEngineState } from '../pose/poseService';
import { newSessionId, ScanStore } from '../storage/db';
import { SETTING_KEYS, type MotionSampleRecord, type PoseRecord, type ScanSession } from '../storage/types';
import { CalibrationPanel } from '../ui/CalibrationPanel';
import { clearOverlay, drawDetections } from '../ui/overlay';
import { PosePanel } from '../ui/PosePanel';
import './scanner.css';

/** Longest side of the frame handed to the detector (and to solvePnP). */
const PROCESSING_MAX_SIDE = 1280;
const DEFAULT_TAG_SIZE_MM = 100;

const toIdentity = (c: CameraInfo | null): CameraIdentity | null =>
  c && { deviceId: c.deviceId, label: c.label, facingMode: c.facingMode, trackWidth: c.width, trackHeight: c.height };

type Phase = 'idle' | 'starting' | 'scanning' | 'stopping';

const fmt = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : v.toFixed(d));

function newSession(camera: CameraInfo | null, sensors: ScanSession['sensors']): ScanSession {
  return {
    id: newSessionId(),
    schemaVersion: 1,
    startedAt: Date.now(),
    endedAt: null,
    status: 'active',
    userAgent: navigator.userAgent,
    camera: camera && { width: camera.width, height: camera.height, facingMode: camera.facingMode, label: camera.label, deviceId: camera.deviceId },
    sensors,
    counts: { detectionEvents: 0, tagObservations: 0, motionSamples: 0 },
    calibrationId: null,
    geometry: null,
  };
}

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const stillOverlayRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const detectorRef = useRef<AprilTagClient | null>(null);
  const storeRef = useRef<ScanStore | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const samplerRef = useRef<FrameSampler | null>(null);
  const motionRef = useRef<MotionCollector | null>(null);
  const sessionRef = useRef<ScanSession | null>(null);
  const motionBuf = useRef<MotionSampleRecord[]>([]);
  const flushTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastResultRef = useRef<DetectionResult | null>(null);

  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [cameraInfo, setCameraInfo] = useState<CameraInfo | null>(null);
  const [result, setResult] = useState<DetectionResult | null>(null);
  const [stillResult, setStillResult] = useState<DetectionResult | null>(null);
  const [stillUrl, setStillUrl] = useState<string | null>(null);
  const [detStats, setDetStats] = useState<DetectorStats | null>(null);
  const [motionStats, setMotionStats] = useState<MotionStats | null>(null);
  const [perm, setPerm] = useState<{ motion: SensorPermission; orientation: SensorPermission } | null>(null);
  const [session, setSession] = useState<ScanSession | null>(null);
  const [storeError, setStoreError] = useState<string | null>(null);
  const [savedSessions, setSavedSessions] = useState<number | null>(null);
  const [resultAt, setResultAt] = useState<number | null>(null);
  const [calibration, setCalibration] = useState<CameraCalibration | null>(null);
  const [tagSizeMm, setTagSizeMm] = useState<number>(DEFAULT_TAG_SIZE_MM);
  const [framePoses, setFramePoses] = useState<FramePoses | null>(null);
  const [poseEngine, setPoseEngine] = useState<PoseEngineState>('not-loaded');
  const [poseError, setPoseError] = useState<string | null>(null);

  // Refs read inside the frame callback (which is created once per scan).
  const poseRef = useRef(new PoseService());
  const calibrationRef = useRef<CameraCalibration | null>(null);
  const tagSizeRef = useRef<number>(DEFAULT_TAG_SIZE_MM);
  const cameraIdRef = useRef<CameraIdentity | null>(null);
  calibrationRef.current = calibration;
  tagSizeRef.current = tagSizeMm;

  const ensureOpenCv = useCallback(() => {
    const ps = poseRef.current;
    if (ps.ready) return;
    setPoseEngine('loading');
    ps.load()
      .then(() => setPoseEngine('ready'))
      .catch((e: Error) => {
        setPoseEngine('error');
        setPoseError(e.message);
      });
  }, []);

  // Restore calibration + tag size from IndexedDB once storage is open.
  const restoreSettings = useCallback(
    async (s: ScanStore) => {
      const size = await s.getSetting<number>(SETTING_KEYS.tagSizeMm);
      if (typeof size === 'number' && size > 0) setTagSizeMm(size);
      const id = await s.getSetting<string>(SETTING_KEYS.activeCalibrationId);
      const cal = id ? await s.getCalibration(id) : undefined;
      if (cal) {
        setCalibration(cal);
        ensureOpenCv();
      }
    },
    [ensureOpenCv],
  );

  const onTagSizeChange = useCallback((mm: number) => {
    setTagSizeMm(mm);
    if (Number.isFinite(mm) && mm > 0) void storeRef.current?.putSetting(SETTING_KEYS.tagSizeMm, mm);
  }, []);

  const saveCalibration = useCallback(
    async (samples: CalibrationSample[]) => {
      const cam = cameraIdRef.current;
      if (!cam) throw new Error('Camera not running.');
      const cal = buildCalibration(newSessionId(), samples, cam, Date.now());
      const store = storeRef.current;
      if (!store) throw new Error('Local storage unavailable; calibration not saved.');
      await store.putCalibration(cal);
      await store.putSetting(SETTING_KEYS.activeCalibrationId, cal.id);
      poseRef.current.resetHistory();
      setCalibration(cal);
      if (sessionRef.current) sessionRef.current.calibrationId = cal.id;
      ensureOpenCv();
    },
    [ensureOpenCv],
  );

  const deleteCalibration = useCallback(async () => {
    const store = storeRef.current;
    const cal = calibrationRef.current;
    if (!store || !cal) return;
    if (!window.confirm('Delete the active calibration from this device?')) return;
    await store.deleteCalibration(cal.id);
    await store.putSetting(SETTING_KEYS.activeCalibrationId, null);
    setCalibration(null);
    setFramePoses(null);
  }, []);

  // Boot: load the WASM detector early and open local storage.
  useEffect(() => {
    const det = new AprilTagClient('tag36h11', 0);
    detectorRef.current = det;
    det.ready().catch((e: Error) => setError(`AprilTag detector failed to load: ${e.message}`));
    let cancelled = false;
    ScanStore.open()
      .then(async (s) => {
        if (cancelled) return s.close();
        storeRef.current = s;
        setSavedSessions((await s.listSessions()).length);
        await restoreSettings(s);
      })
      .catch((e: Error) => setStoreError(`IndexedDB unavailable: ${e.message}`));
    const poll = setInterval(() => {
      setDetStats(det.getStats());
      if (motionRef.current) setMotionStats(motionRef.current.getStats());
    }, 500);
    return () => {
      cancelled = true;
      clearInterval(poll);
      samplerRef.current?.stop();
      motionRef.current?.stop();
      stopStream(streamRef.current, videoRef.current);
      det.dispose();
      storeRef.current?.close();
    };
  }, [restoreSettings]);

  /** Metric pose for a camera frame, using the exact frame the detector processed. */
  const handlePoses = useCallback((res: DetectionResult, capturedAt: number) => {
    const cal = calibrationRef.current;
    const ps = poseRef.current;
    if (!cal || !ps.ready) {
      setFramePoses(null);
      return;
    }
    const fp = ps.estimate(res, capturedAt, cal, cameraIdRef.current, tagSizeRef.current);
    setFramePoses(fp);
    const s = sessionRef.current;
    const valid = fp.outcomes.flatMap((o) => (o.ok ? [o.pose] : []));
    if (s && valid.length && storeRef.current) {
      const records: PoseRecord[] = valid.map((p) => ({ ...p, sessionId: s.id, source: 'camera' }));
      storeRef.current
        .addPoses(records)
        .then(() => {
          s.counts.poseEstimates = (s.counts.poseEstimates ?? 0) + records.length;
        })
        .catch((e: Error) => setStoreError(`Failed to save poses: ${e.message}`));
    }
    if (overlayRef.current)
      drawDetections(overlayRef.current, res.detections, res.frameWidth, res.frameHeight, valid.map((p) => p.reprojection.projectedPx));
  }, []);

  const flushMotion = useCallback(async () => {
    const store = storeRef.current;
    const batch = motionBuf.current;
    if (!store || !batch.length) return;
    motionBuf.current = [];
    try {
      await store.addMotionSamples(batch);
      if (sessionRef.current) sessionRef.current.counts.motionSamples += batch.length;
    } catch (e) {
      setStoreError(`Failed to save motion samples: ${(e as Error).message}`);
    }
  }, []);

  const persistDetection = useCallback(async (res: DetectionResult, capturedAt: number, source: 'camera' | 'still-image', s: ScanSession) => {
    const store = storeRef.current;
    if (!store) return;
    try {
      await store.addDetectionEvent({
        sessionId: s.id,
        capturedAt,
        source,
        frameWidth: res.frameWidth,
        frameHeight: res.frameHeight,
        processingTimeMs: res.processingTimeMs,
        detections: res.detections,
      });
      s.counts.detectionEvents++;
      s.counts.tagObservations += res.detections.length;
      setSession({ ...s, counts: { ...s.counts } });
    } catch (e) {
      setStoreError(`Failed to save detection: ${(e as Error).message}`);
    }
  }, []);

  const stopScan = useCallback(async () => {
    if (!streamRef.current && !samplerRef.current) return;
    setPhase('stopping');
    samplerRef.current?.stop();
    samplerRef.current = null;
    motionRef.current?.stop();
    if (flushTimer.current) clearInterval(flushTimer.current);
    flushTimer.current = null;
    stopStream(streamRef.current, videoRef.current);
    streamRef.current = null;
    clearOverlay(overlayRef.current);
    lastResultRef.current = null;
    setFramePoses(null);
    await flushMotion();
    const s = sessionRef.current;
    const store = storeRef.current;
    if (s && store) {
      s.endedAt = Date.now();
      s.status = 'completed';
      try {
        await store.putSession(s);
        setSavedSessions((await store.listSessions()).length);
      } catch (e) {
        setStoreError(`Failed to save session: ${(e as Error).message}`);
      }
      setSession({ ...s });
    }
    sessionRef.current = null;
    setPhase('idle');
  }, [flushMotion]);

  const startScan = useCallback(async () => {
    setError(null);
    // iOS: requestPermission must start inside the tap handler, before any await.
    const permPromise = requestMotionPermission();
    setPhase('starting');
    let stream: MediaStream | null = null;
    try {
      stream = await openRearCamera();
      streamRef.current = stream;
      const video = videoRef.current!;
      await attachStream(video, stream);
      const info = describeStream(stream);
      setCameraInfo(info);
      cameraIdRef.current = toIdentity(info);
      poseRef.current.resetHistory();
      if (calibrationRef.current) ensureOpenCv();

      const p = await permPromise;
      setPerm(p);
      const s = newSession(info, p);
      s.calibrationId = calibrationRef.current?.id ?? null;
      s.tagSizeMm = tagSizeRef.current;
      sessionRef.current = s;
      setSession(s);
      await storeRef.current?.putSession(s).catch((e: Error) => setStoreError(`Failed to save session: ${e.message}`));

      // Listen regardless of the permission result: if access is really
      // denied no events (or only all-null events) arrive and nothing is stored.
      if (p.motion !== 'unsupported' || p.orientation !== 'unsupported') {
        const mc = new MotionCollector((sample: SensorSample) => {
          if (sessionRef.current) motionBuf.current.push({ ...sample, sessionId: sessionRef.current.id });
        });
        motionRef.current = mc;
        mc.start();
        flushTimer.current = setInterval(() => void flushMotion(), 1000);
      }

      const det = detectorRef.current!;
      await det.ready();
      const sampler = new FrameSampler(video, det, {
        intervalMs: 400,
        maxSide: PROCESSING_MAX_SIDE,
        onResult: (res, capturedAt) => {
          lastResultRef.current = res;
          setResult(res);
          setResultAt(capturedAt);
          const cur = sessionRef.current;
          if (cur && !cur.processing) cur.processing = { width: res.frameWidth, height: res.frameHeight, maxSide: PROCESSING_MAX_SIDE };
          if (overlayRef.current) drawDetections(overlayRef.current, res.detections, res.frameWidth, res.frameHeight);
          if (res.detections.length && cur) void persistDetection(res, capturedAt, 'camera', cur);
          handlePoses(res, capturedAt);
        },
        onError: (e) => setError(`Detection error: ${e.message}`),
      });
      samplerRef.current = sampler;
      sampler.start();
      setPhase('scanning');
    } catch (e) {
      stopStream(stream, videoRef.current);
      streamRef.current = null;
      setError((e as Error).message);
      setPhase('idle');
      void permPromise.then(setPerm);
    }
  }, [flushMotion, persistDetection, ensureOpenCv, handlePoses]);

  // Stop the camera when the page is hidden; avoids a live camera in the background.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') void stopScan();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [stopScan]);

  // Redraw overlay on resize/rotation.
  useEffect(() => {
    const onResize = () => {
      const r = lastResultRef.current;
      if (r && overlayRef.current) drawDetections(overlayRef.current, r.detections, r.frameWidth, r.frameHeight);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const onStillImage = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      setError(null);
      try {
        const det = detectorRef.current!;
        const { gray, width, height, url } = await imageFileToGray(file);
        setStillUrl((old) => {
          if (old) URL.revokeObjectURL(old);
          return url;
        });
        const res = await det.detectGrayWhenFree(gray, width, height);
        setStillResult(res);
        requestAnimationFrame(() => {
          if (stillOverlayRef.current) drawDetections(stillOverlayRef.current, res.detections, width, height);
        });
        let s = sessionRef.current;
        if (!s && storeRef.current) {
          s = { ...newSession(null, { motion: 'n/a', orientation: 'n/a' }), status: 'completed', endedAt: Date.now() };
          await storeRef.current.putSession(s);
          setSavedSessions((await storeRef.current.listSessions()).length);
        }
        if (s && res.detections.length) {
          await persistDetection(res, Date.now(), 'still-image', s);
          if (!sessionRef.current) await storeRef.current?.putSession(s);
        }
      } catch (e) {
        setError(`Still image detection failed: ${(e as Error).message}`);
      } finally {
        if (fileRef.current) fileRef.current.value = '';
      }
    },
    [persistDetection],
  );

  const clearData = useCallback(async () => {
    if (!storeRef.current || phase !== 'idle') return;
    if (!window.confirm('Delete all HomeScore scan data stored on this device?')) return;
    await storeRef.current.clearAll();
    setSavedSessions(0);
    setSession(null);
    setCalibration(null);
    setFramePoses(null);
  }, [phase]);

  const cam = cameraSupport();
  const caps = motionCapabilities();
  const shown = phase === 'scanning' ? result : null;
  const m = motionStats?.lastMotion;
  const o = motionStats?.lastOrientation;

  return (
    <div className="scanner">
    <main className="app">
      <header className="bar">
        <a className="back" href="#/">
          ‹ HomeScore
        </a>
        <h1>Marker scanner</h1>
        <span className={`pill ${phase}`} data-testid="phase">
          {phase === 'scanning' ? 'Scanning' : phase === 'starting' ? 'Starting…' : phase === 'stopping' ? 'Stopping…' : 'Ready'}
        </span>
      </header>

      <section className="viewport">
        <video ref={videoRef} playsInline muted data-testid="video" />
        <canvas ref={overlayRef} className="overlay" />
        {phase === 'idle' && <div className="placeholder">Camera off</div>}
      </section>

      <div className="controls">
        {phase === 'scanning' || phase === 'stopping' ? (
          <button className="btn stop" onClick={() => void stopScan()} disabled={phase === 'stopping'}>
            Stop Scan
          </button>
        ) : (
          <button className="btn start" onClick={() => void startScan()} disabled={phase === 'starting'}>
            Start Scan
          </button>
        )}
        <button className="btn secondary" onClick={() => fileRef.current?.click()} disabled={detStats?.state !== 'ready'}>
          Detect in photo
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden data-testid="file" onChange={(e) => void onStillImage(e.target.files?.[0])} />
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {storeError && <p className="error">{storeError}</p>}

      <section className="card">
        <h2>
          Tags (tag36h11) <span data-testid="tag-count">{shown?.detections.length ?? 0}</span>
        </h2>
        {shown && shown.detections.length > 0 ? (
          <TagTable result={shown} />
        ) : (
          <p className="muted">{phase === 'scanning' ? 'Point the camera at a printed tag36h11 marker.' : 'Start a scan to detect markers.'}</p>
        )}
      </section>

      <PosePanel scanning={phase === 'scanning'} calibration={calibration} engine={poseEngine} engineError={poseError} frame={framePoses} />

      <CalibrationPanel
        scanning={phase === 'scanning'}
        result={shown}
        resultAt={resultAt}
        camera={toIdentity(cameraInfo)}
        tagSizeMm={tagSizeMm}
        onTagSizeChange={onTagSizeChange}
        calibration={calibration}
        onSave={saveCalibration}
        onDelete={deleteCalibration}
      />

      {stillUrl && (
        <section className="card">
          <h2>
            Photo result <span data-testid="still-count">{stillResult?.detections.length ?? 0}</span>
          </h2>
          <div className="still">
            <img src={stillUrl} alt="Selected" />
            <canvas ref={stillOverlayRef} className="overlay" />
          </div>
          {stillResult && stillResult.detections.length > 0 ? <TagTable result={stillResult} /> : <p className="muted">No tag36h11 markers found.</p>}
          <p className="muted small">
            No metric pose for photos: the calibration describes the live video stream, and photos use a different resolution, crop and processing.
          </p>
        </section>
      )}

      <section className="card">
        <h2>Motion</h2>
        <p className="muted small">Raw sensor readings. These are not a position estimate.</p>
        <dl className="grid">
          <dt>Acceleration (m/s²)</dt>
          <dd data-testid="accel">{m?.acceleration ? `${fmt(m.acceleration.x)}, ${fmt(m.acceleration.y)}, ${fmt(m.acceleration.z)}` : '–'}</dd>
          <dt>Incl. gravity (m/s²)</dt>
          <dd>
            {m?.accelerationIncludingGravity
              ? `${fmt(m.accelerationIncludingGravity.x)}, ${fmt(m.accelerationIncludingGravity.y)}, ${fmt(m.accelerationIncludingGravity.z)}`
              : '–'}
          </dd>
          <dt>Rotation rate (°/s) α β γ</dt>
          <dd>{m?.rotationRate ? `${fmt(m.rotationRate.alpha, 1)}, ${fmt(m.rotationRate.beta, 1)}, ${fmt(m.rotationRate.gamma, 1)}` : '–'}</dd>
          <dt>Orientation (°) α β γ</dt>
          <dd>{o ? `${fmt(o.alpha, 1)}, ${fmt(o.beta, 1)}, ${fmt(o.gamma, 1)}${o.absolute ? ' (abs)' : ''}` : '–'}</dd>
          <dt>Last sample</dt>
          <dd>{m ? new Date(m.t).toISOString().slice(11, 23) : '–'}</dd>
          <dt>Events (with data)</dt>
          <dd>
            motion {motionStats?.motionEvents ?? 0} ({motionStats?.motionWithData ?? 0}), orient {motionStats?.orientationEvents ?? 0} (
            {motionStats?.orientationWithData ?? 0})
          </dd>
        </dl>
      </section>

      <details className="card" open>
        <summary>Diagnostics</summary>
        <dl className="grid" data-testid="diagnostics">
          <dt>Secure context</dt>
          <dd>{String(cam.secureContext)}</dd>
          <dt>getUserMedia</dt>
          <dd>{cam.supported ? 'supported' : 'unsupported'}</dd>
          <dt>Camera</dt>
          <dd>{cameraInfo ? `${cameraInfo.width}×${cameraInfo.height} ${cameraInfo.facingMode ?? 'facing n/a'} ${fmt(cameraInfo.frameRate, 0)}fps` : '–'}</dd>
          <dt>Camera label</dt>
          <dd className="wrap">{cameraInfo?.label || '–'}</dd>
          <dt>WebAssembly / Worker</dt>
          <dd>
            {typeof WebAssembly !== 'undefined' ? 'yes' : 'no'} / {typeof Worker !== 'undefined' ? 'yes' : 'no'}
          </dd>
          <dt>Detector</dt>
          <dd data-testid="detector-state">{detStats?.state ?? '–'}</dd>
          <dt>Frames sent / dropped</dt>
          <dd>
            {detStats?.framesSubmitted ?? 0} / {detStats?.framesDropped ?? 0}
          </dd>
          <dt>Detect time</dt>
          <dd>{detStats?.lastProcessingMs != null ? `${detStats.lastProcessingMs.toFixed(0)} ms` : '–'}</dd>
          <dt>Detector frame</dt>
          <dd>{result ? `${result.frameWidth}×${result.frameHeight} gray` : '–'}</dd>
          <dt>DeviceMotionEvent</dt>
          <dd>
            {caps.motionEvent ? 'present' : 'absent'}
            {caps.motionNeedsPermission ? ', needs permission' : ''} · {perm?.motion ?? 'not requested'}
          </dd>
          <dt>DeviceOrientationEvent</dt>
          <dd>
            {caps.orientationEvent ? 'present' : 'absent'}
            {caps.orientationNeedsPermission ? ', needs permission' : ''} · {perm?.orientation ?? 'not requested'}
          </dd>
          <dt>OpenCV.js (local)</dt>
          <dd data-testid="opencv-state">
            {poseEngine}
            {poseRef.current.capabilities
              ? ` · solvePnP ${poseRef.current.method} · generic ${poseRef.current.capabilities.solvePnPGeneric ? 'yes' : 'no'} · refineLM ${poseRef.current.capabilities.refineLM ? 'yes' : 'no'}`
              : ''}
          </dd>
          <dt>Session poses</dt>
          <dd data-testid="pose-count">{session?.counts.poseEstimates ?? 0}</dd>
          <dt>IndexedDB</dt>
          <dd>{storeError ? 'error' : storeRef.current ? 'open' : 'opening'}</dd>
          <dt>Saved sessions</dt>
          <dd data-testid="saved-sessions">{savedSessions ?? '–'}</dd>
          <dt>Session</dt>
          <dd className="wrap" data-testid="session">
            {session
              ? `${session.id.slice(0, 8)} · ${session.status} · ${session.counts.detectionEvents} det events · ${session.counts.tagObservations} tags · ${session.counts.motionSamples} motion`
              : '–'}
          </dd>
        </dl>
        <button className="btn secondary small" onClick={() => void clearData()} disabled={phase !== 'idle'}>
          Delete local data
        </button>
        <p className="muted small">All video, images and sensor data stay on this device. Nothing is uploaded.</p>
      </details>
    </main>
    </div>
  );
}

function TagTable({ result }: { result: DetectionResult }) {
  return (
    <div className="tags" data-testid="tags">
      {result.detections.map((d, i) => (
        <div className="tag" key={`${d.id}-${i}`} data-testid="tag" data-tag-id={d.id}>
          <div className="tag-head">
            <strong>ID {d.id}</strong>
            <span>margin {d.decisionMargin.toFixed(1)}</span>
            <span>hamming {d.hamming}</span>
          </div>
          <div className="mono small">
            {d.corners.map((c, j) => (
              <span key={j}>
                p{j} ({c.x.toFixed(1)}, {c.y.toFixed(1)}){' '}
              </span>
            ))}
          </div>
        </div>
      ))}
      <p className="muted small">
        Pixel coordinates in the {result.frameWidth}×{result.frameHeight} detector frame · {result.processingTimeMs.toFixed(0)} ms. 2D detector output; metric pose
        (if calibrated) is shown below.
      </p>
    </div>
  );
}
