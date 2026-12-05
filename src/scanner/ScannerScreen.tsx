import { useCallback, useEffect, useRef, useState } from 'react';
import {
  attachStream,
  cameraSupport,
  CAMERA_REQUEST,
  describeStream,
  isAtLeast1080,
  listVideoInputs,
  resolutionLabel,
  startCamera,
  stopStream,
  type CameraInfo,
  type CameraStartReport,
  type VideoInput,
} from '../camera/camera';
import { AprilTagClient, DEFAULT_DETECTOR_PARAMS, type DetectorStats } from '../detection/aprilTagClient';
import { FrameSampler, imageFileToGray, type FrameMeta } from '../detection/frameSampler';
import { edgeCategory, edgeGuidance, frameAdvice, meanEdgePx } from '../detection/tagQuality';
import type { DetectionResult } from '../detection/types';
import type { MeasurementRecord } from '../measurement/measurementLog';
import { CheckerboardPanel } from '../ui/CheckerboardPanel';
import { MeasurementPanel } from '../ui/MeasurementPanel';
import type { CheckerboardCalibration } from '../geometry/types';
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

/** Longest side of the frame handed to the detector (and to solvePnP). Never upscaled. */
const PROCESSING_MAX_SIDE = 1920;
const DEFAULT_TAG_SIZE_MM = 100;

const toIdentity = (c: CameraInfo | null): CameraIdentity | null =>
  c && { deviceId: c.deviceId, label: c.label, facingMode: c.facingMode, trackWidth: c.width, trackHeight: c.height, zoom: c.zoom };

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
  const [cameraReport, setCameraReport] = useState<CameraStartReport | null>(null);
  const [videoInputs, setVideoInputs] = useState<VideoInput[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string | null>(null);
  const [frameMeta, setFrameMeta] = useState<FrameMeta | null>(null);
  const [adaptiveLog, setAdaptiveLog] = useState<string | null>(null);
  const [missStats, setMissStats] = useState<{ frames: number; empty: number }>({ frames: 0, empty: 0 });
  const [measurements, setMeasurements] = useState<MeasurementRecord[]>([]);
  const [calLocked, setCalLocked] = useState(false);
  const boardPreviewRef = useRef<{ corners: { x: number; y: number }[]; w: number; h: number } | null>(null);
  const missWindow = useRef<boolean[]>([]);
  const lockRef = useRef(false);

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
      const cam = await s.getSetting<string>(SETTING_KEYS.selectedCameraId);
      if (typeof cam === 'string' && cam) setSelectedCameraId(cam);
      setMeasurements(await s.listMeasurements());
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

  const saveCheckerboard = useCallback(async (cal: CheckerboardCalibration) => {
    const store = storeRef.current;
    if (!store) throw new Error('Local storage unavailable; calibration not saved.');
    await store.putCalibration(cal);
    await store.putSetting(SETTING_KEYS.activeCalibrationId, cal.id);
    poseRef.current.resetHistory();
    setCalibration(cal);
    if (sessionRef.current) sessionRef.current.calibrationId = cal.id;
  }, []);

  const loadCv = useCallback(async () => {
    await poseRef.current.load();
    setPoseEngine('ready');
    return poseRef.current.cv!;
  }, []);

  /** Calibration in progress: keep processing resolution and camera fixed. */
  const onLockChange = useCallback((locked: boolean) => {
    lockRef.current = locked;
    setCalLocked(locked);
    if (samplerRef.current) samplerRef.current.locked = locked;
  }, []);

  const onBoardPreview = useCallback((corners: { x: number; y: number }[] | null, w: number, h: number) => {
    boardPreviewRef.current = corners ? { corners, w, h } : null;
  }, []);

  const grabGray = useCallback(() => samplerRef.current?.grabGray() ?? null, []);

  const saveMeasurement = useCallback(async (r: MeasurementRecord) => {
    const store = storeRef.current;
    if (!store) throw new Error('Local storage unavailable');
    await store.putMeasurement(r);
    setMeasurements(await store.listMeasurements());
  }, []);

  const clearMeasurements = useCallback(async () => {
    if (!window.confirm('Delete all logged measurements on this device?')) return;
    await storeRef.current?.clearMeasurements();
    setMeasurements([]);
  }, []);

  // Boot: load the WASM detector early and open local storage.
  useEffect(() => {
    const det = new AprilTagClient('tag36h11', 0, DEFAULT_DETECTOR_PARAMS);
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
    drawOverlay(res, valid.map((p) => p.reprojection.projectedPx));
  }, []);

  /** Single place that paints the live overlay (tags, reprojected corners, checkerboard preview). */
  const drawOverlay = (res: DetectionResult, reprojected: { x: number; y: number }[][] = []) => {
    if (!overlayRef.current) return;
    const b = boardPreviewRef.current;
    const extra = b && b.w === res.frameWidth && b.h === res.frameHeight ? [...reprojected, b.corners] : reprojected;
    drawDetections(overlayRef.current, res.detections, res.frameWidth, res.frameHeight, extra);
  };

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

  const selectedCameraRef = useRef<string | null>(null);
  selectedCameraRef.current = selectedCameraId;

  const startScan = useCallback(async () => {
    setError(null);
    // iOS: requestPermission must start inside the tap handler, before any await.
    const permPromise = requestMotionPermission();
    setPhase('starting');
    let stream: MediaStream | null = null;
    try {
      let started: Awaited<ReturnType<typeof startCamera>>;
      try {
        started = await startCamera(selectedCameraRef.current);
      } catch (e) {
        // A remembered camera may no longer exist: fall back to the default rear camera once.
        if (!selectedCameraRef.current) throw e;
        started = await startCamera(null);
      }
      stream = started.stream;
      streamRef.current = stream;
      setCameraReport(started.report);
      const video = videoRef.current!;
      await attachStream(video, stream);
      const info = describeStream(stream);
      setCameraInfo(info);
      cameraIdRef.current = toIdentity(info);
      // Device labels are only available after permission was granted.
      listVideoInputs()
        .then(setVideoInputs)
        .catch(() => setVideoInputs([]));
      missWindow.current = [];
      setMissStats({ frames: 0, empty: 0 });
      poseRef.current.resetHistory();
      if (calibrationRef.current) ensureOpenCv();

      const p = await permPromise;
      setPerm(p);
      const s = newSession(info, p);
      s.calibrationId = calibrationRef.current?.id ?? null;
      s.tagSizeMm = tagSizeRef.current;
      s.cameraReport = started.report;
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
        adaptive: true,
        onResult: (res, capturedAt, meta) => {
          lastResultRef.current = res;
          setResult(res);
          setResultAt(capturedAt);
          setFrameMeta(meta);
          if (meta.adaptiveChange) setAdaptiveLog(`${new Date().toISOString().slice(11, 19)} ${meta.adaptiveChange}`);
          const w = missWindow.current;
          w.push(res.detections.length === 0);
          if (w.length > 20) w.shift();
          setMissStats({ frames: w.length, empty: w.filter(Boolean).length });
          const cur = sessionRef.current;
          if (cur && !cur.processing) cur.processing = { width: res.frameWidth, height: res.frameHeight, maxSide: PROCESSING_MAX_SIDE };
          drawOverlay(res);
          if (res.detections.length && cur) void persistDetection(res, capturedAt, 'camera', cur);
          handlePoses(res, capturedAt);
        },
        onError: (e) => setError(`Detection error: ${e.message}`),
      });
      sampler.locked = lockRef.current;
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

  /** Switch camera: persisted, and restarts the stream if scanning. Blocked during calibration. */
  const selectCamera = useCallback(
    async (id: string) => {
      if (lockRef.current) return;
      const v = id || null;
      setSelectedCameraId(v);
      selectedCameraRef.current = v;
      await storeRef.current?.putSetting(SETTING_KEYS.selectedCameraId, v);
      if (streamRef.current) {
        await stopScan();
        await startScan();
      }
    },
    [stopScan, startScan],
  );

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

      {videoInputs.length > 1 && (
        <label className="field">
          <span>Camera {calLocked ? '(locked during calibration)' : ''}</span>
          <select
            value={selectedCameraId ?? ''}
            onChange={(e) => void selectCamera(e.target.value)}
            disabled={calLocked || phase === 'starting' || phase === 'stopping'}
            data-testid="camera-select"
          >
            <option value="">Default rear camera</option>
            {videoInputs.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label}
                {d.likelyRear ? '' : ' (may be front)'}
                {d.multiLens ? ' (auto-switching multi-lens)' : ''}
              </option>
            ))}
          </select>
          {videoInputs.find((d) => d.deviceId === (selectedCameraId ?? cameraInfo?.deviceId))?.multiLens && (
            <span className="warn small">
              This virtual multi-lens camera can switch lenses on its own, which invalidates calibration. Prefer a single lens such as "Back Camera".
            </span>
          )}
        </label>
      )}
      {cameraInfo && !isAtLeast1080(cameraInfo.width, cameraInfo.height) && phase === 'scanning' && (
        <p className="warn small" data-testid="res-warning">
          Camera is running at {resolutionLabel(cameraInfo.width, cameraInfo.height)}, below the requested 1920×1080. Small tags will be harder to detect.
        </p>
      )}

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
          <>
            <TagTable result={shown} />
            {shown.detections.map((d) => {
              const g = edgeGuidance(meanEdgePx(d.corners));
              return g ? (
                <p key={`g${d.id}`} className="warn small" data-testid="size-guidance">
                  ID {d.id}: {g}
                </p>
              ) : null;
            })}
          </>
        ) : (
          <>
            <p className="muted">{phase === 'scanning' ? 'Point the camera at a printed tag36h11 marker.' : 'Start a scan to detect markers.'}</p>
            {phase === 'scanning' && frameMeta && (
              <div className="small" data-testid="miss-guidance">
                <p className="muted">
                  No tag in {missStats.empty}/{missStats.frames} recent frames. If a tag is visible but not detected it is likely too small (under ~60 px
                  across), blurred, cut off, glared or poorly lit. Move closer, use a larger print, or add even light.
                </p>
                {frameAdvice(frameMeta.quality).map((a) => (
                  <p key={a} className="warn small">
                    {a}
                  </p>
                ))}
              </div>
            )}
          </>
        )}
      </section>

      <PosePanel scanning={phase === 'scanning'} calibration={calibration} engine={poseEngine} engineError={poseError} frame={framePoses} />

      <MeasurementPanel
        frame={phase === 'scanning' ? framePoses : null}
        calibration={calibration}
        cameraLabel={cameraInfo?.label ?? ''}
        records={measurements}
        newId={newSessionId}
        onSave={saveMeasurement}
        onClear={clearMeasurements}
      />

      <CheckerboardPanel
        scanning={phase === 'scanning'}
        camera={toIdentity(cameraInfo)}
        grab={grabGray}
        loadCv={loadCv}
        newId={newSessionId}
        onSave={saveCheckerboard}
        onLockChange={onLockChange}
        onPreview={onBoardPreview}
      />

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
        onLockChange={onLockChange}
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
          <dt>Requested</dt>
          <dd>
            {CAMERA_REQUEST.width}×{CAMERA_REQUEST.height} @ {CAMERA_REQUEST.frameRate} fps (ideal)
          </dd>
          <dt>Actual camera</dt>
          <dd data-testid="cam-actual">
            {cameraInfo ? `${resolutionLabel(cameraInfo.width, cameraInfo.height)} · ${fmt(cameraInfo.frameRate, 0)} fps · ${cameraInfo.facingMode ?? 'facing n/a'}` : '–'}
          </dd>
          <dt>Camera start</dt>
          <dd className="wrap small" data-testid="cam-report">
            {cameraReport
              ? `accepted ${cameraReport.acceptedConstraint} · initial ${cameraReport.initial.width}×${cameraReport.initial.height} · upgrade ${cameraReport.upgrade}${cameraReport.upgradeError ? ` (${cameraReport.upgradeError})` : ''}`
              : '–'}
          </dd>
          <dt>Capabilities</dt>
          <dd className="wrap small">
            {cameraReport?.capabilities
              ? `max ${cameraReport.capabilities.width?.max ?? '?'}×${cameraReport.capabilities.height?.max ?? '?'} · fps ≤ ${cameraReport.capabilities.frameRate?.max ?? '?'} · zoom ${cameraReport.capabilities.zoom ? `${cameraReport.capabilities.zoom.min}–${cameraReport.capabilities.zoom.max}` : 'n/a'}`
              : cameraReport
                ? 'getCapabilities() not available'
                : '–'}
          </dd>
          <dt>Zoom</dt>
          <dd>{cameraInfo?.zoom != null ? `${cameraInfo.zoom}×${cameraReport?.zoomLocked != null ? ' (locked)' : ''}` : 'not exposed'}</dd>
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
          <dt>Processing frame</dt>
          <dd data-testid="proc-res">
            {result ? `${result.frameWidth}×${result.frameHeight} gray` : '–'}
            {frameMeta ? ` from ${frameMeta.sourceWidth}×${frameMeta.sourceHeight} video (limit ${frameMeta.maxSide} px, never upscaled)` : ''}
          </dd>
          <dt>Detector params</dt>
          <dd className="small">
            decimate {DEFAULT_DETECTOR_PARAMS.quadDecimate} · sigma {DEFAULT_DETECTOR_PARAMS.quadSigma} · refineEdges {String(DEFAULT_DETECTOR_PARAMS.refineEdges)} · sharpening{' '}
            {DEFAULT_DETECTOR_PARAMS.decodeSharpening}
          </dd>
          <dt>Adaptive mode</dt>
          <dd className="small" data-testid="adaptive">
            {frameMeta ? `every ${frameMeta.intervalMs} ms · capture ${frameMeta.captureMs.toFixed(0)} ms${calLocked ? ' · resolution locked (calibrating)' : ''}` : '–'}
            {adaptiveLog ? ` · last: ${adaptiveLog}` : ''}
          </dd>
          <dt>Frame quality</dt>
          <dd className="small">
            {frameMeta
              ? `mean ${frameMeta.quality.mean.toFixed(0)} · contrast σ ${frameMeta.quality.std.toFixed(0)} · sharpness ${frameMeta.quality.sharpness.toFixed(1)} · clipped ${(frameMeta.quality.clipped * 100).toFixed(0)}%`
              : '–'}
          </dd>
          <dt>Missed frames</dt>
          <dd>{missStats.frames ? `${missStats.empty}/${missStats.frames} recent frames without a tag` : '–'}</dd>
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
            <span data-testid="edge-px" className={`edge ${edgeCategory(meanEdgePx(d.corners))}`}>
              edge {meanEdgePx(d.corners).toFixed(0)} px ({edgeCategory(meanEdgePx(d.corners))})
            </span>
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
        Pixel coordinates in the {result.frameWidth}×{result.frameHeight} detector frame · {result.processingTimeMs.toFixed(0)} ms. Mean edge{' '}
        {(result.detections.reduce((s, d) => s + meanEdgePx(d.corners), 0) / Math.max(1, result.detections.length)).toFixed(0)} px. Edge categories (heuristic): under 60
        px insufficient/borderline, 60–99 marginal, 100+ better. 2D detector output; metric pose (if calibrated) is shown below.
      </p>
    </div>
  );
}
