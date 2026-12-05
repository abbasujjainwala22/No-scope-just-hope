/**
 * Lazy local loader for @techstark/opencv-js (OpenCV 5.0.0 WASM, bundled
 * into its own chunk; no CDN, no network calls beyond fetching our own
 * static asset). Only the APIs below are used, and their presence is
 * verified at runtime instead of assumed.
 *
 * Verified in this build (Node probe + tests): solvePnP, solvePnPRefineLM,
 * projectPoints, Rodrigues, matFromArray, SOLVEPNP_IPPE_SQUARE=5,
 * SOLVEPNP_IPPE=4, SOLVEPNP_ITERATIVE=0. NOT exported: solvePnPGeneric.
 */

export interface CvMat {
  data64F: Float64Array;
  rows: number;
  cols: number;
  delete(): void;
}

export interface CvMatVector {
  push_back(m: CvMat): void;
  get(i: number): CvMat;
  size(): number;
  delete(): void;
}

export interface CvModule {
  Mat: { new (): CvMat; zeros(rows: number, cols: number, type: number): CvMat };
  matFromArray(rows: number, cols: number, type: number, data: number[]): CvMat;
  solvePnP(obj: CvMat, img: CvMat, K: CvMat, D: CvMat, rvec: CvMat, tvec: CvMat, useGuess: boolean, flags: number): boolean;
  solvePnPRefineLM?: (obj: CvMat, img: CvMat, K: CvMat, D: CvMat, rvec: CvMat, tvec: CvMat) => void;
  solvePnPGeneric?: unknown;
  projectPoints(obj: CvMat, rvec: CvMat, tvec: CvMat, K: CvMat, D: CvMat, out: CvMat): void;
  Rodrigues(src: CvMat, dst: CvMat): void;
  exceptionFromPtr?: (ptr: number) => { msg: string };
  /** Present in this build (verified); findChessboardCorners / cornerSubPix / calibrateCamera are NOT. */
  calibrateCameraExtended?: (
    objectPoints: CvMatVector,
    imagePoints: CvMatVector,
    imageSize: unknown,
    K: CvMat,
    D: CvMat,
    rvecs: CvMatVector,
    tvecs: CvMatVector,
    stdDevIntrinsics: CvMat,
    stdDevExtrinsics: CvMat,
    perViewErrors: CvMat,
    flags: number,
    criteria: unknown,
  ) => number;
  findChessboardCorners?: unknown;
  cornerSubPix?: unknown;
  calibrateCamera?: unknown;
  MatVector?: new () => CvMatVector;
  Size?: new (w: number, h: number) => unknown;
  TermCriteria?: new (type: number, maxCount: number, eps: number) => unknown;
  TermCriteria_COUNT?: number;
  TermCriteria_EPS?: number;
  CALIB_FIX_K3?: number;
  CV_32FC2?: number;
  CV_32FC3?: number;
  CV_64F: number;
  CV_64FC2: number;
  CV_64FC3: number;
  SOLVEPNP_ITERATIVE: number;
  SOLVEPNP_IPPE?: number;
  SOLVEPNP_IPPE_SQUARE?: number;
}

export interface CvCapabilities {
  solvePnP: boolean;
  projectPoints: boolean;
  rodrigues: boolean;
  refineLM: boolean;
  solvePnPGeneric: boolean;
  ippeSquare: boolean;
  ippe: boolean;
  calibrateCameraExtended: boolean;
  findChessboardCorners: boolean;
  cornerSubPix: boolean;
  calibrateCamera: boolean;
}

export function cvCapabilities(cv: Partial<CvModule>): CvCapabilities {
  return {
    solvePnP: typeof cv.solvePnP === 'function',
    projectPoints: typeof cv.projectPoints === 'function',
    rodrigues: typeof cv.Rodrigues === 'function',
    refineLM: typeof cv.solvePnPRefineLM === 'function',
    solvePnPGeneric: typeof cv.solvePnPGeneric === 'function',
    ippeSquare: typeof cv.SOLVEPNP_IPPE_SQUARE === 'number',
    ippe: typeof cv.SOLVEPNP_IPPE === 'number',
    calibrateCameraExtended: typeof cv.calibrateCameraExtended === 'function' && typeof cv.MatVector === 'function' && typeof cv.TermCriteria === 'function',
    findChessboardCorners: typeof cv.findChessboardCorners === 'function',
    cornerSubPix: typeof cv.cornerSubPix === 'function',
    calibrateCamera: typeof cv.calibrateCamera === 'function',
  };
}

/** Resolves the module's export, which is a Promise for the Emscripten Module. */
export async function resolveCv(exported: unknown): Promise<CvModule> {
  let m: unknown = exported;
  if (m && typeof m === 'object' && 'default' in m && !('Mat' in m)) m = (m as { default: unknown }).default;
  m = await m;
  const cv = m as Partial<CvModule>;
  if (!cv || typeof cv.Mat !== 'function') {
    await new Promise<void>((resolve) => {
      (cv as { onRuntimeInitialized?: () => void }).onRuntimeInitialized = resolve;
    });
  }
  const caps = cvCapabilities(cv);
  const missing = (['solvePnP', 'projectPoints', 'rodrigues'] as const).filter((k) => !caps[k]);
  if (missing.length) throw new Error(`OpenCV.js build is missing required APIs: ${missing.join(', ')}`);
  return cv as CvModule;
}

let loading: Promise<CvModule> | null = null;

/**
 * Loaded through a classic <script> from our own origin (Vite emits the file
 * as a hashed static asset). A bundled `import()` does not work: the CJS
 * export is a Promise, and the bundler's ESM interop copies its prototype
 * onto the namespace object, which then breaks `import()` resolution
 * ("Promise.prototype.then called on incompatible receiver"). The UMD
 * wrapper's browser branch sets `globalThis.cv` instead.
 */
export function loadOpenCv(): Promise<CvModule> {
  loading ??= (async () => {
    const g = globalThis as { cv?: unknown };
    if (!g.cv) {
      const { default: url } = await import('@techstark/opencv-js/dist/opencv.js?url');
      await new Promise<void>((resolve, reject) => {
        const s = document.createElement('script');
        s.src = url;
        s.async = true;
        s.onload = () => resolve();
        s.onerror = () => reject(new Error(`Failed to load local OpenCV.js asset (${url})`));
        document.head.appendChild(s);
      });
    }
    if (!g.cv) throw new Error('OpenCV.js loaded but did not define cv');
    const cv = await resolveCv(g.cv);
    g.cv = cv;
    return cv;
  })().catch((e: unknown) => {
    loading = null;
    throw e instanceof Error ? e : new Error(String(e));
  });
  return loading;
}
