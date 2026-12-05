/**
 * Checkerboard camera calibration with OpenCV calibrateCameraExtended.
 *
 * Corners come from our TypeScript detector (checkerboard.ts) because this
 * OpenCV.js build lacks findChessboardCorners/cornerSubPix. The solver is
 * OpenCV's (Zhang's method + LM). k3 is fixed to 0 by default: with 10–15
 * phone views it is poorly constrained and tends to overfit.
 */
import type { CameraIdentity, CheckerboardCalibration, CheckerboardSpec, CheckerboardView, CalibrationQuality, Mat3 } from '../geometry/types';
import type { CvMat, CvModule } from '../pose/opencv';
import { coverage } from './checkerboard';

export const BOARD: CheckerboardSpec = { squaresX: 10, squaresY: 7, squareMm: 25 };
export const CHECKERBOARD_LIMITS = {
  minViews: 10,
  maxViews: 15,
  /** 10–90 % edge rise above this (px) → too blurred. Heuristic. */
  maxBlurPx: 3,
  minContrast: 40,
  minSquarePx: 12,
  maxRefineShiftPx: 4,
  /** Views with error above max(absolute, factor × median) are excluded and calibration rerun. */
  outlierAbsPx: 1.5,
  outlierFactor: 3,
} as const;

export function innerCount(b: CheckerboardSpec) {
  return { innerX: b.squaresX - 1, innerY: b.squaresY - 1 };
}

export function boardObjectPoints(b: CheckerboardSpec): number[] {
  const { innerX, innerY } = innerCount(b);
  const out: number[] = [];
  for (let r = 0; r < innerY; r++) for (let c = 0; c < innerX; c++) out.push(c * b.squareMm, r * b.squareMm, 0);
  return out;
}

/** Reasons a detected view should not be used (empty = accept). */
export function viewRejections(v: Pick<CheckerboardView, 'blurPx' | 'squarePx'> & { contrast: number; maxRefineShiftPx: number }): string[] {
  const L = CHECKERBOARD_LIMITS;
  const r: string[] = [];
  if (!Number.isFinite(v.blurPx) || v.blurPx > L.maxBlurPx) r.push(`Too blurred (edge width ${Number.isFinite(v.blurPx) ? v.blurPx.toFixed(1) : '?'} px > ${L.maxBlurPx}). Hold still and refocus.`);
  if (!(v.contrast >= L.minContrast)) r.push('Low contrast. Improve lighting, avoid glare.');
  if (v.squarePx < L.minSquarePx) r.push(`Squares only ${v.squarePx.toFixed(0)} px. Move closer.`);
  if (v.maxRefineShiftPx > L.maxRefineShiftPx) r.push('Corner refinement unstable. Hold the board flat and still.');
  return r;
}

export interface CalibrationRun {
  K: Mat3;
  dist: [number, number, number, number, number];
  rms: number;
  perView: number[];
  stdDev: CheckerboardCalibration['stdDev'];
  tiltsDeg: number[];
}

export function runCalibration(cv: CvModule, views: CheckerboardView[], board: CheckerboardSpec, width: number, height: number, fixK3 = true): CalibrationRun {
  if (!cv.calibrateCameraExtended || !cv.MatVector || !cv.Size || !cv.TermCriteria || cv.CV_32FC2 === undefined || cv.CV_32FC3 === undefined)
    throw new Error('OpenCV.js build lacks calibrateCameraExtended / MatVector / Size / TermCriteria');
  const { innerX, innerY } = innerCount(board);
  const n = innerX * innerY;
  const obj = boardObjectPoints(board);
  const mats: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(m: T) => (mats.push(m), m);
  try {
    const objV = keep(new cv.MatVector());
    const imgV = keep(new cv.MatVector());
    for (const v of views) {
      if (v.corners.length !== n || v.frameWidth !== width || v.frameHeight !== height) throw new Error('View does not match board or processing resolution');
      objV.push_back(keep(cv.matFromArray(n, 1, cv.CV_32FC3, obj)));
      imgV.push_back(keep(cv.matFromArray(n, 1, cv.CV_32FC2, v.corners.flatMap((p) => [p.x, p.y]))));
    }
    const K = keep(new cv.Mat()), D = keep(new cv.Mat());
    const rv = keep(new cv.MatVector()), tv = keep(new cv.MatVector());
    const sdI = keep(new cv.Mat()), sdE = keep(new cv.Mat()), pve = keep(new cv.Mat());
    const flags = fixK3 ? (cv.CALIB_FIX_K3 ?? 128) : 0;
    const crit = new cv.TermCriteria((cv.TermCriteria_COUNT ?? 1) + (cv.TermCriteria_EPS ?? 2), 100, 1e-10);
    const rms = cv.calibrateCameraExtended(objV, imgV, new cv.Size(width, height), K, D, rv, tv, sdI, sdE, pve, flags, crit);
    const k = Array.from(K.data64F) as Mat3;
    const d = Array.from(D.data64F);
    const dist: CalibrationRun['dist'] = [d[0] ?? 0, d[1] ?? 0, d[2] ?? 0, d[3] ?? 0, d[4] ?? 0];
    const sd = Array.from(sdI.data64F);
    const tilts: number[] = [];
    for (let i = 0; i < rv.size(); i++) {
      const R = keep(new cv.Mat());
      cv.Rodrigues(rv.get(i) as CvMat, R);
      tilts.push((Math.acos(Math.min(1, Math.abs(R.data64F[8]))) * 180) / Math.PI);
    }
    if (![rms, ...k, ...dist].every(Number.isFinite)) throw new Error('Calibration produced non-finite values');
    return {
      K: k,
      dist,
      rms,
      perView: Array.from(pve.data64F),
      stdDev: { fx: sd[0] ?? NaN, fy: sd[1] ?? NaN, cx: sd[2] ?? NaN, cy: sd[3] ?? NaN, k: [sd[4], sd[5], sd[6], sd[7], sd[8]].map((v) => v ?? NaN) },
      tiltsDeg: tilts,
    };
  } catch (e) {
    if (typeof e === 'number' && cv.exceptionFromPtr) throw new Error(`OpenCV: ${cv.exceptionFromPtr(e).msg}`);
    throw e;
  } finally {
    for (const m of mats) m.delete();
  }
}

export function calibrationQuality(rms: number, cov: number, maxTilt: number, nViews: number): { quality: CalibrationQuality; warnings: string[] } {
  const w: string[] = [];
  if (nViews < CHECKERBOARD_LIMITS.minViews) w.push(`Only ${nViews} views used (want ≥ ${CHECKERBOARD_LIMITS.minViews}).`);
  if (cov < 0.6) w.push(`Board covered only ${(cov * 100).toFixed(0)}% of the image. Include views near the corners and edges.`);
  if (maxTilt < 25) w.push(`Max board tilt ${maxTilt.toFixed(0)}°. Include views tilted 30–45° to constrain focal length.`);
  if (rms > 1) w.push(`RMS reprojection error ${rms.toFixed(2)} px is high (blur, a non-flat board, or wrong square size).`);
  const quality: CalibrationQuality = rms < 0.5 && cov >= 0.6 && maxTilt >= 25 && nViews >= CHECKERBOARD_LIMITS.minViews ? 'good' : rms < 1 && nViews >= CHECKERBOARD_LIMITS.minViews ? 'acceptable' : 'poor';
  return { quality, warnings: w };
}

export interface CalibrateResult {
  calibration: CheckerboardCalibration;
  excludedViews: number[];
  warnings: string[];
}

/** Calibrate, drop outlier views once, recalibrate, and build the record. */
export function calibrateCheckerboard(
  cv: CvModule,
  id: string,
  views: CheckerboardView[],
  camera: CameraIdentity,
  width: number,
  height: number,
  createdAt: number,
  board: CheckerboardSpec = BOARD,
): CalibrateResult {
  if (views.length < CHECKERBOARD_LIMITS.minViews) throw new Error(`Need at least ${CHECKERBOARD_LIMITS.minViews} views (have ${views.length}).`);
  let used = views;
  let run = runCalibration(cv, used, board, width, height);
  const med = [...run.perView].sort((a, b) => a - b)[run.perView.length >> 1];
  const limit = Math.max(CHECKERBOARD_LIMITS.outlierAbsPx, CHECKERBOARD_LIMITS.outlierFactor * med);
  const excluded = run.perView.map((e, i) => (e > limit ? i : -1)).filter((i) => i >= 0);
  if (excluded.length && views.length - excluded.length >= CHECKERBOARD_LIMITS.minViews) {
    used = views.filter((_, i) => !excluded.includes(i));
    run = runCalibration(cv, used, board, width, height);
  }
  const cov = coverage(used, width, height);
  const maxTilt = Math.max(...run.tiltsDeg);
  const { quality, warnings } = calibrationQuality(run.rms, cov, maxTilt, used.length);
  if (excluded.length && used.length === views.length) warnings.push(`Views ${excluded.map((i) => i + 1).join(', ')} have high error but could not be excluded (too few views).`);
  const calibration: CheckerboardCalibration = {
    id,
    schemaVersion: 1,
    source: 'checkerboard',
    label: 'CHECKERBOARD CALIBRATION',
    pixelConvention: 'opencv',
    createdAt,
    camera,
    processingWidth: width,
    processingHeight: height,
    board,
    views: used.map((v, i) => ({ ...v, reprojectionErrorPx: run.perView[i] })),
    fx: run.K[0],
    fy: run.K[4],
    cx: run.K[2],
    cy: run.K[5],
    principalPointSource: 'calibrated',
    distortion: run.dist,
    distortionSource: 'calibrated',
    flags: ['CALIB_FIX_K3'],
    cameraMatrix: run.K,
    rmsPx: run.rms,
    perViewErrorsPx: run.perView,
    stdDev: run.stdDev,
    coverage: cov,
    maxTiltDeg: maxTilt,
    consistency: { fxSpreadPct: null, fySpreadPct: null, quality },
  };
  return { calibration, excludedViews: used.length === views.length ? [] : excluded, warnings };
}

/** Printable SVG: 10×7 squares of exactly 25 mm on A4 landscape, with a 100 mm check bar. */
export function checkerboardSvg(b: CheckerboardSpec = BOARD): string {
  const pageW = 297, pageH = 210;
  const bw = b.squaresX * b.squareMm, bh = b.squaresY * b.squareMm;
  const ox = (pageW - bw) / 2, oy = 14;
  let rects = '';
  for (let r = 0; r < b.squaresY; r++)
    for (let c = 0; c < b.squaresX; c++)
      if ((r + c) % 2 === 0) rects += `<rect x="${ox + c * b.squareMm}" y="${oy + r * b.squareMm}" width="${b.squareMm}" height="${b.squareMm}"/>`;
  const barY = oy + bh + 8;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${pageW}mm" height="${pageH}mm" viewBox="0 0 ${pageW} ${pageH}">
<rect width="${pageW}" height="${pageH}" fill="#fff"/>
<g fill="#000">${rects}</g>
<rect x="${ox}" y="${barY}" width="100" height="3" fill="#000"/>
<text x="${ox}" y="${barY + 8}" font-family="Arial,sans-serif" font-size="4">This bar must measure exactly 100 mm. Each square must measure exactly ${b.squareMm} mm.</text>
<text x="${ox}" y="${barY + 14}" font-family="Arial,sans-serif" font-size="4">Print at 100% / Actual size on A4 landscape. Disable "Fit to page" / "Scale to fit". ${b.squaresX}×${b.squaresY} squares = ${b.squaresX - 1}×${b.squaresY - 1} inner corners.</text>
<text x="${ox}" y="${barY + 20}" font-family="Arial,sans-serif" font-size="4">Mount flat on rigid board. Any curl or wrong scale makes the calibration wrong.</text>
</svg>`;
}
