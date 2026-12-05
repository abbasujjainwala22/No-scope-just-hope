// End-to-end check against the production build in real Chrome:
//  1. still-image detection of the upstream reference sheet (contains one tag36h11)
//  2. live camera detection, using Chrome's fake camera fed with a Y4M
//     video rendered from the same reference sheet
//  3. IndexedDB persistence of the session + detection events
// Usage: npm run build && npm run e2e
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const fixture = join(root, 'tests/fixtures/apriltags_test.png');
const outDir = join(root, 'tests/e2e/out');
mkdirSync(outDir, { recursive: true });
const PORT = 4179;
const URL_ = `http://localhost:${PORT}/`;
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const log = (...a) => console.log('[e2e]', ...a);
const fail = (m) => {
  throw new Error(m);
};

const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: root,
  stdio: 'pipe',
});
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('preview server did not start')), 20000);
  server.stdout.on('data', (d) => {
    if (String(d).includes(String(PORT))) {
      clearTimeout(t);
      res();
    }
  });
  server.on('exit', (c) => rej(new Error(`preview exited ${c}`)));
});

let browser;
try {
  // --- Build a Y4M fake-camera clip from the fixture (rendered in the browser) ---
  browser = await chromium.launch({ executablePath: chromePath, headless: true });
  let page = await browser.newPage();
  await page.goto(URL_);
  await page.getByTestId('tab-scanner').click();
  const png = readFileSync(fixture).toString('base64');
  const W = 1280;
  const H = 720;
  const yuvB64 = await page.evaluate(
    async ({ png, W, H }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, W, H);
      const s = Math.min(W / img.width, H / img.height) * 0.95;
      ctx.drawImage(img, (W - img.width * s) / 2, (H - img.height * s) / 2, img.width * s, img.height * s);
      const d = ctx.getImageData(0, 0, W, H).data;
      const out = new Uint8Array(W * H * 1.5);
      for (let i = 0; i < W * H; i++) out[i] = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]);
      out.fill(128, W * H); // neutral chroma (image is black/white)
      let bin = '';
      for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode(...out.subarray(i, i + 0x8000));
      return btoa(bin);
    },
    { png, W, H },
  );
  await browser.close();
  const frame = Buffer.from(yuvB64, 'base64');
  const header = Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`);
  const frames = [];
  for (let i = 0; i < 10; i++) frames.push(Buffer.from('FRAME\n'), frame);
  const y4m = join(outDir, 'fake-camera.y4m');
  writeFileSync(y4m, Buffer.concat([header, ...frames]));
  log('wrote', y4m);

  // --- Launch with fake camera ---
  browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`],
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await context.grantPermissions(['camera']);
  page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  await page.goto(URL_);
  await page.getByTestId('tab-scanner').click();
  await page.getByTestId('detector-state').filter({ hasText: 'ready' }).waitFor({ timeout: 20000 });
  log('detector ready (WASM loaded in worker)');

  // 1. Still image
  await page.getByTestId('file').setInputFiles(fixture);
  await page.getByTestId('still-count').filter({ hasNotText: /^0$/ }).waitFor({ timeout: 15000 });
  const stillIds = await page.locator('[data-testid="tag"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-tag-id')));
  log('still-image tag36h11 IDs:', stillIds);
  if (stillIds.length !== 1) fail(`expected exactly 1 tag36h11 in the reference sheet, got ${stillIds.length}`);

  // 2. Live camera
  await page.getByRole('button', { name: 'Start Scan' }).click();
  await page.getByTestId('phase').filter({ hasText: 'Scanning' }).waitFor({ timeout: 15000 });
  await page.getByTestId('tag-count').filter({ hasNotText: /^0$/ }).waitFor({ timeout: 15000 });
  const liveTag = await page.locator('section.card').first().locator('[data-testid="tag"]').first().innerText();
  log('live camera detection:\n' + liveTag);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(outDir, 'scanning.png'), fullPage: true });
  const diag = await page.getByTestId('diagnostics').innerText();
  await page.getByRole('button', { name: 'Stop Scan' }).click();
  await page.getByTestId('phase').filter({ hasText: 'Ready' }).waitFor({ timeout: 10000 });
  const tracksLive = await page.evaluate(() => {
    const v = document.querySelector('video');
    return v.srcObject ? v.srcObject.getTracks().filter((t) => t.readyState === 'live').length : 0;
  });
  if (tracksLive !== 0) fail('camera tracks still live after Stop');
  log('diagnostics:\n' + diag);

  // 3. IndexedDB contents
  const db = await page.evaluate(
    () =>
      new Promise((res, rej) => {
        const r = indexedDB.open('homescore');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const d = r.result;
          const tx = d.transaction(['sessions', 'detectionEvents', 'motionSamples']);
          const out = {};
          let n = 0;
          for (const s of ['sessions', 'detectionEvents', 'motionSamples']) {
            const q = tx.objectStore(s).getAll();
            q.onsuccess = () => {
              out[s] = q.result;
              if (++n === 3) res(out);
            };
          }
        };
      }),
  );
  const sessions = db.sessions;
  const events = db.detectionEvents;
  log(`IndexedDB: ${sessions.length} sessions, ${events.length} detection events, ${db.motionSamples.length} motion samples`);
  log('sources:', [...new Set(events.map((e) => e.source))]);
  log('sample stored detection:', JSON.stringify(events.at(-1).detections[0]));
  if (!events.some((e) => e.source === 'camera')) fail('no camera detection events stored');
  if (!events.some((e) => e.source === 'still-image')) fail('no still-image detection events stored');
  if (!sessions.some((s) => s.status === 'completed' && s.endedAt)) fail('no completed session stored');
  const liveIds = new Set(events.filter((e) => e.source === 'camera').flatMap((e) => e.detections.map((d) => d.id)));
  if (![...liveIds].every((id) => stillIds.includes(String(id)))) fail(`live IDs ${[...liveIds]} differ from still IDs ${stillIds}`);
  if (consoleErrors.length) log('console errors:', consoleErrors);
  log('PASS');
} finally {
  await browser?.close();
  server.kill();
}
