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

export interface CameraInfo {
  width: number;
  height: number;
  facingMode: string | null;
  label: string;
  frameRate: number | null;
  deviceId: string | null;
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

/** Open the rear camera. Falls back to any camera if no rear camera matches. */
export async function openRearCamera(): Promise<MediaStream> {
  const { supported, secureContext } = cameraSupport();
  if (!secureContext) {
    throw new CameraError('insecure-context', 'Camera requires HTTPS (or localhost). Open this page over https://.');
  }
  if (!supported) throw new CameraError('unsupported', 'This browser does not support camera access (getUserMedia).');

  const video: MediaTrackConstraints = {
    facingMode: { ideal: 'environment' },
    width: { ideal: 1280 },
    height: { ideal: 720 },
  };
  try {
    return await navigator.mediaDevices.getUserMedia({ video, audio: false });
  } catch (err) {
    const name = (err as { name?: string })?.name;
    if (name === 'OverconstrainedError' || name === 'NotFoundError') {
      try {
        return await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } catch (err2) {
        throw mapCameraError(err2);
      }
    }
    throw mapCameraError(err);
  }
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
  const s = track.getSettings();
  return {
    width: s.width ?? 0,
    height: s.height ?? 0,
    facingMode: s.facingMode ?? null,
    label: track.label,
    frameRate: s.frameRate ?? null,
    deviceId: s.deviceId ?? null,
  };
}

/** Stop every track and detach from the element. Safe to call repeatedly. */
export function stopStream(stream: MediaStream | null, video?: HTMLVideoElement | null): void {
  stream?.getTracks().forEach((t) => t.stop());
  if (video) {
    video.pause();
    video.srcObject = null;
  }
}
