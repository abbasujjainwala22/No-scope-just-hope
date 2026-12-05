import { adapt, DEFAULT_ADAPTIVE, initialAdaptive, type AdaptiveConfig, type AdaptiveState } from './adaptive';
import { fitWithin, rgbaToGrayscale } from './grayscale';
import type { AprilTagClient } from './aprilTagClient';
import { frameQuality, type FrameQuality } from './tagQuality';
import type { DetectionResult } from './types';

/**
 * Samples video frames (default every 400 ms, ~2.5 fps), converts them to
 * grayscale at up to 1920 px on the longest side (never upscaling the
 * source), and hands them to the detector. If the detector is still busy
 * with the previous frame, the new frame is dropped (drop-on-busy).
 * With `adaptive`, slow devices get a longer interval first and, if still
 * too slow and not locked, a smaller processing resolution.
 */
export interface FrameMeta {
  /** Source video resolution (videoWidth × videoHeight). */
  sourceWidth: number;
  sourceHeight: number;
  /** Main-thread capture + grayscale time. */
  captureMs: number;
  maxSide: number;
  intervalMs: number;
  quality: FrameQuality;
  adaptiveChange: string | null;
}

export interface FrameSamplerOptions {
  intervalMs?: number;
  /** Longest side of the frame sent to the detector, in pixels. */
  maxSide?: number;
  adaptive?: boolean;
  onResult: (result: DetectionResult, capturedAt: number, meta: FrameMeta) => void;
  onError?: (err: Error) => void;
}

export class FrameSampler {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private canvas: HTMLCanvasElement = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D | null = null;
  private state: AdaptiveState;
  private readonly adaptive: boolean;
  private readonly cfg: AdaptiveConfig;
  /** When true, processing resolution must not change (calibration in progress). */
  locked = false;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly detector: AprilTagClient,
    private readonly opts: FrameSamplerOptions,
  ) {
    const cfg = { ...DEFAULT_ADAPTIVE, baseIntervalMs: opts.intervalMs ?? 400, targetMaxSide: opts.maxSide ?? 1920 };
    this.cfg = cfg;
    this.state = initialAdaptive(cfg);
    this.adaptive = opts.adaptive ?? true;
  }

  get adaptiveState(): AdaptiveState {
    return { ...this.state };
  }

  private grabCanvas: HTMLCanvasElement | null = null;

  /**
   * Grayscale copy of the current video frame at the SAME processing size the
   * detector uses (for checkerboard calibration), so both share coordinates.
   */
  grabGray(): { gray: Uint8Array; width: number; height: number; capturedAt: number } | null {
    const v = this.video;
    if (v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !v.videoWidth || !v.videoHeight) return null;
    const { width, height } = fitWithin(v.videoWidth, v.videoHeight, this.state.maxSide);
    this.grabCanvas ??= document.createElement('canvas');
    const c = this.grabCanvas;
    if (c.width !== width || c.height !== height) (c.width = width), (c.height = height);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    const capturedAt = Date.now();
    ctx.drawImage(v, 0, 0, width, height);
    return { gray: rgbaToGrayscale(ctx.getImageData(0, 0, width, height).data, width, height), width, height, capturedAt };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.schedule();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      this.tick();
      this.schedule();
    }, this.state.intervalMs);
  }

  private tick(): void {
    const v = this.video;
    if (v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !v.videoWidth || !v.videoHeight) return;
    if (this.detector.busy) {
      this.detector.noteDropped(); // drop-on-busy: skip capture entirely
      return;
    }
    // fitWithin never upscales: a 1280×720 source stays 1280×720.
    const { width, height } = fitWithin(v.videoWidth, v.videoHeight, this.state.maxSide);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.ctx = null;
    }
    this.ctx ??= this.canvas.getContext('2d', { willReadFrequently: true });
    if (!this.ctx) {
      this.opts.onError?.(new Error('Canvas 2D context unavailable'));
      return;
    }
    const t0 = performance.now();
    const capturedAt = Date.now();
    this.ctx.drawImage(v, 0, 0, width, height);
    const rgba = this.ctx.getImageData(0, 0, width, height).data;
    const gray = rgbaToGrayscale(rgba, width, height);
    const quality = frameQuality(gray, width, height, 4);
    const captureMs = performance.now() - t0;
    const { videoWidth: sw, videoHeight: sh } = v;
    const before = this.state;
    this.detector
      .detectGray(gray, width, height)
      .then((res) => {
        if (!res) return;
        let change: string | null = null;
        if (this.adaptive) {
          this.state = adapt(this.state, captureMs + res.processingTimeMs, this.locked, this.cfg);
          if (this.state.lastChange !== before.lastChange) change = this.state.lastChange;
        }
        this.opts.onResult(res, capturedAt, {
          sourceWidth: sw,
          sourceHeight: sh,
          captureMs,
          maxSide: before.maxSide,
          intervalMs: before.intervalMs,
          quality,
          adaptiveChange: change,
        });
      })
      .catch((e: unknown) => this.opts.onError?.(e instanceof Error ? e : new Error(String(e))));
  }
}

/** Decode a still image file and return a grayscale frame plus a preview URL. */
export async function imageFileToGray(
  file: Blob,
  maxSide = 1920,
): Promise<{ gray: Uint8Array; width: number; height: number; url: string }> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error('Could not decode image');
  }
  const { width, height } = fitWithin(img.naturalWidth, img.naturalHeight, maxSide);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.drawImage(img, 0, 0, width, height);
  const gray = rgbaToGrayscale(ctx.getImageData(0, 0, width, height).data, width, height);
  return { gray, width, height, url };
}
