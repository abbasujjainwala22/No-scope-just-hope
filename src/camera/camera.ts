/** Rear camera capture via getUserMedia. Independent of detection/storage. */

export type CameraErrorKind =
  | 'insecure-context'
  | 'unsupported'
  | 'permission-denied'
  | 'not-found'
  | 'in-use'
  | 'constraints'
  | 'unknown';

export class CameraError extends Error {
  constructor(
    public readonly kind: CameraErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'CameraError';
  }
}

/** What we ask for. These are `ideal` constraints; the browser picks the nearest mode. */
export const CAMERA_REQUEST = { width: 1920, height: 1080, frameRate: 30 } as const;
/** Fallback ladder used when the browser rejects the preferred request. */
export const CAMERA_FALLBACKS = [
  { width: 1920, height: 1080, frameRate: 30 },
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
] as const;

export interface CameraInfo {
  /** Actual track resolution from getSettings() (not the request). */
  width: number;
  height: number;
  facingMode: string | null;
  label: string;
  frameRate: number | null;
  deviceId: string | null;
  zoom: number | null;
}

export interface RangeCap {
  min: number;
  max: number;
}

export interface CameraStartReport {
  requested: { width: number; height: number; frameRate: number };
  /** Constraint set that getUserMedia accepted (index into CAMERA_FALLBACKS, or 'any'). */
  acceptedConstraint: string;
  initial: { width: number; height: number; frameRate: number | null };
  capabilities: { width: RangeCap | null; height: RangeCap | null; frameRate: RangeCap | null; zoom: RangeCap | null } | null;
  upgrade: 'not-needed' | 'not-supported' | 'not-possible' | 'applied' | 'rejected' | 'no-change';
  upgradeError: string | null;
  zoomLocked: number | null;
  final: CameraInfo;
}

export function cameraSupport(): { supported: boolean; secureContext: boolean } {
  return {
    supported: typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia,
    secureContext: typeof window !== 'undefined' && window.isSecureContext,
  };
}

export function mapCameraError(err: unknown): CameraError {
  if (err instanceof CameraError) return err;
  const name = (err as { name?: string })?.name ?? '';
  const msg = (err as { message?: string })?.message ?? String(err);
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return new CameraError('permission-denied', 'Camera permission was denied. Allow camera access in browser/site settings and try again.');
    case 'NotFoundError':
    case 'OverconstrainedError':
      return new CameraError(name === 'NotFoundError' ? 'not-found' : 'constraints', `No suitable camera found (${name}).`);
    case 'NotReadableError':
    case 'AbortError':
      return new CameraError('in-use', 'The camera could not be started. It may be in use by another app.');
    default:
      return new CameraError('unknown', `Camera error: ${name ? name + ': ' : ''}${msg}`);
  }
}

/** Short honest label of an actual resolution ("1080p" only when the track really is ≥1080 lines). */
export function resolutionLabel(width: number, height: number): string {
  if (!width || !height) return 'unknown';
  const lines = Math.min(width, height);
  const tag = lines >= 2160 ? '2160p' : lines >= 1440 ? '1440p' : lines >= 1080 ? '1080p' : lines >= 720 ? '720p' : lines >= 480 ? '480p' : `${lines}p`;
  return `${width}×${height} (${tag})`;
}

export function isAtLeast1080(width: number, height: number): boolean {
  return Math.min(width, height) >= 1080 && Math.max(width, height) >= 1920;
}

export function videoConstraints(deviceId: string | null, step: { width: number; height: number; frameRate?: number }): MediaTrackConstraints {
  const c: MediaTrackConstraints = {
    width: { ideal: step.width },
    height: { ideal: step.height },
  };
  if (step.frameRate) c.frameRate = { ideal: step.frameRate };
  if (deviceId) c.deviceId = { exact: deviceId };
  else c.facingMode = { ideal: 'environment' };
  return c;
}

/**
 * Open the rear camera (or the chosen deviceId) requesting 1920×1080 @ 30 fps
 * as ideal constraints, falling back to 1280×720 and finally any camera.
 */
export async function openRearCamera(deviceId: string | null = null): Promise<{ stream: MediaStream; acceptedConstraint: string }> {
  const { supported, secureContext } = cameraSupport();
  if (!secureContext) {
    throw new CameraError('insecure-context', 'Camera requires HTTPS (or localhost). Open this page over https://.');
  }
  if (!supported) throw new CameraError('unsupported', 'This browser does not support camera access (getUserMedia).');

  let lastErr: unknown = null;
  for (let i = 0; i < CAMERA_FALLBACKS.length; i++) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(deviceId, CAMERA_FALLBACKS[i]), audio: false });
      return { stream, acceptedConstraint: `fallback[${i}] ${CAMERA_FALLBACKS[i].width}x${CAMERA_FALLBACKS[i].height}` };
    } catch (err) {
      lastErr = err;
      const name = (err as { name?: string })?.name;
      if (name !== 'OverconstrainedError' && name !== 'NotFoundError' && name !== 'TypeError') throw mapCameraError(err);
      // A missing exact deviceId should surface as not-found rather than silently switching cameras.
      if (deviceId && name === 'NotFoundError') throw mapCameraError(err);
    }
  }
  if (deviceId) throw mapCameraError(lastErr);
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    return { stream, acceptedConstraint: 'any' };
  } catch (err2) {
    throw mapCameraError(err2);
  }
}

type TrackCaps = MediaTrackCapabilities & { zoom?: { min?: number; max?: number } };
type TrackSettingsZ = MediaTrackSettings & { zoom?: number };

const rangeOf = (r: unknown): RangeCap | null => {
  const o = r as { min?: number; max?: number } | undefined;
  return o && typeof o.max === 'number' ? { min: o.min ?? 0, max: o.max } : null;
};

/**
 * Inspect capabilities and try applyConstraints() to reach 1920×1080 if the
 * camera advertises it but the browser started lower. Also pins zoom to 1×
 * (or the minimum) when zoom is controllable, so it stays fixed for the session.
 */
export async function upgradeAndLock(track: MediaStreamTrack): Promise<Omit<CameraStartReport, 'acceptedConstraint' | 'final'>> {
  const s0 = track.getSettings() as TrackSettingsZ;
  const initial = { width: s0.width ?? 0, height: s0.height ?? 0, frameRate: s0.frameRate ?? null };
  const caps = typeof track.getCapabilities === 'function' ? (track.getCapabilities() as TrackCaps) : null;
  const capabilities = caps
    ? { width: rangeOf(caps.width), height: rangeOf(caps.height), frameRate: rangeOf(caps.frameRate), zoom: rangeOf(caps.zoom) }
    : null;
  let upgrade: CameraStartReport['upgrade'];
  let upgradeError: string | null = null;
  const want = CAMERA_REQUEST;
  // Compare long/short sides so portrait-reported tracks are handled.
  const longSide = Math.max(initial.width, initial.height);
  const shortSide = Math.min(initial.width, initial.height);
  if (longSide >= want.width && shortSide >= want.height) upgrade = 'not-needed';
  else if (!capabilities || !capabilities.width || !capabilities.height || typeof track.applyConstraints !== 'function') upgrade = 'not-supported';
  else if (Math.max(capabilities.width.max, capabilities.height.max) < want.width || Math.min(capabilities.width.max, capabilities.height.max) < want.height)
    upgrade = 'not-possible';
  else {
    try {
      await track.applyConstraints({ width: { ideal: want.width }, height: { ideal: want.height }, frameRate: { ideal: want.frameRate } });
      const s1 = track.getSettings();
      upgrade = (s1.width ?? 0) * (s1.height ?? 0) > initial.width * initial.height ? 'applied' : 'no-change';
    } catch (e) {
      upgrade = 'rejected';
      upgradeError = (e as Error)?.message ?? String(e);
    }
  }
  let zoomLocked: number | null = null;
  if (capabilities?.zoom && typeof track.applyConstraints === 'function') {
    const z = Math.max(capabilities.zoom.min, Math.min(1, capabilities.zoom.max));
    try {
      await track.applyConstraints({ advanced: [{ zoom: z } as MediaTrackConstraintSet] });
      zoomLocked = (track.getSettings() as TrackSettingsZ).zoom ?? z;
    } catch {
      zoomLocked = null;
    }
  }
  return { requested: { ...want }, initial, capabilities, upgrade, upgradeError, zoomLocked };
}

export async function startCamera(deviceId: string | null = null): Promise<{ stream: MediaStream; report: CameraStartReport }> {
  const { stream, acceptedConstraint } = await openRearCamera(deviceId);
  const track = stream.getVideoTracks()[0];
  if (!track) {
    stream.getTracks().forEach((t) => t.stop());
    throw new CameraError('not-found', 'Camera stream has no video track.');
  }
  const r = await upgradeAndLock(track);
  return { stream, report: { ...r, acceptedConstraint, final: describeStream(stream)! } };
}

export async function attachStream(video: HTMLVideoElement, stream: MediaStream): Promise<void> {
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true; // required on iOS Safari to avoid fullscreen
  video.setAttribute('playsinline', '');
  await video.play();
}

export function describeStream(stream: MediaStream): CameraInfo | null {
  const track = stream.getVideoTracks()[0];
  if (!track) return null;
  const s = track.getSettings() as TrackSettingsZ;
  return {
    width: s.width ?? 0,
    height: s.height ?? 0,
    facingMode: s.facingMode ?? null,
    label: track.label,
    frameRate: s.frameRate ?? null,
    deviceId: s.deviceId ?? null,
    zoom: typeof s.zoom === 'number' ? s.zoom : null,
  };
}

export interface VideoInput {
  deviceId: string;
  label: string;
  /** Heuristic from the label only; browsers do not expose facing without opening. */
  likelyRear: boolean;
  /** iOS virtual multi-lens devices switch lenses automatically: unsuitable for calibration. */
  multiLens: boolean;
}

export function classifyLabel(label: string): { likelyRear: boolean; multiLens: boolean } {
  return {
    likelyRear: /back|rear|environment|facing back|후면|arrière|trasera|rück/i.test(label),
    multiLens: /dual|triple/i.test(label),
  };
}

/** Video inputs (labels are only populated after camera permission was granted). */
export async function listVideoInputs(): Promise<VideoInput[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all
    .filter((d) => d.kind === 'videoinput' && d.deviceId)
    .map((d) => ({ deviceId: d.deviceId, label: d.label || 'Camera', ...classifyLabel(d.label) }));
}

/** Stop every track and detach from the element. Safe to call repeatedly. */
export function stopStream(stream: MediaStream | null, video?: HTMLVideoElement | null): void {
  stream?.getTracks().forEach((t) => t.stop());
  if (video) {
    video.pause();
    video.srcObject = null;
  }
}
