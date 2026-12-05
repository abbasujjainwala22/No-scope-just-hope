import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { buildFovCalibration } from '../../calibration/quickCalibration';
import { attachStream, describeStream, openRearCamera, stopStream } from '../../camera/camera';
import { Button, Card, Field, Screen, inputClass } from '../../components/ui';
import { AprilTagClient, DEFAULT_DETECTOR_PARAMS } from '../../detection/aprilTagClient';
import { fitWithin, rgbaToGrayscale } from '../../detection/grayscale';
import { extractFeatures, reconstructFeatures, type PhotoFeatures } from '../../geometry/photoFeatures';
import { cameraRay, makeFootprint, registerPhoto, triangulateCorner, type CameraRay, type MeasuredCorner, type RigidPose } from '../../geometry/photogrammetry';
import type { CameraIdentity, FrameIntrinsics, Vec3T } from '../../geometry/types';
import { now } from '../../lib/util';
import { loadOpenCv } from '../../pose/opencv';
import { PoseService } from '../../pose/poseService';
import { useHome, useStore } from '../../store';
import type { Floor, Home, Room } from '../../types';

const DEFAULT_FOV = 53;

interface PhotoPose {
  camera: RigidPose;
  intrinsics: FrameIntrinsics;
  features: PhotoFeatures | null;
  tagRangeMm: number;
}

function fovKey(camera: CameraIdentity) {
  return `homescore.map.fov:${camera.deviceId || camera.label}:${camera.trackWidth}x${camera.trackHeight}`;
}

export default function RoomMapPage() {
  const { homeId, roomId } = useParams();
  const { loading } = useStore();
  const home = useHome(homeId);
  const room = home?.rooms.find((entry) => entry.id === roomId);
  const floor = home?.floors.find((entry) => entry.id === room?.floorId);
  if (loading) return null;
  if (!home || !room || !floor) return <Navigate to="/" replace />;
  return <RoomMap key={room.id} home={home} room={room} floor={floor} />;
}

function RoomMap({ home, room, floor }: { home: Home; room: Room; floor: Floor }) {
  const { updateHome } = useStore();
  const navigate = useNavigate();
  const planLink = `/home/${home.id}/plan?floor=${floor.id}`;
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<{ detector: AprilTagClient; pose: PoseService } | null>(null);
  const [camera, setCamera] = useState<CameraIdentity | null>(null);
  const [phase, setPhase] = useState<'opening' | 'ready' | 'error'>('opening');
  const [error, setError] = useState('');
  const [fov, setFov] = useState(String(DEFAULT_FOV));
  const [size, setSize] = useState(String(floor.anchors?.tagSizeMm ?? 95.5));
  const [anchors, setAnchors] = useState(floor.anchors ?? null);
  const [corners, setCorners] = useState<MeasuredCorner[]>([]);
  const [ceiling, setCeiling] = useState<MeasuredCorner | null>(null);
  const [target, setTarget] = useState<'floor' | 'ceiling'>('floor');
  const [firstView, setFirstView] = useState<{ ray: CameraRay; photo: PhotoPose } | null>(null);
  const [photo, setPhoto] = useState<PhotoPose | null>(null);
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false);
  const format = useRef<[number, number] | null>(null);
  const operation = useRef(false);
  const scene = useRef<Vec3T[]>([]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const detector = new AprilTagClient('tag36h11', 0, { ...DEFAULT_DETECTOR_PARAMS, quadDecimate: 1 });
    const pose = new PoseService();
    const engine = { detector, pose };
    engineRef.current = engine;
    let opened: MediaStream | null = null;
    let alive = true;
    // Both engines can initialise while the user grants camera access.
    const enginesReady = Promise.all([detector.ready(), pose.load()]);
    void enginesReady.catch(() => {});
    void (async () => {
      try {
        opened = await openRearCamera();
        if (!alive) return stopStream(opened);
        await attachStream(video, opened);
        const info = describeStream(opened);
        if (!info) throw new Error('No active camera track.');
        await enginesReady;
        if (!alive) return;
        const identity = { ...info, trackWidth: info.width, trackHeight: info.height };
        setCamera(identity);
        try {
          const saved = localStorage.getItem(fovKey(identity));
          if (saved && Number(saved) > 0 && Number(saved) < 180) setFov(saved);
        } catch {
          // Camera capture can work when browser storage is unavailable.
        }
        setPhase('ready');
      } catch (cause) {
        if (!alive) return;
        stopStream(opened, video);
        setPhase('error');
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
    return () => {
      alive = false;
      if (engineRef.current === engine) engineRef.current = null;
      detector.dispose();
      stopStream(opened, video);
    };
  }, []);

  const fovDeg = Number(fov);
  const tagSizeMm = Number(size);
  const validSettings = fovDeg > 0 && fovDeg < 180 && Number.isFinite(tagSizeMm) && tagSizeMm > 0;
  const takePhoto = async () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const engine = engineRef.current;
    if (operation.current || !video?.videoWidth || !canvas || !engine || !camera || !validSettings) return;
    operation.current = true;
    setBusy(true);
    setError('');
    try {
      const { width, height } = fitWithin(video.videoWidth, video.videoHeight, 1600);
      if (format.current && (width !== format.current[0] || height !== format.current[1])) {
        throw new Error('The camera frame changed. Return the phone to the original orientation.');
      }
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Camera frame could not be read.');
      context.drawImage(video, 0, 0, width, height);
      const gray = rgbaToGrayscale(context.getImageData(0, 0, width, height).data, width, height);
      const capturedAt = Date.now();
      const detection = await engine.detector.detectGrayWhenFree(gray.slice(), width, height);
      if (engineRef.current !== engine) return;
      const calibration = buildFovCalibration(camera, width, height, fovDeg, tagSizeMm);
      const poses = engine.pose.estimate(detection, capturedAt, calibration, camera, tagSizeMm);
      if (!poses.intrinsics) throw new Error(poses.blocked ?? 'Camera calibration is unavailable.');
      const observations = poses.outcomes.flatMap((out) => out.ok ? [out.pose] : []);
      const registered = registerPhoto(anchors, observations);
      if ('error' in registered) {
        const rejected = !observations.length ? poses.outcomes.find((out) => !out.ok) : undefined;
        throw new Error(rejected && !rejected.ok ? `${registered.error} Tag #${rejected.tagId}: ${rejected.reason}` : registered.error);
      }
      let features: PhotoFeatures | null = null;
      try {
        features = extractFeatures(await loadOpenCv(), gray, width, height);
      } catch {
        // Hand-marked triangulation remains available if feature extraction fails.
      }
      if (engineRef.current !== engine) return;
      format.current = [width, height];
      setLocked(true);
      setAnchors(registered.anchors);
      setPhoto({ camera: registered.camera, intrinsics: poses.intrinsics, features,
        tagRangeMm: Math.min(...observations.map((observation) => observation.distanceMm)) });
      try {
        localStorage.setItem(fovKey(camera), String(fovDeg));
      } catch {
        // Use the entered setting for this session even if persistence fails.
      }
    } catch (cause) {
      if (engineRef.current === engine) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (engineRef.current === engine) setBusy(false);
      operation.current = false;
    }
  };

  const mark = async (event: MouseEvent<HTMLCanvasElement>) => {
    if (!photo || operation.current) return;
    const box = event.currentTarget.getBoundingClientRect();
    const point = { x: (event.clientX - box.left) * photo.intrinsics.width / box.width,
      y: (event.clientY - box.top) * photo.intrinsics.height / box.height };
    const ray = cameraRay(photo.camera, photo.intrinsics, point);
    setPhoto(null);
    setError('');
    if (!firstView) {
      setFirstView({ ray, photo });
      return;
    }
    const intersection = triangulateCorner(firstView.ray, ray);
    if ('error' in intersection) {
      setError(intersection.error);
      return;
    }
    const engine = engineRef.current;
    operation.current = true;
    setBusy(true);
    try {
      const cv = await loadOpenCv();
      if (engineRef.current !== engine) return;
      scene.current = [...scene.current, ...reconstructFeatures(cv, firstView.photo, photo)].slice(-3000);
    } catch {
      // One failed texture match does not erase valid geometry.
    } finally {
      operation.current = false;
      if (engineRef.current === engine) setBusy(false);
    }
    if (engineRef.current !== engine) return;
    if (target === 'ceiling') {
      setCeiling(intersection);
      setTarget('floor');
    } else {
      setCorners((list) => [...list, intersection]);
    }
    setFirstView(null);
  };

  const save = () => {
    if (!anchors || firstView || photo || busy) return;
    const reconstruction = makeFootprint(corners, ceiling, scene.current);
    if ('error' in reconstruction) {
      setError(reconstruction.error);
      return;
    }
    updateHome(home.id, (current) => ({
      ...current,
      floors: current.floors.map((f) => f.id === floor.id ? { ...f, anchors } : f),
      rooms: current.rooms.map((r) => r.id === room.id ? { ...r, footprint: reconstruction.footprint, updatedAt: now() } : r),
    }));
    navigate(planLink);
  };

  const resetDraft = () => {
    if ((corners.length || firstView || ceiling) && !window.confirm('Discard the current draft and change the FOV?')) return;
    setLocked(false);
    setAnchors(floor.anchors ?? null);
    setCorners([]);
    setCeiling(null);
    setTarget('floor');
    setFirstView(null);
    setPhoto(null);
    setError('');
    format.current = null;
    scene.current = [];
    engineRef.current?.pose.resetHistory();
  };

  const label = target === 'ceiling' ? 'ceiling point' : `floor corner ${corners.length + 1}`;
  return (
    <Screen title={`Map ${room.name}`} subtitle={floor.name} back={planLink}>
      <div className="grid gap-3">
        <Card className="grid grid-cols-2 gap-3">
          <Field label="Landscape FOV (°)">
            <input className={inputClass} type="number" step="any" value={fov} disabled={locked || busy} onChange={(e) => setFov(e.target.value)} />
          </Field>
          <Field label="Printed tag side (mm)">
            <input className={inputClass} type="number" step="any" value={size} disabled={!!floor.anchors || locked || busy} onChange={(e) => setSize(e.target.value)} />
          </Field>
          <p className="col-span-2 text-xs text-slate-600">Set the FOV for this camera and lens before the first photo. Keep the first tag upright, flat and fixed to a wall.</p>
          {locked && <Button className="col-span-2" variant="ghost" disabled={busy} onClick={resetDraft}>Restart with different FOV</Button>}
        </Card>

        <div className="overflow-hidden rounded-xl bg-slate-950">
          <video ref={videoRef} muted playsInline className={photo ? 'hidden' : 'block w-full min-h-40'} />
          <canvas ref={canvasRef} onClick={(event) => void mark(event)} className={photo ? 'block w-full cursor-crosshair touch-manipulation' : 'hidden'}
            aria-label="Captured photo. Tap the exact point to measure." />
        </div>
        <p className="text-sm text-slate-700" role="status">
          {phase === 'opening' ? 'Opening camera and OpenCV…'
            : photo ? `Tap the exact ${label} in this photo.`
              : firstView ? `Step sideways roughly 0.3–0.6 m. Take another photo of the same ${label} and a mapped tag.`
                : `Take a photo of ${label} and a tag. Mark floor corners in order around the room.`}
        </p>
        {photo && <p className="text-xs text-slate-500">Closest detected tag · {(photo.tagRangeMm / 1000).toFixed(2)} m from the camera</p>}
        {error && <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900" role="alert">{error}</p>}
        {photo ? <Button variant="secondary" onClick={() => setPhoto(null)}>Return to camera</Button>
          : <Button disabled={phase !== 'ready' || busy || !validSettings} onClick={() => void takePhoto()}>
            {busy ? 'Processing photo…' : firstView ? 'Take second photo' : 'Take photo'}
          </Button>}
        {firstView && !busy && <Button variant="ghost" onClick={() => { setFirstView(null); setPhoto(null); setError(''); }}>Restart this point</Button>}

        <Card>
          <p className="font-medium">{corners.length} floor corners{ceiling ? ' · ceiling measured' : ''}</p>
          <p className="mt-1 text-xs text-slate-600">
            {anchors ? `Floor anchor #${anchors.originTagId} · ${Object.keys(anchors.tags).length} linked tags.` : 'First photo establishes the floor origin.'}
            {' '}To move to another room, take an overlapping photo that shows a linked tag and the next tag, then return to the camera.
          </p>
          <div className="mt-2 flex flex-wrap gap-1">
            {!!corners.length && !firstView && !photo && !busy &&
              <Button variant="ghost" onClick={() => { setCorners((list) => list.slice(0, -1)); setError(''); }}>Undo corner</Button>}
            {corners.length >= 3 && !firstView && !photo && !busy &&
              <Button variant="ghost" onClick={() => { setTarget((value) => value === 'floor' ? 'ceiling' : 'floor'); setError(''); }}>
                {target === 'floor' ? ceiling ? 'Remeasure ceiling' : 'Measure ceiling' : 'Mark floor corners'}
              </Button>}
            {ceiling && !firstView && !photo && !busy &&
              <Button variant="ghost" onClick={() => { setCeiling(null); setTarget('floor'); setError(''); }}>Remove ceiling</Button>}
          </div>
        </Card>
        <Button variant="secondary" disabled={corners.length < 3 || !!firstView || !!photo || busy} onClick={save}>
          Save room to floor plan
        </Button>
      </div>
    </Screen>
  );
}
