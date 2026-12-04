/**
 * DeviceMotion / DeviceOrientation collection.
 *
 * Readings are raw sensor values (m/s², deg/s, degrees). They are NOT a
 * position: integrating accelerometer data drifts within seconds, so nothing
 * here derives distance or location from them.
 */

export interface Vec3 {
  x: number | null;
  y: number | null;
  z: number | null;
}

export interface MotionSample {
  kind: 'motion';
  /** Wall clock, ms since epoch (performance.timeOrigin + event.timeStamp). */
  t: number;
  /** Monotonic event timestamp, ms (DOMHighResTimeStamp). */
  monoT: number;
  acceleration: Vec3 | null;
  accelerationIncludingGravity: Vec3 | null;
  /** deg/s around device axes: alpha (z), beta (x), gamma (y). */
  rotationRate: { alpha: number | null; beta: number | null; gamma: number | null } | null;
  intervalMs: number | null;
}

export interface OrientationSample {
  kind: 'orientation';
  t: number;
  monoT: number;
  alpha: number | null;
  beta: number | null;
  gamma: number | null;
  absolute: boolean;
}

export type SensorSample = MotionSample | OrientationSample;

export type SensorPermission = 'not-required' | 'granted' | 'denied' | 'unsupported' | 'unknown';

export interface MotionCapabilities {
  secureContext: boolean;
  motionEvent: boolean;
  orientationEvent: boolean;
  /** iOS 13+ exposes static requestPermission() on both event classes. */
  motionNeedsPermission: boolean;
  orientationNeedsPermission: boolean;
}

type PermissionCapable = { requestPermission?: () => Promise<'granted' | 'denied' | 'default'> };

export function motionCapabilities(): MotionCapabilities {
  const hasMotion = typeof window !== 'undefined' && 'DeviceMotionEvent' in window;
  const hasOrient = typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;
  return {
    secureContext: typeof window !== 'undefined' && window.isSecureContext,
    motionEvent: hasMotion,
    orientationEvent: hasOrient,
    motionNeedsPermission:
      hasMotion && typeof (DeviceMotionEvent as unknown as PermissionCapable).requestPermission === 'function',
    orientationNeedsPermission:
      hasOrient && typeof (DeviceOrientationEvent as unknown as PermissionCapable).requestPermission === 'function',
  };
}

async function requestOne(supported: boolean, needs: boolean, ctor: unknown): Promise<SensorPermission> {
  if (!supported) return 'unsupported';
  if (!needs) return 'not-required';
  try {
    const r = await (ctor as PermissionCapable).requestPermission!();
    return r === 'granted' ? 'granted' : 'denied';
  } catch {
    // Thrown when not called from a user gesture, or on insecure origins.
    return 'denied';
  }
}

/**
 * Must be invoked synchronously from a user gesture (click/tap) on iOS.
 * Both requestPermission() calls are started before any await so neither
 * loses transient user activation.
 */
export function requestMotionPermission(): Promise<{ motion: SensorPermission; orientation: SensorPermission }> {
  const caps = motionCapabilities();
  const m = requestOne(caps.motionEvent, caps.motionNeedsPermission, caps.motionEvent ? DeviceMotionEvent : null);
  const o = requestOne(
    caps.orientationEvent,
    caps.orientationNeedsPermission,
    caps.orientationEvent ? DeviceOrientationEvent : null,
  );
  return Promise.all([m, o]).then(([motion, orientation]) => ({ motion, orientation }));
}

const vec = (v: { x: number | null; y: number | null; z: number | null } | null | undefined): Vec3 | null =>
  v ? { x: v.x ?? null, y: v.y ?? null, z: v.z ?? null } : null;

export function toMotionSample(e: DeviceMotionEvent, timeOrigin = performance.timeOrigin): MotionSample {
  const r = e.rotationRate;
  return {
    kind: 'motion',
    t: timeOrigin + e.timeStamp,
    monoT: e.timeStamp,
    acceleration: vec(e.acceleration),
    accelerationIncludingGravity: vec(e.accelerationIncludingGravity),
    rotationRate: r ? { alpha: r.alpha ?? null, beta: r.beta ?? null, gamma: r.gamma ?? null } : null,
    intervalMs: Number.isFinite(e.interval) ? e.interval : null,
  };
}

export function toOrientationSample(e: DeviceOrientationEvent, timeOrigin = performance.timeOrigin): OrientationSample {
  return {
    kind: 'orientation',
    t: timeOrigin + e.timeStamp,
    monoT: e.timeStamp,
    alpha: e.alpha ?? null,
    beta: e.beta ?? null,
    gamma: e.gamma ?? null,
    absolute: !!e.absolute,
  };
}

/** True if the sample contains at least one real number (desktop browsers often fire all-null events). */
export function hasData(s: SensorSample): boolean {
  if (s.kind === 'orientation') return s.alpha !== null || s.beta !== null || s.gamma !== null;
  const any = (v: Vec3 | null) => !!v && (v.x !== null || v.y !== null || v.z !== null);
  const r = s.rotationRate;
  return any(s.acceleration) || any(s.accelerationIncludingGravity) || (!!r && (r.alpha !== null || r.beta !== null || r.gamma !== null));
}

export interface MotionStats {
  motionEvents: number;
  orientationEvents: number;
  /** Events that carried real numbers. */
  motionWithData: number;
  orientationWithData: number;
  lastMotion: MotionSample | null;
  lastOrientation: OrientationSample | null;
}

export class MotionCollector {
  private stats: MotionStats = {
    motionEvents: 0,
    orientationEvents: 0,
    motionWithData: 0,
    orientationWithData: 0,
    lastMotion: null,
    lastOrientation: null,
  };
  private running = false;

  constructor(private readonly onSample: (s: SensorSample) => void) {}

  private onMotion = (e: DeviceMotionEvent) => {
    const s = toMotionSample(e);
    this.stats.motionEvents++;
    this.stats.lastMotion = s;
    if (hasData(s)) {
      this.stats.motionWithData++;
      this.onSample(s);
    }
  };

  private onOrientation = (e: DeviceOrientationEvent) => {
    const s = toOrientationSample(e);
    this.stats.orientationEvents++;
    this.stats.lastOrientation = s;
    if (hasData(s)) {
      this.stats.orientationWithData++;
      this.onSample(s);
    }
  };

  start(): void {
    if (this.running) return;
    const caps = motionCapabilities();
    if (caps.motionEvent) window.addEventListener('devicemotion', this.onMotion);
    if (caps.orientationEvent) window.addEventListener('deviceorientation', this.onOrientation);
    this.running = true;
  }

  stop(): void {
    window.removeEventListener('devicemotion', this.onMotion);
    window.removeEventListener('deviceorientation', this.onOrientation);
    this.running = false;
  }

  getStats(): MotionStats {
    return { ...this.stats };
  }
}
