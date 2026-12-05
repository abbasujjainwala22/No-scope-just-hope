/**
 * Planar homography (4-point DLT) used to map between a wall frame and the
 * wall plane. Pure TypeScript; OpenCV is only used for the pixel warp.
 */
export interface P {
  x: number;
  y: number;
}
export type H3 = [number, number, number, number, number, number, number, number, number];

/** H such that dst ~ H · src for 4 point pairs (no 3 collinear). */
export function homography(src: P[], dst: P[]): H3 {
  if (src.length !== 4 || dst.length !== 4) throw new Error('Need exactly 4 point pairs');
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solve(A, b);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) throw new Error('Degenerate corners (points collinear or repeated)');
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

export function apply(H: H3, p: P): P {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w };
}

export function invert(H: H3): H3 {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-15) throw new Error('Singular homography');
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

/** Convex, non-degenerate quadrilateral in the given order? */
export function isConvexQuad(q: P[]): boolean {
  if (q.length !== 4) return false;
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(z) < 1e-9) return false;
    const s = Math.sign(z);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

/**
 * Wall-plane mapping for a frame. Corners are the user's marks
 * [bottom-left, bottom-right, top-right, top-left] in frame pixels; they map
 * to wall coordinates (u along the wall, v up from the floor, metres) of the
 * visible extent.
 */
export function frameToWall(cornersPx: P[], extentM: { u0: number; u1: number; v0: number; v1: number }): H3 {
  return homography(cornersPx, [
    { x: extentM.u0, y: extentM.v0 },
    { x: extentM.u1, y: extentM.v0 },
    { x: extentM.u1, y: extentM.v1 },
    { x: extentM.u0, y: extentM.v1 },
  ]);
}

/** Map an axis-aligned rectangle drawn on the frame to a wall opening (metres). */
export function rectToWallOpening(Hfw: H3, rectPx: { x0: number; y0: number; x1: number; y1: number }): { u0: number; u1: number; v0: number; v1: number } {
  const pts = [
    { x: rectPx.x0, y: rectPx.y1 },
    { x: rectPx.x1, y: rectPx.y1 },
    { x: rectPx.x1, y: rectPx.y0 },
    { x: rectPx.x0, y: rectPx.y0 },
  ].map((p) => apply(Hfw, p));
  const us = pts.map((p) => p.x), vs = pts.map((p) => p.y);
  return { u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) };
}
