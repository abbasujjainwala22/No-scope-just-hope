/**
 * Local keyframe extraction from a recorded room video (Blob from IndexedDB).
 * Seeks a <video> element every `intervalSec`, draws to a canvas at ≤ 960 px,
 * drops near-duplicates using a 32×18 grey signature, and encodes JPEG.
 * Nothing leaves the device.
 */

export interface ExtractOptions {
  intervalSec?: number;
  maxSide?: number;
  quality?: number;
  maxFrames?: number;
  /** Mean absolute signature difference (0–255) below which a frame counts as a duplicate. */
  duplicateThreshold?: number;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

export interface RawFrame {
  timeSec: number;
  width: number;
  height: number;
  blob: Blob;
  sharpness: number;
}

export interface ExtractResult {
  frames: RawFrame[];
  durationSec: number;
  sampled: number;
  duplicatesDropped: number;
}

/** Sample times, avoiding t = 0 (often black) and the very last frame. */
export function sampleTimes(durationSec: number, intervalSec: number, maxFrames: number): number[] {
  if (!(durationSec > 0)) return [];
  const step = Math.max(intervalSec, durationSec / maxFrames);
  const out: number[] = [];
  for (let t = Math.min(0.5, durationSec / 2); t < durationSec - 0.05 && out.length < maxFrames; t += step) out.push(+t.toFixed(3));
  return out;
}

export const SIG_W = 32;
export const SIG_H = 18;

/** Mean absolute difference between two grey signatures. */
export function signatureDiff(a: Uint8Array, b: Uint8Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

/** Signature + a cheap sharpness score from an RGBA thumbnail. */
export function signatureOf(rgba: Uint8ClampedArray, w: number, h: number): { sig: Uint8Array; sharpness: number } {
  const sig = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) sig[i] = (rgba[i * 4] * 0.299 + rgba[i * 4 + 1] * 0.587 + rgba[i * 4 + 2] * 0.114) | 0;
  let lap = 0, n = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      lap += Math.abs(4 * sig[i] - sig[i - 1] - sig[i + 1] - sig[i - w] - sig[i + w]);
      n++;
    }
  return { sig, sharpness: n ? lap / n : 0 };
}

export function fitSize(w: number, h: number, maxSide: number): { w: number; h: number } {
  const s = Math.min(1, maxSide / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

function once(el: HTMLMediaElement, ev: string, signal?: AbortSignal, timeoutMs = 8000): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => (cleanup(), reject(new Error(`Timed out waiting for video ${ev}`))), timeoutMs);
    const onEv = () => (cleanup(), resolve());
    const onErr = () => (cleanup(), reject(new Error('Video could not be decoded in this browser')));
    const onAbort = () => (cleanup(), reject(new DOMException('Cancelled', 'AbortError')));
    const cleanup = () => {
      clearTimeout(t);
      el.removeEventListener(ev, onEv);
      el.removeEventListener('error', onErr);
      signal?.removeEventListener('abort', onAbort);
    };
    el.addEventListener(ev, onEv, { once: true });
    el.addEventListener('error', onErr, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** MediaRecorder WebM files often report duration = Infinity until seeked to the end. */
async function resolveDuration(v: HTMLVideoElement, signal?: AbortSignal): Promise<number> {
  if (Number.isFinite(v.duration) && v.duration > 0) return v.duration;
  v.currentTime = 1e7;
  await once(v, 'seeked', signal).catch(() => undefined);
  const d = v.duration;
  v.currentTime = 0;
  await once(v, 'seeked', signal).catch(() => undefined);
  return Number.isFinite(d) && d > 0 ? d : 0;
}

export async function extractFrames(blob: Blob, opts: ExtractOptions = {}): Promise<ExtractResult> {
  const { intervalSec = 1.5, maxSide = 960, quality = 0.78, maxFrames = 40, duplicateThreshold = 6, signal, onProgress } = opts;
  const url = URL.createObjectURL(blob);
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = url;
  try {
    await once(v, 'loadeddata', signal, 15000);
    const durationSec = await resolveDuration(v, signal);
    if (!durationSec) throw new Error('Could not determine the video duration');
    const times = sampleTimes(durationSec, intervalSec, maxFrames);
    const { w, h } = fitSize(v.videoWidth, v.videoHeight, maxSide);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    const sigCanvas = document.createElement('canvas');
    sigCanvas.width = SIG_W;
    sigCanvas.height = SIG_H;
    const sctx = sigCanvas.getContext('2d', { willReadFrequently: true })!;
    const frames: RawFrame[] = [];
    let last: Uint8Array | null = null;
    let dropped = 0;
    for (let i = 0; i < times.length; i++) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      v.currentTime = times[i];
      await once(v, 'seeked', signal);
      sctx.drawImage(v, 0, 0, SIG_W, SIG_H);
      const { sig, sharpness } = signatureOf(sctx.getImageData(0, 0, SIG_W, SIG_H).data, SIG_W, SIG_H);
      if (last && signatureDiff(sig, last) < duplicateThreshold) {
        dropped++;
      } else {
        ctx.drawImage(v, 0, 0, w, h);
        const jpg = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', quality));
        if (jpg) frames.push({ timeSec: v.currentTime, width: w, height: h, blob: jpg, sharpness });
        last = sig;
      }
      onProgress?.(i + 1, times.length);
    }
    return { frames, durationSec, sampled: times.length, duplicatesDropped: dropped };
  } finally {
    v.removeAttribute('src');
    v.load();
    URL.revokeObjectURL(url);
  }
}

/**
 * Suggest a surface for a frame from the user's own checkpoint taps: when the
 * user marked "Wall N captured" while recording, the frame nearest that moment
 * is suggested for wall N. It is only a suggestion; the user confirms.
 */
export function suggestFromCheckpoints(
  frames: { id: string; recordingId: string; timeSec: number }[],
  checkpoints: { id: string; kind: string; status: string; recordingId: string | null; updatedAt: number }[],
  recordings: { id: string; startedAt: number; durationMs: number }[],
): Map<string, { frameId: string; atSec: number }> {
  const out = new Map<string, { frameId: string; atSec: number }>();
  for (const c of checkpoints) {
    if (c.kind !== 'wall' || c.status !== 'captured' || !c.recordingId) continue;
    const rec = recordings.find((r) => r.id === c.recordingId);
    if (!rec) continue;
    const at = (c.updatedAt - rec.startedAt) / 1000;
    if (at < 0 || at > rec.durationMs / 1000 + 1) continue;
    let best: { frameId: string; d: number } | null = null;
    for (const f of frames) {
      if (f.recordingId !== rec.id) continue;
      const d = Math.abs(f.timeSec - at);
      if (!best || d < best.d) best = { frameId: f.id, d };
    }
    if (best && best.d < 3) out.set(c.id, { frameId: best.frameId, atSec: at });
  }
  return out;
}
