// Module worker. Typed against the DOM lib (project-wide); `self` is cast where needed.
import { detectCheckerboard, type BoardResult } from './checkerboard';

export interface BoardRequest {
  id: number;
  gray: ArrayBuffer;
  width: number;
  height: number;
  innerX: number;
  innerY: number;
}

export interface BoardResponse {
  id: number;
  result: BoardResult;
  ms: number;
}

self.onmessage = (e: MessageEvent<BoardRequest>) => {
  const { id, gray, width, height, innerX, innerY } = e.data;
  const t0 = performance.now();
  let result: BoardResult;
  try {
    result = detectCheckerboard(new Uint8Array(gray), width, height, innerX, innerY);
  } catch (err) {
    result = { found: false, reason: `Detector error: ${(err as Error).message}`, cornersSeen: 0 };
  }
  (self as unknown as Worker).postMessage({ id, result, ms: performance.now() - t0 } satisfies BoardResponse);
};
