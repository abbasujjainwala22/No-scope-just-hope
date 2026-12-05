import { describe, expect, it } from 'vitest';
import { computeStats, CSV_COLUMNS, toCsv, toJson, type MeasurementRecord, type MeasurementSample } from './measurementLog';

const s = (d: number, i: number): MeasurementSample => ({ capturedAt: 1700000000000 + i, xMm: 1, yMm: 2, zMm: d, distanceMm: d, rmsPx: 0.2, ambiguous: false, edgePx: 120 });

describe('measurement log', () => {
  it('computes mean, sample std and error against the tape distance', () => {
    const st = computeStats([s(998, 0), s(1002, 1), s(1000, 2)], 990);
    expect(st.meanDistanceMm).toBe(1000);
    expect(st.stdDistanceMm).toBeCloseTo(2, 9);
    expect(st.errorMm).toBe(10);
    expect(st.errorPct).toBeCloseTo(1.0101, 3);
    expect(computeStats([s(500, 0)], null).errorMm).toBeNull();
  });

  it('exports CSV (one row per sample, escaped) and JSON', () => {
    const rec: MeasurementRecord = {
      id: 'r1',
      createdAt: 1700000000000,
      label: 'wall, "north"',
      tagId: 3,
      tagSizeMm: 100,
      trueDistanceMm: 1000,
      calibrationId: 'c1',
      calibrationSource: 'checkerboard',
      calibrationQuality: 'good',
      frameWidth: 1920,
      frameHeight: 1080,
      cameraLabel: 'Back Camera',
      samples: [s(1001, 0), s(999, 1)],
      stats: computeStats([s(1001, 0), s(999, 1)], 1000),
    };
    const csv = toCsv([rec]).trim().split('\r\n');
    expect(csv[0]).toBe(CSV_COLUMNS.join(','));
    expect(csv).toHaveLength(3);
    expect(csv[1]).toContain('"wall, ""north"""');
    expect(csv[1].split(',').length).toBeGreaterThan(CSV_COLUMNS.length - 1);
    const j = JSON.parse(toJson([rec]));
    expect(j.format).toBe('homescore-measurements');
    expect(j.records[0].samples).toHaveLength(2);
  });
});
