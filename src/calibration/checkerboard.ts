/**
 * Checkerboard inner-corner detection + subpixel refinement in TypeScript.
 *
 * Why not OpenCV: the installed OpenCV.js (5.0.0) and the other prebuilt
 * OpenCV.js builds checked (4.10, 4.12, 4.13 official, opencv-wasm 4.3)
 * do NOT export findChessboardCorners, findChessboardCornersSB or
 * cornerSubPix. They do export calibrateCameraExtended, which is used for
 * the actual calibration (see checkerboardCalibration.ts).
 *
 * Method (same idea as OpenCV's classic detector):
 *  1. Adaptive mean threshold (several block sizes), optional erosion so
 *     diagonally touching black squares separate.
 *  2. 4-connected dark components → quadrilateral fit, shape checks.
 *  3. Inner corners = points where corners of two black quads meet.
 *  4. Grid graph from quad edges → ordered innerX × innerY lattice.
 *  5. Gradient-based subpixel refinement (the cornerSubPix equations) on
 *     the full-resolution image.
 * Output coordinates use the OpenCV convention: pixel (i, j) centre = (i, j).
 */

export interface Pt {
  x: number;
  y: number;
}

export interface BoardFound {
  found: true;
  /** Row-major: innerX corners per row, innerY rows. OpenCV pixel convention. */
  corners: Pt[];
  innerX: number;
  innerY: number;
  squarePx: number;
  /** Median 10–90 % edge rise distance in px (blur proxy; ~1 px for a sharp edge). */
  blurPx: number;
  /** Median black/white contrast across sampled edges (0–255). */
  contrast: number;
  /** Max corner movement during subpixel refinement (px). */
  maxRefineShiftPx: number;
  attempt: string;
}

export interface BoardNotFound {
  found: false;
  reason: string;
  cornersSeen: number;
}

export type BoardResult = BoardFound | BoardNotFound;

interface Quad {
  pts: [Pt, Pt, Pt, Pt]; // polygon order
  side: number;
  /** Node index per corner, or -1. */
  node: [number, number, number, number];
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Integer box downscale; returns the factor actually used. */
function downscale(gray: Uint8Array, w: number, h: number, maxSide: number): { img: Uint8Array; w: number; h: number; f: number } {
  const f = Math.max(1, Math.ceil(Math.max(w, h) / maxSide));
  if (f === 1) return { img: gray, w, h, f };
  const sw = Math.floor(w / f), sh = Math.floor(h / f);
  const out = new Uint8Array(sw * sh);
  const n = f * f;
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      let s = 0;
      for (let dy = 0; dy < f; dy++) {
        const row = (y * f + dy) * w + x * f;
        for (let dx = 0; dx < f; dx++) s += gray[row + dx];
      }
      out[y * sw + x] = (s / n) | 0;
    }
  return { img: out, w: sw, h: sh, f };
}

/** dark = 1 where pixel < local mean − c (box of side `block`). */
function adaptiveDark(img: Uint8Array, w: number, h: number, block: number, c: number): Uint8Array {
  const W1 = w + 1;
  const integ = new Float64Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += img[y * w + x];
      integ[(y + 1) * W1 + x + 1] = integ[y * W1 + x + 1] + row;
    }
  }
  const r = block >> 1;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const s = integ[y1 * W1 + x1] - integ[y0 * W1 + x1] - integ[y1 * W1 + x0] + integ[y0 * W1 + x0];
      const mean = s / ((y1 - y0) * (x1 - x0));
      out[y * w + x] = img[y * w + x] < mean - c ? 1 : 0;
    }
  }
  return out;
}

function erode(m: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      out[i] = m[i] & m[i - 1] & m[i + 1] & m[i - w] & m[i + w];
    }
  return out;
}

/** 4-connected components → candidate quads. */
function findQuads(mask: Uint8Array, w: number, h: number): Quad[] {
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  const pix = new Int32Array(w * h);
  const quads: Quad[] = [];
  const minArea = 25;
  const maxArea = (w * h) / 15;
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || seen[start]) continue;
    let sp = 0, n = 0, touchesBorder = false;
    stack[sp++] = start;
    seen[start] = 1;
    while (sp) {
      const i = stack[--sp];
      pix[n++] = i;
      const x = i % w, y = (i / w) | 0;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesBorder = true;
      if (x > 0 && mask[i - 1] && !seen[i - 1]) (seen[i - 1] = 1), (stack[sp++] = i - 1);
      if (x < w - 1 && mask[i + 1] && !seen[i + 1]) (seen[i + 1] = 1), (stack[sp++] = i + 1);
      if (y > 0 && mask[i - w] && !seen[i - w]) (seen[i - w] = 1), (stack[sp++] = i - w);
      if (y < h - 1 && mask[i + w] && !seen[i + w]) (seen[i + w] = 1), (stack[sp++] = i + w);
    }
    if (touchesBorder || n < minArea || n > maxArea) continue;
    const q = fitQuad(pix, n, w);
    if (q) quads.push(q);
  }
  return quads;
}

function fitQuad(pix: Int32Array, n: number, w: number): Quad | null {
  let cx = 0, cy = 0;
  for (let k = 0; k < n; k++) {
    cx += pix[k] % w;
    cy += (pix[k] / w) | 0;
  }
  cx /= n;
  cy /= n;
  const P = (k: number): Pt => ({ x: (pix[k] % w) + 0.5, y: ((pix[k] / w) | 0) + 0.5 });
  const far = (fx: (p: Pt) => number) => {
    let best = -Infinity, bi = 0;
    for (let k = 0; k < n; k++) {
      const v = fx(P(k));
      if (v > best) (best = v), (bi = k);
    }
    return { p: P(bi), v: best };
  };
  const c = { x: cx + 0.5, y: cy + 0.5 };
  const p1 = far((p) => dist(p, c)).p;
  const p2 = far((p) => dist(p, p1)).p;
  const dx = p2.x - p1.x, dy = p2.y - p1.y;
  const L = Math.hypot(dx, dy);
  if (L < 5) return null;
  const side = (p: Pt) => ((p.x - p1.x) * dy - (p.y - p1.y) * dx) / L;
  const a = far((p) => side(p));
  const b = far((p) => -side(p));
  if (a.v < 2 || b.v < 2) return null;
  const pts: [Pt, Pt, Pt, Pt] = [p1, a.p, p2, b.p];
  // Pixel-centre polygon is ~0.5 px inside the true outline; grow by 0.5 px for the area check.
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const p = pts[i], q = pts[(i + 1) % 4];
    area += p.x * q.y - q.x * p.y;
  }
  area = Math.abs(area) / 2;
  const sides = [0, 1, 2, 3].map((i) => dist(pts[i], pts[(i + 1) % 4]));
  const perim = sides.reduce((s, v) => s + v, 0);
  const grown = area + perim * 0.5 + 1;
  const fill = n / grown;
  if (fill < 0.82 || fill > 1.12) return null;
  const minS = Math.min(...sides), maxS = Math.max(...sides);
  if (minS < 3 || maxS / minS > 4) return null;
  // Convexity
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const A = pts[i], B = pts[(i + 1) % 4], C = pts[(i + 2) % 4];
    const z = (B.x - A.x) * (C.y - B.y) - (B.y - A.y) * (C.x - B.x);
    const s = Math.sign(z);
    if (sign && s !== sign) return null;
    sign = s;
  }
  return { pts, side: perim / 4, node: [-1, -1, -1, -1] };
}

/** Link quad corners that meet → inner-corner nodes. */
function linkCorners(quads: Quad[]): Pt[] {
  const nodes: Pt[] = [];
  for (let i = 0; i < quads.length; i++) {
    for (let ci = 0; ci < 4; ci++) {
      if (quads[i].node[ci] >= 0) continue;
      const a = quads[i].pts[ci];
      let best = Infinity, bj = -1, bcj = -1;
      for (let j = 0; j < quads.length; j++) {
        if (j === i) continue;
        const thr = 0.4 * Math.min(quads[i].side, quads[j].side);
        for (let cj = 0; cj < 4; cj++) {
          if (quads[j].node[cj] >= 0) continue;
          const d = dist(a, quads[j].pts[cj]);
          if (d < thr && d < best) (best = d), (bj = j), (bcj = cj);
        }
      }
      if (bj < 0) continue;
      const b = quads[bj].pts[bcj];
      const id = nodes.length;
      nodes.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      quads[i].node[ci] = id;
      quads[bj].node[bcj] = id;
    }
  }
  return nodes;
}

function buildAdjacency(quads: Quad[], nNodes: number): Set<number>[] {
  const adj = Array.from({ length: nNodes }, () => new Set<number>());
  for (const q of quads)
    for (let i = 0; i < 4; i++) {
      const a = q.node[i], b = q.node[(i + 1) % 4];
      if (a >= 0 && b >= 0 && a !== b) adj[a].add(b), adj[b].add(a);
    }
  return adj;
}

function components(adj: Set<number>[]): number[][] {
  const seen = new Uint8Array(adj.length);
  const out: number[][] = [];
  for (let s = 0; s < adj.length; s++) {
    if (seen[s] || adj[s].size === 0) continue;
    const comp: number[] = [];
    const st = [s];
    seen[s] = 1;
    while (st.length) {
      const v = st.pop()!;
      comp.push(v);
      for (const u of adj[v]) if (!seen[u]) (seen[u] = 1), st.push(u);
    }
    out.push(comp);
  }
  return out;
}

/** Walk straight from prev→cur; returns visited nodes including start. */
function walk(adj: Set<number>[], nodes: Pt[], start: number, first: number, maxLen: number): number[] {
  const path = [start, first];
  while (path.length < maxLen + 2) {
    const prev = nodes[path[path.length - 2]], cur = nodes[path[path.length - 1]];
    const dx = cur.x - prev.x, dy = cur.y - prev.y;
    const dl = Math.hypot(dx, dy);
    let best = 0.8, bn = -1;
    for (const nb of adj[path[path.length - 1]]) {
      if (nb === path[path.length - 2]) continue;
      const v = nodes[nb];
      const ex = v.x - cur.x, ey = v.y - cur.y;
      const c = (dx * ex + dy * ey) / (dl * Math.hypot(ex, ey));
      if (c > best) (best = c), (bn = nb);
    }
    if (bn < 0) break;
    path.push(bn);
  }
  return path;
}

/** Order a complete grid component into innerY rows × innerX columns. */
function orderGrid(adj: Set<number>[], nodes: Pt[], comp: number[], innerX: number, innerY: number): number[] | null {
  const corners = comp.filter((v) => adj[v].size === 2);
  if (corners.length !== 4) return null;
  for (const c0 of corners) {
    const [a, b] = [...adj[c0]];
    const wa = walk(adj, nodes, c0, a, Math.max(innerX, innerY));
    const wb = walk(adj, nodes, c0, b, Math.max(innerX, innerY));
    let colWalk: number[], rowWalk: number[];
    if (wa.length === innerX && wb.length === innerY) (rowWalk = wa), (colWalk = wb);
    else if (wb.length === innerX && wa.length === innerY) (rowWalk = wb), (colWalk = wa);
    else continue;
    const grid: number[] = [];
    let ok = true;
    let prevRow: number[] = rowWalk;
    grid.push(...rowWalk);
    for (let r = 1; r < innerY && ok; r++) {
      const s = colWalk[r];
      // First step direction = previous row's first step.
      const d0 = { x: nodes[prevRow[1]].x - nodes[prevRow[0]].x, y: nodes[prevRow[1]].y - nodes[prevRow[0]].y };
      let best = 0.7, bn = -1;
      for (const nb of adj[s]) {
        const e = { x: nodes[nb].x - nodes[s].x, y: nodes[nb].y - nodes[s].y };
        const c = (d0.x * e.x + d0.y * e.y) / (Math.hypot(d0.x, d0.y) * Math.hypot(e.x, e.y));
        if (c > best) (best = c), (bn = nb);
      }
      if (bn < 0) {
        ok = false;
        break;
      }
      const row = walk(adj, nodes, s, bn, innerX);
      if (row.length !== innerX) ok = false;
      else {
        grid.push(...row);
        prevRow = row;
      }
    }
    if (!ok || new Set(grid).size !== innerX * innerY) continue;
    // Consistent handedness: x-axis × y-axis > 0 in image coordinates (y down).
    const p0 = nodes[grid[0]], px = nodes[grid[innerX - 1]], py = nodes[grid[(innerY - 1) * innerX]];
    const cross = (px.x - p0.x) * (py.y - p0.y) - (px.y - p0.y) * (py.x - p0.x);
    if (cross < 0) {
      const flipped: number[] = [];
      for (let r = 0; r < innerY; r++) for (let c = innerX - 1; c >= 0; c--) flipped.push(grid[r * innerX + c]);
      return flipped;
    }
    return grid;
  }
  return null;
}

function bilinear(img: Uint8Array, w: number, h: number, x: number, y: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) return NaN;
  const fx = x - x0, fy = y - y0, i = y0 * w + x0;
  return (img[i] * (1 - fx) + img[i + 1] * fx) * (1 - fy) + (img[i + w] * (1 - fx) + img[i + w + 1] * fx) * fy;
}

/**
 * cornerSubPix equations: for each pixel p near corner q, the gradient g at p
 * is orthogonal to (p − q). Solve Σ w g gᵀ q = Σ w g gᵀ p, iterate.
 * Gradients sampled at sub-pixel positions around the current estimate.
 */
export function refineCorner(img: Uint8Array, w: number, h: number, q0: Pt, half: number, maxIter = 40, eps = 0.005): Pt | null {
  let q = { ...q0 };
  const sigma2 = (half * half) / 2;
  for (let it = 0; it < maxIter; it++) {
    let a = 0, b = 0, c = 0, bx = 0, by = 0;
    for (let j = -half; j <= half; j++)
      for (let i = -half; i <= half; i++) {
        const px = q.x + i, py = q.y + j;
        const gx = (bilinear(img, w, h, px + 1, py) - bilinear(img, w, h, px - 1, py)) / 2;
        const gy = (bilinear(img, w, h, px, py + 1) - bilinear(img, w, h, px, py - 1)) / 2;
        if (!Number.isFinite(gx) || !Number.isFinite(gy)) return null;
        const wt = Math.exp(-(i * i + j * j) / (2 * sigma2));
        const gxx = gx * gx * wt, gxy = gx * gy * wt, gyy = gy * gy * wt;
        a += gxx;
        b += gxy;
        c += gyy;
        bx += gxx * px + gxy * py;
        by += gxy * px + gyy * py;
      }
    const det = a * c - b * b;
    if (Math.abs(det) < 1e-9) return null;
    const nx = (c * bx - b * by) / det;
    const ny = (a * by - b * bx) / det;
    const step = Math.hypot(nx - q.x, ny - q.y);
    q = { x: nx, y: ny };
    if (dist(q, q0) > half) return null;
    if (step < eps) break;
  }
  return q;
}

/** 10–90 % rise distance of the edge between two neighbouring corners. */
function edgeRise(img: Uint8Array, w: number, h: number, a: Pt, b: Pt): { rise: number; contrast: number } | null {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const L = dist(a, b);
  const nx = -(b.y - a.y) / L, ny = (b.x - a.x) / L;
  const r = Math.max(3, Math.min(0.3 * L, 12));
  const step = 0.25;
  const prof: number[] = [];
  for (let t = -r; t <= r + 1e-9; t += step) {
    // Average along the edge direction to reduce noise.
    let s = 0, k = 0;
    for (let u = -0.15; u <= 0.15 + 1e-9; u += 0.15) {
      const v = bilinear(img, w, h, mx + nx * t + (b.x - a.x) * u, my + ny * t + (b.y - a.y) * u);
      if (Number.isFinite(v)) (s += v), k++;
    }
    if (!k) return null;
    prof.push(s / k);
  }
  const n = prof.length, e = Math.max(2, Math.floor(n * 0.12));
  const lo = prof.slice(0, e).reduce((s, v) => s + v, 0) / e;
  const hi = prof.slice(n - e).reduce((s, v) => s + v, 0) / e;
  const contrast = Math.abs(hi - lo);
  if (contrast < 10) return null;
  const sgn = hi > lo ? 1 : -1;
  const norm = prof.map((v) => (sgn * (v - lo)) / contrast);
  const cross = (level: number) => {
    for (let i = 1; i < n; i++)
      if (norm[i - 1] < level && norm[i] >= level) return (i - 1 + (level - norm[i - 1]) / (norm[i] - norm[i - 1])) * step;
    return NaN;
  };
  const rise = cross(0.9) - cross(0.1);
  return Number.isFinite(rise) ? { rise, contrast } : null;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((p, q) => p - q);
  const m = s.length >> 1;
  return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : NaN;
};

export function detectCheckerboard(gray: Uint8Array, width: number, height: number, innerX = 9, innerY = 6): BoardResult {
  const N = innerX * innerY;
  const small = downscale(gray, width, height, 960);
  const minSide = Math.min(small.w, small.h);
  let bestSeen = 0;
  const blocks = [0.2, 0.1, 0.05].map((f) => Math.max(11, Math.round(minSide * f) | 1));
  for (const block of blocks)
    for (const er of [0, 1, 2]) {
      let mask = adaptiveDark(small.img, small.w, small.h, block, 4);
      for (let k = 0; k < er; k++) mask = erode(mask, small.w, small.h);
      const quads = findQuads(mask, small.w, small.h);
      if (quads.length < Math.floor(N / 2)) continue;
      const nodes = linkCorners(quads);
      const adj = buildAdjacency(quads, nodes.length);
      const comps = components(adj).sort((p, q) => q.length - p.length);
      if (!comps.length) continue;
      bestSeen = Math.max(bestSeen, comps[0].length);
      const comp = comps.find((c) => c.length === N);
      if (!comp) continue;
      const order = orderGrid(adj, nodes, comp, innerX, innerY);
      if (!order) continue;
      // Small-image pixel-centre coords → full-res OpenCV convention.
      const f = small.f;
      const coarse = order.map((i) => ({ x: nodes[i].x * f - 0.5, y: nodes[i].y * f - 0.5 }));
      const edges: number[] = [];
      for (let r = 0; r < innerY; r++)
        for (let c = 0; c < innerX; c++) {
          if (c + 1 < innerX) edges.push(dist(coarse[r * innerX + c], coarse[r * innerX + c + 1]));
          if (r + 1 < innerY) edges.push(dist(coarse[r * innerX + c], coarse[(r + 1) * innerX + c]));
        }
      const squarePx = median(edges);
      const half = Math.max(2, Math.min(11, Math.round(squarePx * 0.25)));
      const refined: Pt[] = [];
      let maxShift = 0;
      let failed = false;
      for (const p of coarse) {
        if (p.x < half + 3 || p.y < half + 3 || p.x > width - half - 4 || p.y > height - half - 4) {
          failed = true;
          break;
        }
        const q = refineCorner(gray, width, height, p, half);
        if (!q) {
          failed = true;
          break;
        }
        maxShift = Math.max(maxShift, dist(p, q));
        refined.push(q);
      }
      if (failed) return { found: false, reason: 'Board too close to the image edge or corners could not be refined.', cornersSeen: N };
      const rises: number[] = [], contrasts: number[] = [];
      for (let r = 0; r < innerY; r++)
        for (let c = 0; c < innerX; c++) {
          const a = refined[r * innerX + c];
          for (const nb of [c + 1 < innerX ? refined[r * innerX + c + 1] : null, r + 1 < innerY ? refined[(r + 1) * innerX + c] : null]) {
            if (!nb) continue;
            const e = edgeRise(gray, width, height, a, nb);
            if (e) rises.push(e.rise), contrasts.push(e.contrast);
          }
        }
      return {
        found: true,
        corners: refined,
        innerX,
        innerY,
        squarePx,
        blurPx: rises.length ? median(rises) : NaN,
        contrast: contrasts.length ? median(contrasts) : NaN,
        maxRefineShiftPx: maxShift,
        attempt: `block ${block}, erode ${er}, scale 1/${f}`,
      };
    }
  return {
    found: false,
    reason: bestSeen ? `Only ${bestSeen} of ${N} inner corners linked. Show the whole board, flat, with a white margin.` : 'No checkerboard found.',
    cornersSeen: bestSeen,
  };
}

/** Pose-diversity descriptor: centre, scale, and two perspective (tilt) ratios. */
export function viewDescriptor(c: Pt[], innerX: number, innerY: number, width: number, height: number): number[] {
  const tl = c[0], tr = c[innerX - 1], bl = c[(innerY - 1) * innerX], br = c[innerY * innerX - 1];
  const cx = (tl.x + tr.x + bl.x + br.x) / 4 / width;
  const cy = (tl.y + tr.y + bl.y + br.y) / 4 / height;
  const diag = Math.hypot(width, height);
  const scale = (dist(tl, br) + dist(tr, bl)) / 2 / diag;
  const top = dist(tl, tr), bottom = dist(bl, br), left = dist(tl, bl), right = dist(tr, br);
  return [cx, cy, scale, top / bottom - 1, left / right - 1];
}

export function isRedundant(d: number[], others: number[][]): boolean {
  return others.some(
    (o) =>
      Math.abs(d[0] - o[0]) < 0.06 &&
      Math.abs(d[1] - o[1]) < 0.06 &&
      Math.abs(d[2] - o[2]) / Math.max(o[2], 1e-6) < 0.1 &&
      Math.abs(d[3] - o[3]) < 0.06 &&
      Math.abs(d[4] - o[4]) < 0.06,
  );
}

/** Fraction of a g×g grid over the image touched by any corner of any view. */
export function coverage(views: { corners: Pt[] }[], width: number, height: number, g = 4): number {
  const cells = new Set<number>();
  for (const v of views)
    for (const p of v.corners) {
      const i = Math.min(g - 1, Math.max(0, Math.floor((p.x / width) * g)));
      const j = Math.min(g - 1, Math.max(0, Math.floor((p.y / height) * g)));
      cells.add(j * g + i);
    }
  return cells.size / (g * g);
}
