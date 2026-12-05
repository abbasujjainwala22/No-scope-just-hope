// Detector parameter bench in real Chrome, using the vendored AprilTag worker
// and its genuine message protocol. Small tag36h11 renders (from the upstream
// reference image) at known positions, with optional blur and low contrast.
// Compares quadDecimate 2 vs 1 and decodeSharpening 0.25 vs 0.5.
// Reports detection rate, mean decision margin and corner error vs truth.
// Synthetic only: physical prints must still be tested on the phone.
// Usage: npm run build && npm run bench:detector
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 4182;
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'pipe' });
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('preview server did not start')), 20000);
  server.stdout.on('data', (d) => String(d).includes(String(PORT)) && (clearTimeout(t), res()));
});
const browser = await chromium.launch({ executablePath: chromePath, headless: true });
try {
  const page = await browser.newPage();
  await page.goto(`http://localhost:${PORT}/`);
  const png = readFileSync(join(root, 'tests/fixtures/apriltags_test.png')).toString('base64');
  const configs = [
    { name: 'old: decimate 2, sharpen 0.25', params: { quadDecimate: 2, quadSigma: 0, refineEdges: true, decodeSharpening: 0.25 } },
    { name: 'new: decimate 1, sharpen 0.25', params: { quadDecimate: 1, quadSigma: 0, refineEdges: true, decodeSharpening: 0.25 } },
    { name: 'alt: decimate 1, sharpen 0.50', params: { quadDecimate: 1, quadSigma: 0, refineEdges: true, decodeSharpening: 0.5 } },
  ];
  const out = await page.evaluate(
    async ({ png, configs }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const W = 1920, H = 1080;
      const edges = [16, 20, 24, 30, 40, 50, 60, 80, 100];
      const blurs = [0, 1, 2];
      const contrasts = [1, 0.35];
      // Scene: 8 tag copies per frame at different sub-pixel offsets.
      function scene(edge, blur, contrast, k) {
        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, W, H);
        ctx.filter = blur ? `blur(${blur}px)` : 'none';
        const s = edge / 250;
        const truths = [];
        for (let i = 0; i < 8; i++) {
          const x0 = 150 + (i % 4) * 420 + ((k * 0.37 + i * 0.13) % 1);
          const y0 = 250 + Math.floor(i / 4) * 450 + ((k * 0.61 + i * 0.29) % 1);
          // Source black square (95,76)-(345,326) plus 30 px white quiet zone.
          ctx.drawImage(img, 65, 46, 310, 310, x0 - 30 * s, y0 - 30 * s, 310 * s, 310 * s);
          truths.push({ x0, y0, e: edge });
        }
        const d = ctx.getImageData(0, 0, W, H).data;
        const g = new Uint8Array(W * H);
        for (let i = 0; i < W * H; i++) {
          const v = 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2];
          g[i] = Math.round(128 + (v - 128) * contrast);
        }
        return { g, truths };
      }
      async function makeWorker(params) {
        const w = new Worker('/apriltag/detector-worker.js');
        await new Promise((res) => (w.onmessage = (e) => e.data.type === 'initialized' && res()));
        await new Promise((res) => {
          w.onmessage = (e) => e.data.type === 'setup-complete' && res();
          w.postMessage({ type: 'setup', family: 'tag36h11', hammingDist: 0, params });
        });
        return w;
      }
      const detect = (w, g) =>
        new Promise((res) => {
          w.onmessage = (e) => e.data.type === 'detection-result' && res(e.data);
          const buf = g.slice().buffer;
          w.postMessage({ type: 'detect', imageData: buf, width: W, height: H }, [buf]);
        });
      const results = {};
      for (const cfg of configs) {
        const w = await makeWorker(cfg.params);
        const rows = [];
        for (const contrast of contrasts)
          for (const blur of blurs)
            for (const edge of edges) {
              let found = 0, margin = 0, err2 = 0, nc = 0, ms = 0, n = 0;
              for (let k = 0; k < 2; k++) {
                const { g, truths } = scene(edge, blur, contrast, k);
                const r = await detect(w, g);
                ms += r.processingTime;
                n += truths.length;
                for (const t of truths) {
                  const cx = t.x0 + t.e / 2, cy = t.y0 + t.e / 2;
                  const det = r.detections.find((d) => d.id === 0 && Math.hypot(d.center.x - cx, d.center.y - cy) < t.e / 2);
                  if (!det) continue;
                  found++;
                  margin += det.decisionMargin;
                  const exp = [
                    { x: t.x0, y: t.y0 + t.e },
                    { x: t.x0 + t.e, y: t.y0 + t.e },
                    { x: t.x0 + t.e, y: t.y0 },
                    { x: t.x0, y: t.y0 },
                  ];
                  det.corners.forEach((p, j) => ((err2 += (p.x - exp[j].x) ** 2 + (p.y - exp[j].y) ** 2), nc++));
                }
              }
              rows.push({ contrast, blur, edge, rate: found / n, margin: found ? margin / found : 0, cornerRms: nc ? Math.sqrt(err2 / nc) : null, ms: ms / 2 });
            }
        w.terminate();
        results[cfg.name] = rows;
      }
      return results;
    },
    { png, configs },
  );
  for (const [name, rows] of Object.entries(out)) {
    console.log(`\n=== ${name}`);
    for (const contrast of [1, 0.35])
      for (const blur of [0, 1, 2]) {
        const rs = rows.filter((r) => r.contrast === contrast && r.blur === blur);
        console.log(
          `contrast ${contrast} blur ${blur}px | ` +
            rs.map((r) => `${r.edge}px:${Math.round(r.rate * 100)}%${r.rate ? `/m${r.margin.toFixed(0)}/e${r.cornerRms.toFixed(2)}` : ''}`).join(' ') +
            ` | ${(rs.reduce((s, r) => s + r.ms, 0) / rs.length).toFixed(0)} ms/frame`,
        );
      }
  }
} finally {
  await browser.close();
  server.kill();
}
