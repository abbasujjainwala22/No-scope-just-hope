import { afterEach, describe, expect, it, vi } from 'vitest';
import { AprilTagClient } from './aprilTagClient';
import type { WorkerRequest, WorkerResponse } from './types';

/** Minimal stand-in replying with the upstream detector-worker.js protocol. */
class FakeWorker {
  static last: FakeWorker;
  onmessage: ((e: { data: WorkerResponse }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  received: WorkerRequest[] = [];
  holdDetect = false;
  private held: (() => void) | null = null;
  constructor(public url: string) {
    FakeWorker.last = this;
    queueMicrotask(() => this.emit({ type: 'initialized' }));
  }
  emit(data: WorkerResponse) {
    this.onmessage?.({ data });
  }
  postMessage(req: WorkerRequest) {
    this.received.push(req);
    if (req.type === 'setup') queueMicrotask(() => this.emit({ type: 'setup-complete', family: req.family }));
    if (req.type === 'detect') {
      const reply = () =>
        this.emit({
          type: 'detection-result',
          processingTime: 12,
          detections: [
            {
              id: 7,
              family: 'tag36h11',
              familyId: 0,
              center: { x: 5, y: 5 },
              corners: [
                { x: 0, y: 0 },
                { x: 10, y: 0 },
                { x: 10, y: 10 },
                { x: 0, y: 10 },
              ],
              decisionMargin: 80,
              hamming: 0,
              rotation: 0,
            },
          ],
        });
      if (this.holdDetect) this.held = reply;
      else queueMicrotask(reply);
    }
  }
  release() {
    this.held?.();
    this.held = null;
  }
  terminate() {}
}

afterEach(() => vi.unstubAllGlobals());

describe('AprilTagClient', () => {
  it('initializes with tag36h11 and parses detection results', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const c = new AprilTagClient('tag36h11', 0, {}, 'worker.js');
    await c.ready();
    const setup = FakeWorker.last.received[0];
    expect(setup).toMatchObject({ type: 'setup', family: 'tag36h11', hammingDist: 0 });
    const res = await c.detectGray(new Uint8Array(4), 2, 2);
    expect(res?.detections[0].id).toBe(7);
    expect(res?.frameWidth).toBe(2);
    expect(c.getStats().framesSubmitted).toBe(1);
  });

  it('drops frames while a detection is in flight', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const c = new AprilTagClient('tag36h11', 0, {}, 'worker.js');
    await c.ready();
    FakeWorker.last.holdDetect = true;
    const first = c.detectGray(new Uint8Array(4), 2, 2);
    expect(c.busy).toBe(true);
    expect(await c.detectGray(new Uint8Array(4), 2, 2)).toBeNull();
    expect(c.getStats().framesDropped).toBe(1);
    FakeWorker.last.release();
    expect((await first)?.detections).toHaveLength(1);
    expect(FakeWorker.last.received.filter((r) => r.type === 'detect')).toHaveLength(1);
  });

  it('rejects the pending request on worker error messages', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const c = new AprilTagClient('tag36h11', 0, {}, 'worker.js');
    await c.ready();
    FakeWorker.last.holdDetect = true;
    const p = c.detectGray(new Uint8Array(4), 2, 2);
    FakeWorker.last.emit({ type: 'error', message: 'Error during detection', error: 'boom' });
    await expect(p).rejects.toThrow('boom');
    expect(c.busy).toBe(false);
  });

  it('rejects mismatched grayscale buffers', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const c = new AprilTagClient('tag36h11', 0, {}, 'worker.js');
    await c.ready();
    await expect(c.detectGray(new Uint8Array(16), 2, 2)).rejects.toThrow(RangeError);
  });
});
