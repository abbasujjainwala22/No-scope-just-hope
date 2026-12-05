import { describe, expect, it } from 'vitest';
import type { CalibrationSample, FrameIntrinsics } from '../geometry/types';
import { rodrigues } from '../pose/poseMath';
import { axisRotation, syntheticDetection } from '../pose/synthetic';
import { analyseCorners, buildCalibration, makeSample, median, resolveIntrinsics, spreadPct, validateInputs } from './quickCalibration';

const K: FrameIntrinsics = { fx: 950, fy: 950, cx: 640, cy: 360, distortion: [0, 0, 0, 0, 0], width: 1280, height: 720, status: 'exact' };
const cam = { deviceId: 'dev', label: 'Back Camera', facingMode: 'environment', trackWidth: 1280, trackHeight: 720 };
const front = (z: number, size = 100, x = 0, y = 0) => syntheticDetection(K, rodrigues([0, 0, 0]), [x, y, z], size);

describe('quick calibration sample', () => {
  it('fx = mean horizontal edge px × distance / tag size (exact for a fronto-parallel tag)', () => {
    const r = makeSample(front(500), 1280, 720, 100, 500, 0);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sample.horizontalEdgePx).toBeCloseTo(190, 6); // 950 × 100 / 500
    expect(r.sample.fx).toBeCloseTo(950, 6);
    expect(r.sample.fy).toBeCloseTo(950, 6);
  });

  it('identifies horizontal edges regardless of 90° tag rotation', () => {
    const d = syntheticDetection(K, axisRotation('z', 90), [0, 0, 500], 100);
    const a = analyseCorners(d, 1280, 720);
    expect(a.horizontalEdgePx).toBeCloseTo(190, 6);
    expect(a.metrics.inPlaneRotationDeg).toBeCloseTo(0, 6);
  });

  it.each([
    ['too small', front(4000, 100), /too small/],
    ['tilted (not front-facing)', syntheticDetection(K, axisRotation('y', 25), [0, 0, 400], 100), /front-facing|skewed/],
    ['rotated in plane', syntheticDetection(K, axisRotation('z', 30), [0, 0, 500], 100), /rotated/],
    ['clipped at border', front(300, 100, 230, 0), /clipped|centre/],
    ['off-centre', front(1000, 100, 520, 250), /centre/],
  ])('rejects %s', (_n, det, re) => {
    const r = makeSample(det, 1280, 720, 100, 500, 0);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons.join(' ')).toMatch(re);
  });

  it('rejects weak detections, bad units, repeated distances and >3 samples', () => {
    expect(makeSample({ ...front(500), decisionMargin: 5 }, 1280, 720, 100, 500, 0).ok).toBe(false);
    expect(validateInputs(0.1, 500).join()).toMatch(/millimetres/);
    expect(validateInputs(100, 0.5).length).toBe(1);
    const s = (z: number) => (makeSample(front(z), 1280, 720, 100, z, 0) as { sample: CalibrationSample }).sample;
    const existing = [s(400), s(600), s(900)];
    expect(makeSample(front(420), 1280, 720, 100, 420, 0, [existing[0]]).ok).toBe(false);
    const fourth = makeSample(front(1200), 1280, 720, 100, 1200, 0, existing);
    expect(fourth.ok).toBe(false);
    expect(makeSample(front(1200), 640, 360, 100, 1200, 0, [existing[0]]).ok).toBe(false);
  });
});

describe('calibration build and consistency', () => {
  it('median focal, image-centre principal point, zero distortion, labelled approximate', () => {
    const mk = (fx: number, z: number): CalibrationSample => ({ ...(makeSample(front(z), 1280, 720, 100, z, 0) as { sample: CalibrationSample }).sample, fx, fy: fx });
    const cal = buildCalibration('x', [mk(940, 400), mk(1000, 600), mk(955, 900)], cam, 5);
    expect(cal.fx).toBe(955);
    expect(cal.cx).toBe(640);
    expect(cal.cy).toBe(360);
    expect(cal.principalPointSource).toBe('image-centre-approximation');
    expect(cal.distortionSource).toBe('assumed-zero');
    expect(cal.label).toBe('QUICK APPROXIMATE CALIBRATION');
    expect(cal.cameraMatrix).toEqual([955, 0, 640, 0, 955, 360, 0, 0, 1]);
    expect(cal.consistency.fxSpreadPct).toBeCloseTo((60 / 955) * 100, 6);
    expect(cal.consistency.quality).toBe('fair');
    expect(median([3, 1, 2, 10])).toBe(2.5);
    expect(spreadPct([5])).toBeNull();
  });

  it('flags a different camera or orientation; scales for a uniformly resized frame', () => {
    const s = (makeSample(front(500), 1280, 720, 100, 500, 0) as { sample: CalibrationSample }).sample;
    const cal = buildCalibration('x', [s], cam, 0);
    expect(cal.consistency.quality).toBe('single-sample');
    expect(resolveIntrinsics(cal, 1280, 720, { ...cam, label: 'Front Camera', facingMode: 'user' }).ok).toBe(false);
    expect(resolveIntrinsics(cal, 720, 1280, cam).ok).toBe(false);
    const changed = resolveIntrinsics(cal, 1280, 720, { ...cam, trackWidth: 1920, trackHeight: 1080 });
    expect(changed.ok && changed.warnings.length).toBeTruthy();
    const scaled = resolveIntrinsics(cal, 960, 540, cam);
    expect(scaled.ok).toBe(true);
    if (scaled.ok) expect(scaled.intrinsics.fx).toBeCloseTo(cal.fx * 0.75, 9);
  });
});
