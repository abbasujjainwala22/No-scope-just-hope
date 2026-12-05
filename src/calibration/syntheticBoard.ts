/**
 * Self-contained synthetic renderer (no imports, so Node can load it
 * directly for e2e fixtures). Renders a planar checkerboard (or any planar
 * pattern) seen by a pinhole camera with OpenCV 5-parameter distortion,
 * with supersampled anti-aliasing. OpenCV pixel convention (centre at
 * integer coordinates).
 */

export interface SynthCamera {
  width: number;
  height: number;
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  /** k1, k2, p1, p2, k3 */
  dist: [number, number, number, number, number];
}

export type Mat3s = [number, number, number, number, number, number, number, number, number];

export function rodriguesS(r: [number, number, number]): Mat3s {
  const t = Math.hypot(r[0], r[1], r[2]);
  if (t < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const x = r[0] / t, y = r[1] / t, z = r[2] / t;
  const c = Math.cos(t), s = Math.sin(t), C = 1 - c;
  return [c + x * x * C, x * y * C - z * s, x * z * C + y * s, y * x * C + z * s, c + y * y * C, y * z * C - x * s, z * x * C - y * s, z * y * C + x * s, c + z * z * C];
}

export function distortNorm(x: number, y: number, d: SynthCamera['dist']): [number, number] {
  const [k1, k2, p1, p2, k3] = d;
  const r2 = x * x + y * y;
  const rad = 1 + k1 * r2 + k2 * r2 * r2 + k3 * r2 * r2 * r2;
  return [x * rad + 2 * p1 * x * y + p2 * (r2 + 2 * x * x), y * rad + p1 * (r2 + 2 * y * y) + 2 * p2 * x * y];
}

function undistortNorm(xd: number, yd: number, d: SynthCamera['dist']): [number, number] {
  let x = xd, y = yd;
  if (!d[0] && !d[1] && !d[2] && !d[3] && !d[4]) return [x, y];
  for (let i = 0; i < 10; i++) {
    const [dx, dy] = distortNorm(x, y, d);
    x -= dx - xd;
    y -= dy - yd;
  }
  return [x, y];
}

/** Project a board-plane point (mm, z = 0) to pixels. */
export function projectS(cam: SynthCamera, R: Mat3s, t: [number, number, number], X: number, Y: number): { x: number; y: number } {
  const xc = R[0] * X + R[1] * Y + t[0];
  const yc = R[3] * X + R[4] * Y + t[1];
  const zc = R[6] * X + R[7] * Y + t[2];
  const [xd, yd] = distortNorm(xc / zc, yc / zc, cam.dist);
  return { x: cam.fx * xd + cam.cx, y: cam.fy * yd + cam.cy };
}

function inv3(m: Mat3s): Mat3s {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

/**
 * Render with `ss`×`ss` supersampling. `pattern(X, Y)` returns intensity
 * 0–255 at board-plane point (mm). Background (behind the plane) = 128.
 */
export function renderPlane(
  cam: SynthCamera,
  R: Mat3s,
  t: [number, number, number],
  pattern: (X: number, Y: number) => number,
  ss = 3,
  noise = 0,
  seed = 1,
): Uint8Array {
  // Plane homography in normalized coords: [x y 1]^T ~ [r1 r2 t] [X Y 1]^T
  const Hn: Mat3s = [R[0], R[1], t[0], R[3], R[4], t[1], R[6], R[7], t[2]];
  const Hi = inv3(Hn);
  const out = new Uint8Array(cam.width * cam.height);
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) - 0.5;
  for (let v = 0; v < cam.height; v++)
    for (let u = 0; u < cam.width; u++) {
      let acc = 0;
      for (let j = 0; j < ss; j++)
        for (let i = 0; i < ss; i++) {
          const pu = u - 0.5 + (i + 0.5) / ss, pv = v - 0.5 + (j + 0.5) / ss;
          const [xn, yn] = undistortNorm((pu - cam.cx) / cam.fx, (pv - cam.cy) / cam.fy, cam.dist);
          const w = Hi[6] * xn + Hi[7] * yn + Hi[8];
          const X = (Hi[0] * xn + Hi[1] * yn + Hi[2]) / w;
          const Y = (Hi[3] * xn + Hi[4] * yn + Hi[5]) / w;
          acc += w > 0 ? pattern(X, Y) : 128;
        }
      const val = acc / (ss * ss) + noise * 2 * rnd();
      out[v * cam.width + u] = val < 0 ? 0 : val > 255 ? 255 : Math.round(val);
    }
  return out;
}

/**
 * Checkerboard on white paper: squaresX × squaresY squares of `sq` mm, origin
 * at the first INNER corner (matches calibration object points), top-left
 * square black, with a white margin of `marginSq` squares.
 */
export function checkerPattern(squaresX: number, squaresY: number, sq: number, marginSq = 1, paper = 235, ink = 25) {
  return (X: number, Y: number): number => {
    const gx = X / sq + 1, gy = Y / sq + 1; // board square coords, 0..squares
    if (gx < -marginSq || gy < -marginSq || gx > squaresX + marginSq || gy > squaresY + marginSq) return 128;
    if (gx < 0 || gy < 0 || gx >= squaresX || gy >= squaresY) return paper;
    return (Math.floor(gx) + Math.floor(gy)) % 2 === 0 ? ink : paper;
  };
}

/** Ground-truth inner corners (row-major) for a 10×7 board → 9×6. */
export function trueInnerCorners(cam: SynthCamera, R: Mat3s, t: [number, number, number], innerX: number, innerY: number, sq: number) {
  const pts: { x: number; y: number }[] = [];
  for (let r = 0; r < innerY; r++) for (let c = 0; c < innerX; c++) pts.push(projectS(cam, R, t, c * sq, r * sq));
  return pts;
}

/** A set of diverse board poses (rvec, t in mm) for a 9×6 / 25 mm board. */
export function standardViews(): { r: [number, number, number]; t: [number, number, number] }[] {
  // Board centre is at (100, 62.5) mm from its first inner corner.
  const c = (r: [number, number, number], ox: number, oy: number, z: number) => {
    const R = rodriguesS(r);
    // Put the board centre at (ox, oy, z) in camera coordinates.
    const t: [number, number, number] = [ox - (R[0] * 100 + R[1] * 62.5), oy - (R[3] * 100 + R[4] * 62.5), z - (R[6] * 100 + R[7] * 62.5)];
    return { r, t };
  };
  return [
    c([0, 0, 0], 0, 0, 420),
    c([0.35, 0, 0], 0, 0, 450),
    c([-0.35, 0, 0], 0, 0, 450),
    c([0, 0.4, 0], 0, 0, 450),
    c([0, -0.4, 0], 0, 0, 450),
    c([0.25, 0.25, 0.1], -70, -45, 480),
    c([-0.25, 0.25, -0.1], 70, -45, 480),
    c([0.25, -0.25, 0.1], -70, 45, 480),
    c([-0.25, -0.25, 0.15], 70, 45, 480),
    c([0.1, 0.2, 0.5], -40, 20, 520),
    c([0.2, -0.1, -0.4], 40, -20, 400),
    c([0.45, 0.1, 0], 0, 30, 500),
  ];
}
