import { fitWithin, rgbaToGrayscale } from './grayscale';
import type { AprilTagClient } from './aprilTagClient';
import type { DetectionResult } from './types';

/**
 * Samples video frames at a fixed rate (default 400 ms, ~2.5 fps), converts
 * them to grayscale and hands them to the detector. If the detector is still
 * busy with the previous frame, the new frame is dropped.
 */
export interface FrameSamplerOptions {
  intervalMs?: number;
  /** Longest side of the frame sent to the detector, in pixels. */
  maxSide?: number;
  onResult: (result: DetectionResult, capturedAt: number) => void;
  onError?: (err: Error) => void;
}

export class FrameSampler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private canvas: HTMLCanvasElement = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D | null = null;
  private readonly intervalMs: number;
  private readonly maxSide: number;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly detector: AprilTagClient,
    private readonly opts: FrameSamplerOptions,
  ) {
    this.intervalMs = opts.intervalMs ?? 400;
    this.maxSide = opts.maxSide ?? 1280;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private tick(): void {
    const v = this.video;
    if (v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !v.videoWidth || !v.videoHeight) return;
    if (this.detector.busy) {
      this.detector.noteDropped(); // drop-on-busy: skip capture entirely
      return;
    }
    const { width, height } = fitWithin(v.videoWidth, v.videoHeight, this.maxSide);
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
    const capturedAt = Date.now();
    this.ctx.drawImage(v, 0, 0, width, height);
    const rgba = this.ctx.getImageData(0, 0, width, height).data;
    const gray = rgbaToGrayscale(rgba, width, height);
    this.detector
      .detectGray(gray, width, height)
      .then((res) => {
        if (res) this.opts.onResult(res, capturedAt);
      })
      .catch((e: unknown) => this.opts.onError?.(e instanceof Error ? e : new Error(String(e))));
  }
}

/** Decode a still image file and return a grayscale frame plus a preview URL. */
export async function imageFileToGray(
  file: Blob,
  maxSide = 1600,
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
