import type { Point2, TagDetection } from '../detection/types';

/**
 * Draws tag quadrilaterals on a canvas laid over a media element that uses
 * `object-fit: contain`. Detection coordinates are in detector-frame pixels;
 * they are mapped to the element's letterboxed content rectangle (display
 * only; CSS coordinates are never fed back into pose estimation).
 * `reprojected` = corners re-projected from estimated poses, drawn as cyan
 * crosses so pose fit is visible against the detected (green) outline.
 */
export function drawDetections(
  canvas: HTMLCanvasElement,
  detections: TagDetection[],
  frameWidth: number,
  frameHeight: number,
  reprojected: Point2[][] = [],
): void {
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  const dpr = window.devicePixelRatio || 1;
  const pw = Math.round(cssW * dpr);
  const ph = Math.round(cssH * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, pw, ph);
  if (!detections.length || !frameWidth || !frameHeight) return;

  const scale = Math.min(cssW / frameWidth, cssH / frameHeight);
  const ox = (cssW - frameWidth * scale) / 2;
  const oy = (cssH - frameHeight * scale) / 2;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const X = (x: number) => ox + x * scale;
  const Y = (y: number) => oy + y * scale;

  for (const d of detections) {
    const c = d.corners;
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#22c55e';
    ctx.beginPath();
    ctx.moveTo(X(c[0].x), Y(c[0].y));
    for (let i = 1; i < 4; i++) ctx.lineTo(X(c[i].x), Y(c[i].y));
    ctx.closePath();
    ctx.stroke();

    // Corner 0 marked so orientation is visible.
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(X(c[0].x), Y(c[0].y), 5, 0, Math.PI * 2);
    ctx.fill();

    const label = `ID ${d.id}`;
    ctx.font = '600 15px system-ui, sans-serif';
    const tw = ctx.measureText(label).width;
    const lx = X(d.center.x) - tw / 2;
    const ly = Y(d.center.y);
    ctx.fillStyle = 'rgba(15,23,42,0.85)';
    ctx.fillRect(lx - 6, ly - 12, tw + 12, 24);
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, lx, ly);
  }

  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 2;
  for (const pts of reprojected) {
    for (const p of pts) {
      const x = X(p.x), y = Y(p.y);
      ctx.beginPath();
      ctx.moveTo(x - 6, y);
      ctx.lineTo(x + 6, y);
      ctx.moveTo(x, y - 6);
      ctx.lineTo(x, y + 6);
      ctx.stroke();
    }
  }
}

export function clearOverlay(canvas: HTMLCanvasElement | null): void {
  const ctx = canvas?.getContext('2d');
  if (canvas && ctx) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
}
