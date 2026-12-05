import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyLabel, isAtLeast1080, openRearCamera, resolutionLabel, startCamera, upgradeAndLock, videoConstraints } from './camera';

/** Fake MediaStreamTrack whose settings change only when applyConstraints is honoured. */
function fakeTrack(opts: { start: [number, number]; maxW?: number; maxH?: number; applyTo?: [number, number] | 'reject'; zoom?: [number, number]; noCaps?: boolean }) {
  let s: Record<string, unknown> = { width: opts.start[0], height: opts.start[1], frameRate: 30, deviceId: 'cam1', facingMode: 'environment', ...(opts.zoom ? { zoom: 2 } : {}) };
  const applied: MediaTrackConstraints[] = [];
  return {
    label: 'Back Camera',
    applied,
    getSettings: () => ({ ...s }),
    getCapabilities: opts.noCaps
      ? undefined
      : () => ({ width: { min: 1, max: opts.maxW ?? 1920 }, height: { min: 1, max: opts.maxH ?? 1080 }, frameRate: { min: 1, max: 30 }, ...(opts.zoom ? { zoom: { min: opts.zoom[0], max: opts.zoom[1] } } : {}) }),
    applyConstraints: async (c: MediaTrackConstraints) => {
      applied.push(c);
      if ('advanced' in c && c.advanced) {
        s = { ...s, zoom: (c.advanced[0] as { zoom: number }).zoom };
        return;
      }
      if (opts.applyTo === 'reject') throw Object.assign(new Error('Overconstrained'), { name: 'OverconstrainedError' });
      if (opts.applyTo) s = { ...s, width: opts.applyTo[0], height: opts.applyTo[1] };
    },
    stop: () => undefined,
  };
}

function stubMedia(getUserMedia: (c: MediaStreamConstraints) => Promise<unknown>) {
  vi.stubGlobal('window', { isSecureContext: true });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(getUserMedia), enumerateDevices: async () => [] } });
}

afterEach(() => vi.unstubAllGlobals());

describe('resolution reporting', () => {
  it('labels are derived from the actual track, never the request', () => {
    expect(resolutionLabel(1280, 720)).toBe('1280×720 (720p)');
    expect(resolutionLabel(1920, 1080)).toBe('1920×1080 (1080p)');
    expect(resolutionLabel(1080, 1920)).toBe('1080×1920 (1080p)');
    expect(isAtLeast1080(1280, 720)).toBe(false);
    expect(isAtLeast1080(1920, 1080)).toBe(true);
    expect(isAtLeast1080(1440, 1080)).toBe(false);
  });

  it('requests 1920×1080 @ 30 fps as ideal (not exact) constraints', () => {
    const c = videoConstraints(null, { width: 1920, height: 1080, frameRate: 30 });
    expect(c).toMatchObject({ width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 }, facingMode: { ideal: 'environment' } });
    expect(videoConstraints('abc', { width: 1280, height: 720 })).toMatchObject({ deviceId: { exact: 'abc' } });
  });
});

describe('camera start: 1080p, upgrade and fallback', () => {
  it('1080p camera: no upgrade needed, reports 1920×1080', async () => {
    const t = fakeTrack({ start: [1920, 1080] });
    stubMedia(async () => ({ getVideoTracks: () => [t], getTracks: () => [t] }));
    const { report } = await startCamera();
    expect(report.upgrade).toBe('not-needed');
    expect(report.final.width).toBe(1920);
    expect(report.requested).toEqual({ width: 1920, height: 1080, frameRate: 30 });
  });

  it('started at 720p but capable of 1080p: applyConstraints upgrades and the report says so', async () => {
    const t = fakeTrack({ start: [1280, 720], applyTo: [1920, 1080] });
    const r = await upgradeAndLock(t as unknown as MediaStreamTrack);
    expect(r.initial).toMatchObject({ width: 1280, height: 720 });
    expect(r.upgrade).toBe('applied');
    expect(t.getSettings().width).toBe(1920);
  });

  it('720p-only camera: does not pretend; upgrade not possible', async () => {
    const t = fakeTrack({ start: [1280, 720], maxW: 1280, maxH: 720 });
    const r = await upgradeAndLock(t as unknown as MediaStreamTrack);
    expect(r.upgrade).toBe('not-possible');
    expect(t.applied).toHaveLength(0);
    expect(resolutionLabel(t.getSettings().width as number, t.getSettings().height as number)).toContain('720p');
  });

  it('applyConstraints accepted but resolution unchanged → no-change; rejected → rejected', async () => {
    const same = fakeTrack({ start: [1280, 720] });
    expect((await upgradeAndLock(same as unknown as MediaStreamTrack)).upgrade).toBe('no-change');
    const rej = fakeTrack({ start: [1280, 720], applyTo: 'reject' });
    const r = await upgradeAndLock(rej as unknown as MediaStreamTrack);
    expect(r.upgrade).toBe('rejected');
    expect(r.upgradeError).toMatch(/Overconstrained/);
  });

  it('no getCapabilities (older Safari): not-supported, keeps the actual resolution', async () => {
    const t = fakeTrack({ start: [1280, 720], noCaps: true });
    expect((await upgradeAndLock(t as unknown as MediaStreamTrack)).upgrade).toBe('not-supported');
  });

  it('pins zoom to 1× when zoom is controllable', async () => {
    const t = fakeTrack({ start: [1920, 1080], zoom: [1, 10] });
    const r = await upgradeAndLock(t as unknown as MediaStreamTrack);
    expect(r.zoomLocked).toBe(1);
    const t2 = fakeTrack({ start: [1920, 1080], zoom: [0.5, 5] });
    expect((await upgradeAndLock(t2 as unknown as MediaStreamTrack)).zoomLocked).toBe(1);
  });

  it('falls back to 1280×720 when 1080p constraints are rejected', async () => {
    const t = fakeTrack({ start: [1280, 720], maxW: 1280, maxH: 720 });
    const seen: MediaTrackConstraints[] = [];
    stubMedia(async (c) => {
      const v = c.video as MediaTrackConstraints;
      seen.push(v);
      if ((v.width as ConstrainULongRange).ideal === 1920) throw Object.assign(new Error('no'), { name: 'OverconstrainedError' });
      return { getVideoTracks: () => [t], getTracks: () => [t] };
    });
    const { acceptedConstraint } = await openRearCamera();
    expect(acceptedConstraint).toContain('1280x720');
    expect(seen).toHaveLength(3);
  });

  it('permission denial is not retried with weaker constraints', async () => {
    stubMedia(async () => {
      throw Object.assign(new Error('denied'), { name: 'NotAllowedError' });
    });
    await expect(openRearCamera()).rejects.toMatchObject({ kind: 'permission-denied' });
  });
});

describe('camera list', () => {
  it('classifies labels', () => {
    expect(classifyLabel('Back Camera')).toEqual({ likelyRear: true, multiLens: false });
    expect(classifyLabel('Back Triple Camera').multiLens).toBe(true);
    expect(classifyLabel('camera2 0, facing back').likelyRear).toBe(true);
    expect(classifyLabel('Front Camera').likelyRear).toBe(false);
  });
});
