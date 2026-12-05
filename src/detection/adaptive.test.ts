import { describe, expect, it } from 'vitest';
import { adapt, DEFAULT_ADAPTIVE, initialAdaptive } from './adaptive';
import { fitWithin } from './grayscale';
import { edgeCategory, edgeGuidance, frameAdvice, frameQuality, meanEdgePx } from './tagQuality';

describe('adaptive processing', () => {
  it('slows sampling first, then lowers resolution, never while locked', () => {
    let s = initialAdaptive();
    expect(s).toMatchObject({ intervalMs: 400, maxSide: 1920 });
    for (let i = 0; i < 3; i++) s = adapt(s, 600, false);
    expect(s.intervalMs).toBe(800);
    expect(s.maxSide).toBe(1920);
    for (let i = 0; i < 3; i++) s = adapt(s, 900, false);
    expect(s.intervalMs).toBe(DEFAULT_ADAPTIVE.maxIntervalMs);
    let locked = s;
    for (let i = 0; i < 9; i++) locked = adapt(locked, 900, true);
    expect(locked.maxSide).toBe(1920);
    for (let i = 0; i < 3; i++) s = adapt(s, 900, false);
    expect(s.maxSide).toBe(1600);
  });

  it('recovers when fast again', () => {
    let s = { ...initialAdaptive(), intervalMs: 1000, maxSide: 1600 };
    for (let i = 0; i < 10; i++) s = adapt(s, 20, false);
    expect(s.maxSide).toBe(1920);
    for (let i = 0; i < 10; i++) s = adapt(s, 20, false);
    expect(s.intervalMs).toBe(900);
  });
});

describe('processing resolution', () => {
  it('keeps up to 1920 px and never upscales', () => {
    expect(fitWithin(1920, 1080, 1920)).toEqual({ width: 1920, height: 1080 });
    expect(fitWithin(1280, 720, 1920)).toEqual({ width: 1280, height: 720 });
    expect(fitWithin(3840, 2160, 1920)).toEqual({ width: 1920, height: 1080 });
    expect(fitWithin(1080, 1920, 1920)).toEqual({ width: 1080, height: 1920 });
  });
});

describe('tag size guidance (heuristic categories)', () => {
  const sq = (s: number) => [
    { x: 0, y: 0 },
    { x: s, y: 0 },
    { x: s, y: s },
    { x: 0, y: s },
  ];
  it('categorises mean edge length', () => {
    expect(meanEdgePx(sq(80))).toBeCloseTo(80, 9);
    expect(edgeCategory(59.9)).toBe('insufficient');
    expect(edgeCategory(60)).toBe('marginal');
    expect(edgeCategory(99)).toBe('marginal');
    expect(edgeCategory(100)).toBe('good');
    expect(edgeGuidance(120)).toBeNull();
    expect(edgeGuidance(40)).toMatch(/closer|larger/);
  });

  it('frame advice flags dark, low-contrast and soft frames', () => {
    const dark = new Uint8Array(100 * 100).fill(20);
    const a = frameAdvice(frameQuality(dark, 100, 100));
    expect(a.join(' ')).toMatch(/dark/);
    expect(a.join(' ')).toMatch(/contrast/);
    const noisy = new Uint8Array(100 * 100).map((_, i) => ((i * 7919) % 2 ? 30 : 220));
    expect(frameQuality(noisy, 100, 100).sharpness).toBeGreaterThan(50);
  });
});
