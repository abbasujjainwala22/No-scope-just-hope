/**
 * Marker-size and frame-quality heuristics. The pixel categories are initial
 * guidance only, not guaranteed detection thresholds.
 */
import type { Point2 } from './types';

export type EdgeCategory = 'insufficient' | 'marginal' | 'good';

export const EDGE_THRESHOLDS = { marginalPx: 60, goodPx: 100 } as const;

export function edgeLengths(c: readonly Point2[]): number[] {
  return [0, 1, 2, 3].map((i) => Math.hypot(c[(i + 1) % 4].x - c[i].x, c[(i + 1) % 4].y - c[i].y));
}

export function meanEdgePx(c: readonly Point2[]): number {
  const e = edgeLengths(c);
  return (e[0] + e[1] + e[2] + e[3]) / 4;
}

export function edgeCategory(px: number): EdgeCategory {
  return px < EDGE_THRESHOLDS.marginalPx ? 'insufficient' : px < EDGE_THRESHOLDS.goodPx ? 'marginal' : 'good';
}

export function edgeGuidance(px: number): string | null {
  const c = edgeCategory(px);
  if (c === 'good') return null;
  const factor = Math.ceil((EDGE_THRESHOLDS.goodPx / px) * 10) / 10;
  return c === 'insufficient'
    ? `Tag is only ${px.toFixed(0)} px across (below ${EDGE_THRESHOLDS.marginalPx} px: borderline). Move about ${factor}× closer, print a larger tag, or add light.`
    : `Tag is ${px.toFixed(0)} px across (marginal). For steadier corners move about ${factor}× closer or use a larger print.`;
}

export interface FrameQuality {
  /** Mean luminance 0–255. */
  mean: number;
  /** Luminance standard deviation (global contrast). */
  std: number;
  /** Mean absolute 4-neighbour Laplacian on a subsampled grid (focus/blur proxy). */
  sharpness: number;
  /** Fraction of sampled pixels ≥ 250 (blown highlights / glare). */
  clipped: number;
}

/** Cheap statistics on every `step`-th pixel. */
export function frameQuality(gray: Uint8Array, width: number, height: number, step = 2): FrameQuality {
  let n = 0, sum = 0, sum2 = 0, lap = 0, nl = 0, clip = 0;
  for (let y = step; y < height - step; y += step) {
    const row = y * width;
    for (let x = step; x < width - step; x += step) {
      const v = gray[row + x];
      sum += v;
      sum2 += v * v;
      if (v >= 250) clip++;
      n++;
      const l = 4 * v - gray[row + x - 1] - gray[row + x + 1] - gray[row - width + x] - gray[row + width + x];
      lap += l < 0 ? -l : l;
      nl++;
    }
  }
  const mean = n ? sum / n : 0;
  return { mean, std: n ? Math.sqrt(Math.max(0, sum2 / n - mean * mean)) : 0, sharpness: nl ? lap / nl : 0, clipped: n ? clip / n : 0 };
}

/** Heuristic advice when nothing (or little) is detected. Thresholds are rough. */
export function frameAdvice(q: FrameQuality): string[] {
  const a: string[] = [];
  if (q.mean < 50) a.push(`Image is dark (mean ${q.mean.toFixed(0)}/255): add light.`);
  if (q.mean > 215) a.push(`Image is very bright (mean ${q.mean.toFixed(0)}/255): reduce glare or direct light.`);
  if (q.clipped > 0.15) a.push(`${(q.clipped * 100).toFixed(0)}% of the image is blown out: avoid glare on the print.`);
  if (q.std < 20) a.push(`Low contrast (σ ${q.std.toFixed(0)}): improve lighting or use a matte print.`);
  if (q.sharpness < 2) a.push(`Image looks soft (sharpness ${q.sharpness.toFixed(1)}): hold still, tap to focus, or move back to the focus range.`);
  return a;
}
