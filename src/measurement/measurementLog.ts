/**
 * Repeated physical measurement logging: N consecutive valid poses of one
 * tag, optionally against a tape-measured true distance, with CSV/JSON export.
 */
import type { MarkerPose } from '../geometry/types';

export interface MeasurementSample {
  capturedAt: number;
  xMm: number;
  yMm: number;
  zMm: number;
  distanceMm: number;
  rmsPx: number;
  ambiguous: boolean;
  edgePx: number;
}

export interface MeasurementRecord {
  id: string;
  createdAt: number;
  label: string;
  tagId: number;
  tagSizeMm: number;
  /** Tape-measured lens→tag-centre distance, if entered. */
  trueDistanceMm: number | null;
  calibrationId: string;
  calibrationSource: string;
  calibrationQuality: string;
  frameWidth: number;
  frameHeight: number;
  cameraLabel: string;
  samples: MeasurementSample[];
  stats: MeasurementStats;
}

export interface MeasurementStats {
  n: number;
  meanDistanceMm: number;
  stdDistanceMm: number;
  minDistanceMm: number;
  maxDistanceMm: number;
  meanXyzMm: [number, number, number];
  meanRmsPx: number;
  ambiguousCount: number;
  /** mean − true (mm), null without a true distance. */
  errorMm: number | null;
  errorPct: number | null;
}

export function sampleFromPose(p: MarkerPose): MeasurementSample {
  const c = p.cornersPx;
  const edge = [0, 1, 2, 3].reduce((s, i) => s + Math.hypot(c[(i + 1) % 4].x - c[i].x, c[(i + 1) % 4].y - c[i].y), 0) / 4;
  return {
    capturedAt: p.capturedAt,
    xMm: p.translationMm[0],
    yMm: p.translationMm[1],
    zMm: p.translationMm[2],
    distanceMm: p.distanceMm,
    rmsPx: p.reprojection.rmsPx,
    ambiguous: p.ambiguous,
    edgePx: edge,
  };
}

export function computeStats(samples: MeasurementSample[], trueDistanceMm: number | null): MeasurementStats {
  const n = samples.length;
  if (!n) throw new Error('No samples');
  const mean = (f: (s: MeasurementSample) => number) => samples.reduce((a, s) => a + f(s), 0) / n;
  const md = mean((s) => s.distanceMm);
  const sd = n > 1 ? Math.sqrt(samples.reduce((a, s) => a + (s.distanceMm - md) ** 2, 0) / (n - 1)) : 0;
  const err = trueDistanceMm != null && trueDistanceMm > 0 ? md - trueDistanceMm : null;
  return {
    n,
    meanDistanceMm: md,
    stdDistanceMm: sd,
    minDistanceMm: Math.min(...samples.map((s) => s.distanceMm)),
    maxDistanceMm: Math.max(...samples.map((s) => s.distanceMm)),
    meanXyzMm: [mean((s) => s.xMm), mean((s) => s.yMm), mean((s) => s.zMm)],
    meanRmsPx: mean((s) => s.rmsPx),
    ambiguousCount: samples.filter((s) => s.ambiguous).length,
    errorMm: err,
    errorPct: err != null ? (err / trueDistanceMm!) * 100 : null,
  };
}

const csvCell = (v: unknown): string => {
  const s = v == null ? '' : typeof v === 'number' ? (Number.isFinite(v) ? String(+v.toFixed(4)) : '') : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const CSV_COLUMNS = [
  'record_id',
  'record_created_iso',
  'label',
  'tag_id',
  'tag_size_mm',
  'true_distance_mm',
  'calibration_id',
  'calibration_source',
  'calibration_quality',
  'frame_width',
  'frame_height',
  'camera_label',
  'sample_index',
  'sample_time_iso',
  'x_mm',
  'y_mm',
  'z_mm',
  'distance_mm',
  'reprojection_rms_px',
  'ambiguous',
  'tag_edge_px',
  'record_mean_distance_mm',
  'record_std_distance_mm',
  'record_error_mm',
] as const;

/** One row per sample; record-level columns repeated. */
export function toCsv(records: MeasurementRecord[]): string {
  const rows = [CSV_COLUMNS.join(',')];
  for (const r of records)
    r.samples.forEach((s, i) => {
      rows.push(
        [
          r.id,
          new Date(r.createdAt).toISOString(),
          r.label,
          r.tagId,
          r.tagSizeMm,
          r.trueDistanceMm,
          r.calibrationId,
          r.calibrationSource,
          r.calibrationQuality,
          r.frameWidth,
          r.frameHeight,
          r.cameraLabel,
          i,
          new Date(s.capturedAt).toISOString(),
          s.xMm,
          s.yMm,
          s.zMm,
          s.distanceMm,
          s.rmsPx,
          s.ambiguous ? 1 : 0,
          s.edgePx,
          r.stats.meanDistanceMm,
          r.stats.stdDistanceMm,
          r.stats.errorMm,
        ]
          .map(csvCell)
          .join(','),
      );
    });
  return rows.join('\r\n') + '\r\n';
}

export function toJson(records: MeasurementRecord[]): string {
  return JSON.stringify({ format: 'homescore-measurements', version: 1, exportedAt: new Date().toISOString(), records }, null, 2);
}

export function downloadText(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
