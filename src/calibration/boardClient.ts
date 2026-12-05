import type { BoardResult } from './checkerboard';
import type { BoardRequest, BoardResponse } from './checkerboard.worker';

/** One-request-in-flight client for the checkerboard worker (drop-on-busy). */
export class BoardClient {
  private worker: Worker | null = null;
  private pending: { id: number; resolve: (r: { result: BoardResult; ms: number }) => void; reject: (e: Error) => void } | null = null;
  private nextId = 1;

  get busy(): boolean {
    return this.pending !== null;
  }

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./checkerboard.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<BoardResponse>) => {
      const p = this.pending;
      if (p && p.id === e.data.id) {
        this.pending = null;
        p.resolve({ result: e.data.result, ms: e.data.ms });
      }
    };
    w.onerror = (e) => {
      const p = this.pending;
      this.pending = null;
      p?.reject(new Error(`Checkerboard worker error: ${e.message || 'failed'}`));
    };
    this.worker = w;
    return w;
  }

  /** Returns null if a detection is already running (frame dropped). The buffer is transferred. */
  detect(gray: Uint8Array, width: number, height: number, innerX = 9, innerY = 6): Promise<{ result: BoardResult; ms: number }> | null {
    if (this.pending) return null;
    const w = this.ensure();
    const id = this.nextId++;
    const buf = gray.buffer.byteLength === gray.byteLength ? (gray.buffer as ArrayBuffer) : (gray.slice().buffer as ArrayBuffer);
    return new Promise((resolve, reject) => {
      this.pending = { id, resolve, reject };
      w.postMessage({ id, gray: buf, width, height, innerX, innerY } satisfies BoardRequest, [buf]);
    });
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.pending?.reject(new Error('disposed'));
    this.pending = null;
  }
}
