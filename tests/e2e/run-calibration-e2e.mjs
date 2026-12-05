// Camera-resolution + checkerboard calibration end-to-end in real Chrome
// against the production build.
//  1. 720p fake camera: app must report 1280x720 (720p), process 1280x720
//     (no upscaling) and show the below-1080p warning.
//  2. 1080p fake camera playing 12 rendered checkerboard views from a known
//     distorted lens: app must report 1920x1080, process 1920x1080, accept
//     >= 10 views, calibrate with OpenCV, and recover the known intrinsics.
// Usage: npm run build && npm run e2e:calib
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { checkerPattern, renderPlane, rodriguesS, standardViews } from '../../src/calibration/syntheticBoard.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = join(root, 'tests/e2e/out');
mkdirSync(outDir, { recursive: true });
const PORT = 4181;
const URL_ = `http://localhost:${PORT}/`;
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const log = (...a) => console.log('[calib-e2e]', ...a);
const fail = (m) => {
  throw new Error(m);
};

function y4m(path, W, H, frames, repeat, fps) {
  const parts = [Buffer.from(`YUV4MPEG2 W${W} H${H} F${fps}:1 Ip A1:1 C420jpeg\n`)];
  const chroma = Buffer.alloc((W * H) / 2, 128);
  for (const f of frames) for (let i = 0; i < repeat; i++) parts.push(Buffer.from('FRAME\n'), Buffer.from(f.buffer, f.byteOffset, f.byteLength), chroma);
  writeFileSync(path, Buffer.concat(parts));
}

async function launch(file) {
  const browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${file}`],
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await context.grantPermissions(['camera']);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => new URL(r.url()).hostname !== 'localhost' && errors.push(`EXTERNAL REQUEST: ${r.url()}`));
  await page.goto(URL_);
  await page.getByTestId('tab-scanner').click();
  await page.getByTestId('detector-state').filter({ hasText: 'ready' }).waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: 'Start Scan' }).click();
  await page.getByTestId('phase').filter({ hasText: 'Scanning' }).waitFor({ timeout: 15000 });
  await page.getByTestId('proc-res').filter({ hasText: 'from' }).waitFor({ timeout: 15000 });
  return { browser, page, errors };
}

const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'pipe' });
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('preview server did not start')), 20000);
  server.stdout.on('data', (d) => String(d).includes(String(PORT)) && (clearTimeout(t), res()));
  server.on('exit', (c) => rej(new Error(`preview exited ${c}`)));
});

let browser;
try {
  const pattern = checkerPattern(10, 7, 25);

  // ---------- 1. 720p camera ----------
  const cam720 = { width: 1280, height: 720, fx: 1000, fy: 1000, cx: 639.5, cy: 359.5, dist: [0, 0, 0, 0, 0] };
  const f720 = join(outDir, 'cam-720p.y4m');
  const v0 = standardViews()[0];
  y4m(f720, 1280, 720, [renderPlane(cam720, rodriguesS(v0.r), v0.t, pattern, 1)], 4, 2);
  ({ browser } = await (async () => {
    const r = await launch(f720);
    const actual = await r.page.getByTestId('cam-actual').innerText();
    const proc = await r.page.getByTestId('proc-res').innerText();
    const report = await r.page.getByTestId('cam-report').innerText();
    log('720p actual:', actual, '| processing:', proc, '| start:', report);
    if (!/1280×720 \(720p\)/.test(actual)) fail('720p camera not reported as 720p');
    if (/1080p/.test(actual)) fail('720p camera must not be reported as 1080p');
    if (!/^1280×720 gray/.test(proc)) fail('720p frame must be processed at 1280x720 (no upscaling)');
    if (!(await r.page.getByTestId('res-warning').count())) fail('missing below-1080p warning');
    await r.browser.close();
    return { browser: null };
  })());

  // ---------- 2. 1080p checkerboard calibration ----------
  const cam = { width: 1920, height: 1080, fx: 1500, fy: 1495, cx: 965.2, cy: 534.7, dist: [0.06, -0.12, 0.0008, -0.0005, 0] };
  const f1080 = join(outDir, 'cam-1080p-checkerboard.y4m');
  if (!existsSync(f1080) || process.env.REGEN) {
    // standardViews are designed for f≈1000 at 1280 px; scale distances so the board fills a similar fraction.
    const views = standardViews().map((v) => ({ r: v.r, t: v.t.map((x) => x * 1.0) }));
    const t0 = Date.now();
    const frames = views.map((v) => renderPlane(cam, rodriguesS(v.r), v.t, pattern, 2, 2, 7));
    log(`rendered ${frames.length} 1080p views in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    y4m(f1080, 1920, 1080, frames, 3, 1);
  }
  const r = await launch(f1080);
  browser = r.browser;
  const page = r.page;
  const actual = await page.getByTestId('cam-actual').innerText();
  const proc = await page.getByTestId('proc-res').innerText();
  log('1080p actual:', actual, '| processing:', proc);
  if (!/1920×1080 \(1080p\)/.test(actual)) fail('1080p camera not reported as 1080p');
  if (!/^1920×1080 gray/.test(proc)) fail('1080p frame must be processed at 1920x1080');
  if (await page.getByTestId('res-warning').count()) fail('unexpected below-1080p warning');

  await page.getByTestId('cb-toggle').click();
  let accepted = 0;
  const t1 = Date.now();
  const seen = new Set();
  while (accepted < 12 && Date.now() - t1 < 120000) {
    const live = await page.getByTestId('cb-live').innerText();
    if (/Board found/.test(live)) {
      await page.getByTestId('cb-capture').click();
      const msg = await page.getByTestId('cb-messages').innerText();
      if (/accepted/.test(msg)) {
        accepted++;
        log(`view ${accepted}: ${live.replace('Board found: ', '')}`);
      } else seen.add(msg.split('\n')[0]);
    }
    await page.waitForTimeout(500);
  }
  log('rejections seen:', [...seen].slice(0, 4).join(' | '));
  if (accepted < 10) fail(`only ${accepted} views accepted`);
  const adaptive = await page.getByTestId('adaptive').innerText();
  if (!/resolution locked/.test(adaptive)) fail('processing resolution not locked during calibration');
  if (!(await page.getByTestId('camera-select').count()) === false) log('camera selector present');

  await page.getByTestId('cb-calibrate').click();
  await page.getByTestId('cb-result').waitFor({ timeout: 90000 });
  const res = await page.getByTestId('cb-result').innerText();
  log('result:', res.split('\n').slice(0, 9).join(' | '));
  await page.getByTestId('cb-save').click();
  await page.getByTestId('pose-badge').filter({ hasText: 'CHECKERBOARD-CALIBRATED' }).waitFor({ timeout: 10000 });
  await page.screenshot({ path: join(outDir, 'calibration.png'), fullPage: true });

  const cal = await page.evaluate(
    () =>
      new Promise((res, rej) => {
        const q = indexedDB.open('homescore');
        q.onerror = () => rej(q.error);
        q.onsuccess = () => {
          const d = q.result;
          const g = d.transaction('cameraCalibrations').objectStore('cameraCalibrations').getAll();
          g.onsuccess = () => res({ version: d.version, cals: g.result });
        };
      }),
  );
  const c = cal.cals.find((x) => x.source === 'checkerboard');
  if (!c) fail('checkerboard calibration not stored');
  const rel = (a, b) => Math.abs(a - b) / b;
  log(`stored (DB v${cal.version}): fx ${c.fx.toFixed(2)} fy ${c.fy.toFixed(2)} cx ${c.cx.toFixed(2)} cy ${c.cy.toFixed(2)} dist ${c.distortion.map((v) => v.toFixed(4)).join(' ')} rms ${c.rmsPx.toFixed(3)} views ${c.views.length} proc ${c.processingWidth}x${c.processingHeight} capture ${c.camera.trackWidth}x${c.camera.trackHeight}`);
  log(`truth:            fx ${cam.fx} fy ${cam.fy} cx ${cam.cx} cy ${cam.cy} dist ${cam.dist.join(' ')}`);
  if (rel(c.fx, cam.fx) > 0.01 || rel(c.fy, cam.fy) > 0.01) fail('focal length not within 1 %');
  if (Math.abs(c.cx - cam.cx) > 4 || Math.abs(c.cy - cam.cy) > 4) fail('principal point not within 4 px');
  if (Math.abs(c.distortion[0] - cam.dist[0]) > 0.03) fail('k1 not within 0.03');
  if (c.processingWidth !== 1920 || c.processingHeight !== 1080) fail('calibration processing resolution should be 1920x1080');
  const ext = r.errors.filter((e) => e.startsWith('EXTERNAL'));
  if (ext.length) fail(ext.join('\n'));
  if (r.errors.length) log('page errors:', r.errors);
  log('PASS');
} finally {
  await browser?.close();
  server.kill();
}
