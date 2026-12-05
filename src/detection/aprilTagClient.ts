import type { DetectionResult, DetectorParams, TagDetection, WorkerRequest, WorkerResponse } from './types';

/**
 * Main-thread client for the vendored upstream worker
 * (public/apriltag/detector-worker.js), speaking its exact message protocol.
 *
 * The worker handles one message at a time and its detect() is synchronous,
 * so this client keeps at most one request in flight. Frames offered while a
 * request is pending are dropped (drop-on-busy backpressure), never queued.
 */
export type DetectorState = 'idle' | 'loading' | 'ready' | 'error' | 'disposed';

export interface DetectorStats {
  state: DetectorState;
  framesSubmitted: number;
  framesDropped: number;
  lastProcessingMs: number | null;
  lastError: string | null;
}

type Pending = {
  expect: WorkerResponse['type'];
  resolve: (msg: WorkerResponse) => void;
  reject: (err: Error) => void;
};

/**
 * Full-resolution quad detection (decimate 1) so small tags are not lost to
 * 2× decimation; edge refinement on; no extra blur (sigma 0, upstream
 * default). decodeSharpening 0.25 is the upstream default; the comparison
 * with 0.5 is in tests/e2e/run-detector-bench.mjs.
 */
export const DEFAULT_DETECTOR_PARAMS: Required<DetectorParams> = {
  quadDecimate: 1.0,
  quadSigma: 0.0,
  refineEdges: true,
  decodeSharpening: 0.25,
  debug: false,
};

export function defaultWorkerUrl(): string {
  return new URL(`${import.meta.env.BASE_URL}apriltag/detector-worker.js`, document.baseURI).href;
}

export class AprilTagClient {
  private worker: Worker | null = null;
  private pending: Pending | null = null;
  private initWaiter: { resolve: () => void; reject: (e: Error) => void } | null = null;
  private stats: DetectorStats = {
    state: 'idle',
    framesSubmitted: 0,
    framesDropped: 0,
    lastProcessingMs: null,
    lastError: null,
  };
  private readyPromise: Promise<void> | null = null;

  constructor(
    private readonly family = 'tag36h11',
    private readonly hamming = 0,
    private readonly params: DetectorParams = DEFAULT_DETECTOR_PARAMS,
    private readonly workerUrl: string = defaultWorkerUrl(),
  ) {}

  getStats(): DetectorStats {
    return { ...this.stats };
  }

  noteDropped(): void {
    this.stats.framesDropped++;
  }

  get busy(): boolean {
    return this.pending !== null;
  }

  /** Spawns the worker, waits for WASM init, then configures the family. Idempotent. */
  ready(): Promise<void> {
    if (!this.readyPromise) this.readyPromise = this.start();
    return this.readyPromise;
  }

  private async start(): Promise<void> {
    if (typeof Worker === 'undefined') throw this.fail('Web Workers are not supported in this browser');
    if (typeof WebAssembly === 'undefined') throw this.fail('WebAssembly is not supported in this browser');
    this.stats.state = 'loading';

    const initialized = new Promise<void>((resolve, reject) => {
      this.initWaiter = { resolve, reject };
    });
    // Classic worker: upstream uses importScripts().
    const worker = new Worker(this.workerUrl);
    this.worker = worker;
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => this.onMessage(e.data);
    worker.onerror = (e: ErrorEvent) => {
      const msg = `Detector worker error: ${e.message || 'failed to load'}`;
      this.fail(msg);
      this.initWaiter?.reject(new Error(msg));
      this.initWaiter = null;
      this.rejectPending(new Error(msg));
    };

    await initialized;
    await this.request(
      { type: 'setup', family: this.family, hammingDist: this.hamming, params: this.params },
      'setup-complete',
    );
    this.stats.state = 'ready';
  }

  private fail(message: string): Error {
    this.stats.state = 'error';
    this.stats.lastError = message;
    return new Error(message);
  }

  private onMessage(msg: WorkerResponse): void {
    if (msg.type === 'initialized') {
      this.initWaiter?.resolve();
      this.initWaiter = null;
      return;
    }
    if (msg.type === 'error') {
      const text = msg.error ? `${msg.message}: ${msg.error}` : msg.message;
      this.stats.lastError = text;
      if (this.initWaiter) {
        this.fail(text);
        this.initWaiter.reject(new Error(text));
        this.initWaiter = null;
      }
      this.rejectPending(new Error(text));
      return;
    }
    if (msg.type === 'busy') {
      // Should not happen since we never send two requests, but honour it.
      this.stats.framesDropped++;
      const p = this.pending;
      this.pending = null;
      p?.resolve(msg);
      return;
    }
    const p = this.pending;
    if (p && p.expect === msg.type) {
      this.pending = null;
      p.resolve(msg);
    }
  }

  private rejectPending(err: Error): void {
    const p = this.pending;
    this.pending = null;
    p?.reject(err);
  }

  private request(req: WorkerRequest, expect: WorkerResponse['type'], transfer: Transferable[] = []): Promise<WorkerResponse> {
    if (!this.worker) return Promise.reject(new Error('Detector worker not started'));
    if (this.pending) return Promise.reject(new Error('Detector busy'));
    return new Promise((resolve, reject) => {
      this.pending = { expect, resolve, reject };
      this.worker!.postMessage(req, transfer);
    });
  }

  /**
   * Detect tags in an 8-bit grayscale frame (length must equal width*height).
   * Returns null when the frame was dropped because a detection is in flight
   * or the detector is not ready yet. The buffer is transferred to the worker.
   */
  async detectGray(gray: Uint8Array, width: number, height: number): Promise<DetectionResult | null> {
    if (gray.length !== width * height) throw new RangeError('Grayscale buffer size mismatch');
    if (this.stats.state !== 'ready' || this.pending) {
      this.stats.framesDropped++;
      return null;
    }
    // Transfer an exactly-sized buffer (the upstream worker infers RGBA vs gray from byte length).
    const buf =
      gray.byteOffset === 0 && gray.byteLength === gray.buffer.byteLength
        ? (gray.buffer as ArrayBuffer)
        : (gray.slice().buffer as ArrayBuffer);
    this.stats.framesSubmitted++;
    const msg = await this.request({ type: 'detect', imageData: buf, width, height }, 'detection-result', [buf]);
    if (msg.type !== 'detection-result') return null;
    this.stats.lastProcessingMs = msg.processingTime;
    return {
      detections: msg.detections as TagDetection[],
      processingTimeMs: msg.processingTime,
      frameWidth: width,
      frameHeight: height,
    };
  }

  /** Waits for any in-flight detection, then detects (used for still images). */
  async detectGrayWhenFree(gray: Uint8Array, width: number, height: number, timeoutMs = 10000): Promise<DetectionResult> {
    await this.ready();
    const start = performance.now();
    while (this.pending) {
      if (performance.now() - start > timeoutMs) throw new Error('Timed out waiting for detector');
      await new Promise((r) => setTimeout(r, 20));
    }
    const res = await this.detectGray(gray, width, height);
    if (!res) throw new Error('Detector not ready');
    return res;
  }

  dispose(): void {
    this.rejectPending(new Error('Detector disposed'));
    this.initWaiter?.reject(new Error('Detector disposed'));
    this.initWaiter = null;
    this.worker?.terminate();
    this.worker = null;
    this.readyPromise = null;
    this.stats.state = 'disposed';
  }
}
