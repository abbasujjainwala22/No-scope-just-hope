/**
 * Adaptive processing so slow phones do not freeze.
 *
 * The first lever is the sampling interval (it does not change image
 * coordinates). Only when the interval is already at its maximum does the
 * processing resolution step down, and never while `locked` (calibration in
 * progress), because that would mix coordinate systems within a calibration.
 * Resolution steps are uniform downscales; intrinsics are rescaled exactly.
 */
export const PROCESSING_LEVELS = [1920, 1600, 1280, 960] as const;

export interface AdaptiveConfig {
  baseIntervalMs: number;
  maxIntervalMs: number;
  /** Fraction of the interval the pipeline may use before we back off. */
  budget: number;
  slowFramesToAct: number;
  fastFramesToAct: number;
  targetMaxSide: number;
}

export const DEFAULT_ADAPTIVE: AdaptiveConfig = {
  baseIntervalMs: 400,
  maxIntervalMs: 1000,
  budget: 0.75,
  slowFramesToAct: 3,
  fastFramesToAct: 10,
  targetMaxSide: 1920,
};

export interface AdaptiveState {
  intervalMs: number;
  maxSide: number;
  slowStreak: number;
  fastStreak: number;
  /** Last change made, for diagnostics. */
  lastChange: string | null;
}

export function initialAdaptive(cfg: AdaptiveConfig = DEFAULT_ADAPTIVE): AdaptiveState {
  return { intervalMs: cfg.baseIntervalMs, maxSide: cfg.targetMaxSide, slowStreak: 0, fastStreak: 0, lastChange: null };
}

/** `costMs` = capture + grayscale + detection time for one frame. */
export function adapt(s: AdaptiveState, costMs: number, locked: boolean, cfg: AdaptiveConfig = DEFAULT_ADAPTIVE): AdaptiveState {
  const limit = s.intervalMs * cfg.budget;
  const next = { ...s };
  if (costMs > limit) {
    next.fastStreak = 0;
    next.slowStreak++;
    if (next.slowStreak >= cfg.slowFramesToAct) {
      next.slowStreak = 0;
      if (s.intervalMs < cfg.maxIntervalMs) {
        next.intervalMs = Math.min(cfg.maxIntervalMs, Math.ceil(costMs / cfg.budget / 100) * 100);
        next.lastChange = `slower sampling: ${next.intervalMs} ms (frame cost ${costMs.toFixed(0)} ms)`;
      } else if (!locked) {
        const i = PROCESSING_LEVELS.indexOf(s.maxSide as (typeof PROCESSING_LEVELS)[number]);
        if (i >= 0 && i < PROCESSING_LEVELS.length - 1) {
          next.maxSide = PROCESSING_LEVELS[i + 1];
          next.lastChange = `processing reduced to ${next.maxSide} px (frame cost ${costMs.toFixed(0)} ms)`;
        }
      }
    }
  } else if (costMs < limit * 0.4) {
    next.slowStreak = 0;
    next.fastStreak++;
    if (next.fastStreak >= cfg.fastFramesToAct) {
      next.fastStreak = 0;
      const i = PROCESSING_LEVELS.indexOf(s.maxSide as (typeof PROCESSING_LEVELS)[number]);
      if (!locked && s.maxSide < cfg.targetMaxSide && i > 0) {
        next.maxSide = PROCESSING_LEVELS[i - 1];
        next.lastChange = `processing raised to ${next.maxSide} px`;
      } else if (s.intervalMs > cfg.baseIntervalMs) {
        next.intervalMs = Math.max(cfg.baseIntervalMs, s.intervalMs - 100);
        next.lastChange = `faster sampling: ${next.intervalMs} ms`;
      }
    }
  } else {
    next.slowStreak = 0;
    next.fastStreak = 0;
  }
  return next;
}
