import { describe, expect, it } from 'vitest';
import { hasData, toMotionSample, toOrientationSample } from './motion';

describe('motion sample conversion', () => {
  it('timestamps samples with wall clock and monotonic time', () => {
    const e = {
      timeStamp: 1500,
      acceleration: { x: 0.1, y: null, z: -0.2 },
      accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
      rotationRate: { alpha: 1, beta: 2, gamma: 3 },
      interval: 16,
    } as unknown as DeviceMotionEvent;
    const s = toMotionSample(e, 1_000_000);
    expect(s.t).toBe(1_001_500);
    expect(s.monoT).toBe(1500);
    expect(s.acceleration).toEqual({ x: 0.1, y: null, z: -0.2 });
    expect(hasData(s)).toBe(true);
  });

  it('flags all-null events (desktop browsers) as having no data', () => {
    const e = { timeStamp: 1, acceleration: null, accelerationIncludingGravity: null, rotationRate: null, interval: 0 } as unknown as DeviceMotionEvent;
    expect(hasData(toMotionSample(e, 0))).toBe(false);
    const o = { timeStamp: 1, alpha: null, beta: null, gamma: null, absolute: false } as unknown as DeviceOrientationEvent;
    expect(hasData(toOrientationSample(o, 0))).toBe(false);
  });
});
