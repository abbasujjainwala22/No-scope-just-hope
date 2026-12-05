// Sprint 2 end-to-end: quick calibration -> OpenCV solvePnP pose -> IndexedDB,
// in real Chrome against the production build.
//
// The fake camera plays a synthetic clip rendered from a known virtual
// camera: fx = fy = 1000 px at 1280x720, principal point at the centre, a
// 100 mm tag36h11 (cropped from the upstream reference sheet) centred and
// fronto-parallel at 400, 600 and 900 mm (one frame each, 3 s per frame).
// The test plays the user: when a distance is on screen it types that
// "tape-measured" distance and captures a sample.
// Usage: npm run build && npm run e2e:pose
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const fixture = join(root, 'tests/fixtures/apriltags_test.png');
const outDir = join(root, 'tests/e2e/out');
mkdirSync(outDir, { recursive: true });
const PORT = 4180;
const URL_ = `http://localhost:${PORT}/`;
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const W = 1280, H = 720, F = 1000, TAG_MM = 100;
const DISTANCES = [400, 600, 900];
const SECONDS_PER_FRAME = 3;

const log = (...a) => console.log('[pose-e2e]', ...a);
const fail = (m) => {
  throw new Error(m);
};

const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'pipe' });
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('preview server did not start')), 20000);
  server.stdout.on('data', (d) => String(d).includes(String(PORT)) && (clearTimeout(t), res()));
  server.on('exit', (c) => rej(new Error(`preview exited ${c}`)));
});

let browser;
try {
  // Render frames: tag36h11 black square is (95,76)-(345,326) in the fixture (250 px), from the Sprint 1 still detection.
  browser = await chromium.launch({ executablePath: chromePath, headless: true });
  let page = await browser.newPage();
  await page.goto(URL_);
  await page.getByTestId('tab-scanner').click();
  const png = readFileSync(fixture).toString('base64');
  const frames = [];
  for (const z of DISTANCES) {
    const edgePx = (F * TAG_MM) / z;
    const b64 = await page.evaluate(
      async ({ png, W, H, edgePx }) => {
        const img = new Image();
        img.src = `data:image/png;base64,${png}`;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        const ctx = c.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, W, H);
        const src = { x: 95, y: 76, e: 250 };
        const pad = 30; // white quiet zone from the sheet
        const s = edgePx / src.e;
        const dx = W / 2 - edgePx / 2, dy = H / 2 - edgePx / 2;
        ctx.drawImage(img, src.x - pad, src.y - pad, src.e + 2 * pad, src.e + 2 * pad, dx - pad * s, dy - pad * s, (src.e + 2 * pad) * s, (src.e + 2 * pad) * s);
        const d = ctx.getImageData(0, 0, W, H).data;
        const out = new Uint8Array(W * H * 1.5);
        for (let i = 0; i < W * H; i++) out[i] = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]);
        out.fill(128, W * H);
        let bin = '';
        for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode(...out.subarray(i, i + 0x8000));
        return btoa(bin);
      },
      { png, W, H, edgePx },
    );
    frames.push(Buffer.from(b64, 'base64'));
  }
  await browser.close();
  // Repeat each frame so it shows for SECONDS_PER_FRAME at 2 fps.
  const parts = [Buffer.from(`YUV4MPEG2 W${W} H${H} F2:1 Ip A1:1 C420jpeg\n`)];
  for (const f of frames) for (let i = 0; i < SECONDS_PER_FRAME * 2; i++) parts.push(Buffer.from('FRAME\n'), f);
  const y4m = join(outDir, 'pose-camera.y4m');
  writeFileSync(y4m, Buffer.concat(parts));
  log('wrote', y4m, 'edges px:', DISTANCES.map((z) => ((F * TAG_MM) / z).toFixed(1)).join(', '));

  browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`],
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await context.grantPermissions(['camera']);
  page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.hostname !== 'localhost') errors.push(`EXTERNAL REQUEST: ${r.url()}`);
  });
  await page.goto(URL_);
  await page.getByTestId('tab-scanner').click();
  await page.getByTestId('detector-state').filter({ hasText: 'ready' }).waitFor({ timeout: 20000 });
  const uncal = await page.getByTestId('calibration-status').innerText();
  if (!/UNCALIBRATED/.test(uncal)) fail('expected UNCALIBRATED status on a fresh profile');

  await page.getByRole('button', { name: 'Start Scan' }).click();
  await page.getByTestId('phase').filter({ hasText: 'Scanning' }).waitFor({ timeout: 15000 });
  await page.getByTestId('tag-size').fill(String(TAG_MM));
  await page.getByTestId('cal-toggle').click();

  const currentEdge = async () => {
    const txt = await page.locator('[data-testid="tags"] [data-testid="tag"]').first().innerText({ timeout: 2000 }).catch(() => '');
    const pts = [...txt.matchAll(/p\d \((-?[\d.]+), (-?[\d.]+)\)/g)].map((m) => ({ x: +m[1], y: +m[2] }));
    if (pts.length !== 4) return null;
    return (Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) + Math.hypot(pts[3].x - pts[2].x, pts[3].y - pts[2].y)) / 2;
  };

  for (const z of DISTANCES) {
    const want = (F * TAG_MM) / z;
    const t0 = Date.now();
    let edge = null;
    while (Date.now() - t0 < 15000) {
      edge = await currentEdge();
      if (edge && Math.abs(edge - want) < 2) break;
      await page.waitForTimeout(150);
    }
    if (!edge || Math.abs(edge - want) >= 2) fail(`never saw the ${z} mm frame (last edge ${edge})`);
    await page.getByTestId('cal-distance').fill(String(z));
    await page.waitForTimeout(450); // let the live check re-evaluate on a fresh frame
    if ((await currentEdge()) && Math.abs((await currentEdge()) - want) >= 2) {
      log('frame changed before capture, retrying', z);
      continue;
    }
    await page.getByTestId('cal-capture').click();
    const msg = await page.getByTestId('cal-messages').innerText();
    log(`capture @${z} mm (edge ${edge.toFixed(1)} px):`, msg.replace(/\n/g, ' | '));
    if (!/accepted/.test(msg)) fail(`sample at ${z} mm rejected: ${msg}`);
  }
  const summary = await page.getByTestId('cal-summary').innerText();
  log('wizard summary:', summary);
  await page.getByTestId('cal-save').click();
  await page.getByTestId('calibration-status').filter({ hasText: 'QUICK APPROXIMATE CALIBRATION' }).waitFor({ timeout: 5000 });
  log('status:', (await page.getByTestId('calibration-status').innerText()).split('\n').slice(0, 6).join(' | '));

  await page.getByTestId('opencv-state').filter({ hasText: /ready|error/ }).waitFor({ timeout: 60000 }).catch(() => undefined);
  if (!/ready/.test(await page.getByTestId('opencv-state').innerText())) fail('OpenCV not ready: ' + (await page.getByTestId('opencv-state').innerText()) + ' | pose panel: ' + (await page.getByTestId('pose').innerText()) + ' | errors: ' + errors.join(' || '));
  log('opencv:', await page.getByTestId('opencv-state').innerText());

  // Collect a few poses and compare against the frame's true distance.
  const results = [];
  const t1 = Date.now();
  while ((results.length < 8 || new Set(results.map((r) => r.trueZ)).size < 2) && Date.now() - t1 < 30000) {
    const item = page.locator('[data-testid="pose-item"]').first();
    if (await item.count()) {
      const xyz = (await item.getByTestId('pose-xyz').innerText()).split(',').map(Number);
      const reproj = await item.getByTestId('pose-reproj').innerText();
      // The pose panel and the tag list are separate renders, so pair each pose with the
      // nearest rendered distance (400/600/900 mm are >30 % apart; the tolerance is 3 %).
      const trueZ = DISTANCES.reduce((a, b) => (Math.abs(b - xyz[2]) < Math.abs(a - xyz[2]) ? b : a));
      results.push({ xyz, reproj, trueZ });
    }
    await page.waitForTimeout(700);
  }
  if (!results.length) fail('no pose items rendered');
  if (new Set(results.map((r) => r.trueZ)).size < 2) fail('expected poses at two or more rendered distances');
  for (const r of results) {
    const relErr = Math.abs(r.xyz[2] - r.trueZ) / r.trueZ;
    log(`pose Z ${r.xyz[2]} mm vs rendered ${r.trueZ} mm (${(relErr * 100).toFixed(2)}%), XY ${r.xyz[0]}, ${r.xyz[1]} · ${r.reproj}`);
    if (relErr > 0.03) fail('pose Z deviates > 3% from the synthetic ground truth');
    if (Math.abs(r.xyz[0]) > 0.03 * r.trueZ || Math.abs(r.xyz[1]) > 0.03 * r.trueZ) fail('centred tag should have X,Y near 0');
    const rms = +/RMS ([\d.]+)/.exec(r.reproj)[1];
    if (!(rms < 1.5)) fail(`reprojection RMS ${rms} px too high`);
  }
  await page.screenshot({ path: join(outDir, 'pose.png'), fullPage: true });
  await page.getByRole('button', { name: 'Stop Scan' }).click();
  await page.getByTestId('phase').filter({ hasText: 'Ready' }).waitFor({ timeout: 10000 });

  const db = await page.evaluate(
    () =>
      new Promise((res, rej) => {
        const r = indexedDB.open('homescore');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const d = r.result;
          const names = ['sessions', 'cameraCalibrations', 'poseEstimates', 'settings'];
          const tx = d.transaction(names);
          const out = { version: d.version };
          let n = 0;
          for (const s of names) {
            const q = tx.objectStore(s).getAll();
            q.onsuccess = () => {
              out[s] = q.result;
              if (++n === names.length) res(out);
            };
          }
        };
      }),
  );
  const cal = db.cameraCalibrations[0];
  log(`IndexedDB v${db.version}: ${db.cameraCalibrations.length} calibration(s), ${db.poseEstimates.length} poses, settings ${JSON.stringify(db.settings.map((s) => [s.key, s.value]))}`);
  log('calibration K:', JSON.stringify(cal.cameraMatrix.map((v) => +v.toFixed(2))), 'dist', JSON.stringify(cal.distortion), 'proc', cal.processingWidth, cal.processingHeight, 'samples', cal.samples.map((s) => s.distanceMm));
  const p = db.poseEstimates.at(-1);
  log('stored pose:', JSON.stringify({ tagId: p.tagId, t: p.translationMm.map((v) => +v.toFixed(1)), d: +p.distanceMm.toFixed(1), rms: +p.reprojection.rmsPx.toFixed(3), method: p.method, cal: p.calibrationSource, intr: p.intrinsicsStatus, sizeMm: p.tagSizeMm, frame: [p.frameWidth, p.frameHeight] }));
  if (db.version < 2) fail('expected DB version >= 2 (poses store)');
  if (Math.abs(cal.fx - F) / F > 0.02 || Math.abs(cal.fy - F) / F > 0.02) fail(`calibrated f (${cal.fx}, ${cal.fy}) not within 2% of synthetic ${F}`);
  if (cal.samples.length !== 3) fail('expected 3 calibration samples stored');
  if (!db.poseEstimates.length) fail('no poses stored');
  const sess = db.sessions.find((s) => s.calibrationId === null || s.calibrationId === cal.id);
  if (!sess || !sess.processing) fail('session missing processing resolution');
  const external = errors.filter((e) => e.startsWith('EXTERNAL'));
  if (external.length) fail(external.join('\n'));
  if (errors.length) log('console errors:', errors);
  log('PASS');
} finally {
  await browser?.close();
  server.kill();
}
