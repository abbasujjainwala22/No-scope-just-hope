// Acceptance: two-floor home, rooms with local walkthrough recordings,
// user-confirmed dimensions, separate floor plans, coverage, assessment,
// persistence after reload. Real Chrome + fake camera, production build.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = join(root, 'tests/e2e/out');
mkdirSync(outDir, { recursive: true });
const PORT = 4183;
const URL_ = `http://localhost:${PORT}/`;
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const log = (...a) => console.log('[plan-e2e]', ...a);
const fail = (m) => {
  throw new Error(m);
};
const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'pipe' });
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('preview server did not start')), 20000);
  server.stdout.on('data', (d) => String(d).includes(String(PORT)) && (clearTimeout(t), res()));
});
const browser = await chromium.launch({ executablePath: chromePath, headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await ctx.grantPermissions(['camera']);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => {
    const u = new URL(r.url());
    // blob:/data: URLs are local object URLs, not network traffic.
    if (u.protocol !== 'blob:' && u.protocol !== 'data:' && u.hostname !== 'localhost') errors.push(`EXTERNAL REQUEST: ${r.url()}`);
  });
  await page.goto(`${URL_}#/assisted`);
  await page.getByTestId('dashboard').waitFor();
  await page.getByTestId('home-name').fill('Demo House');
  await page.getByTestId('create-home').click();
  await page.getByTestId('home-view').waitFor();

  async function addRoom(name, type, dims, opts = {}) {
    await page.getByTestId('room-name').fill(name);
    await page.getByTestId('room-type').selectOption(type);
    await page.getByTestId('add-room').click();
    await page.getByTestId('room-view').waitFor();
    if (opts.record) {
      await page.getByTestId('cap-camera').click();
      await page.getByTestId('cap-record').click();
      await page.waitForTimeout(2200);
    }
    // Mark checkpoints: first `captured` as captured, then optionally one missing.
    const n = opts.captured ?? 8;
    for (let i = 0; i < n; i++) await page.getByTestId('checkpoint').nth(i).getByTestId('cp-captured').click();
    if (opts.missing) await page.getByTestId('checkpoint').nth(n).getByTestId('cp-missing').click();
    if (opts.record) {
      await page.getByTestId('cap-stop').click();
      await page.getByTestId('cap-recordings').waitFor({ timeout: 10000 }).catch(async () => fail('no recording saved: ' + (await page.locator('.capture').innerText())));
    }
    if (opts.window) {
      await page.getByTestId('add-window').click();
      await page.getByTestId('checkpoint').last().getByTestId('cp-captured').click();
    }
    if (opts.noDoors) await page.getByTestId('none-door').check();
    if (dims) {
      if (dims.shape) await page.getByTestId('dim-shape').selectOption(dims.shape);
      await page.getByTestId('dim-lengthMm').fill(String(dims.l));
      await page.getByTestId('dim-widthMm').fill(String(dims.w));
      await page.getByTestId('dim-heightMm').fill(String(dims.h));
      if (dims.shape === 'l-shape') {
        await page.getByTestId('dim-cutLengthMm').fill(String(dims.cl));
        await page.getByTestId('dim-cutWidthMm').fill(String(dims.cw));
      }
      await page.getByTestId('dim-confirm').click();
      await page.getByTestId('dim-status').filter({ hasText: 'USER-CONFIRMED' }).waitFor();
    }
    const cov = await page.getByTestId('room-coverage').locator('h2').innerText();
    log(`${name}: ${cov}`);
    await page.getByTestId('room-done').click();
    await page.getByTestId('home-view').waitFor();
  }

  // Validation: negative value blocks confirmation.
  await page.getByTestId('room-name').fill('Bad');
  await page.getByTestId('add-room').click();
  await page.getByTestId('dim-lengthMm').fill('-5');
  if (!(await page.getByTestId('dim-confirm').isDisabled())) fail('negative dimension should block confirm');
  log('validation:', (await page.getByTestId('dim-errors').innerText()).replace(/\n/g, ' | '));
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Delete room' }).click();
  await page.getByTestId('home-view').waitFor();

  // Ground floor
  await addRoom('Living', 'living', { l: 5200, w: 4100, h: 2700 }, { record: true, window: true, noDoors: true });
  await addRoom('Kitchen', 'kitchen', { l: 3600, w: 3000, h: 2700, shape: 'l-shape', cl: 1200, cw: 900 }, { captured: 6, missing: true });
  await addRoom('Hall', 'hallway', null, { captured: 2 });
  // First floor
  await page.getByTestId('add-floor').click();
  await page.getByTestId('floor-tabs').getByText('First floor').waitFor();
  await addRoom('Bedroom 1', 'bedroom', { l: 3400, w: 3100, h: 2350 }, { record: true });
  await addRoom('Bath', 'bathroom', { l: 2400, w: 1800, h: 2400 }, { captured: 4 });

  const planInfo = async () => ({
    rooms: await page.getByTestId('plan-room').count(),
    unverified: await page.locator('[data-testid="plan-room"][data-verified="false"]').count(),
    coverage: await page.getByTestId('floor-coverage').innerText(),
  });
  const first = await planInfo();
  await page.getByTestId('floor-tabs').getByText('Ground floor').click();
  const ground = await planInfo();
  log('ground plan:', JSON.stringify(ground), '| first plan:', JSON.stringify(first));
  if (ground.rooms !== 3 || first.rooms !== 2) fail('rooms not separated by floor');
  if (ground.unverified !== 1) fail('Hall without dimensions should be drawn unverified');
  await page.screenshot({ path: join(outDir, 'floorplan-ground.png'), fullPage: true });

  // Reload: everything must persist.
  await page.reload();
  await page.getByTestId('home-view').waitFor({ timeout: 10000 });
  const after = await planInfo();
  if (JSON.stringify(after) !== JSON.stringify(ground)) fail(`state changed after reload: ${JSON.stringify(after)}`);
  await page.getByTestId('floor-tabs').getByText('First floor').click();
  if ((await planInfo()).rooms !== 2) fail('first floor lost after reload');
  const living = await page.evaluate(
    () =>
      new Promise((res) => {
        const q = indexedDB.open('homescore');
        q.onsuccess = () => {
          const d = q.result;
          const t = d.transaction(['homes', 'floors', 'rooms', 'recordings']);
          const out = { version: d.version };
          let n = 0;
          for (const s of ['homes', 'floors', 'rooms', 'recordings'])
            t.objectStore(s).getAll().onsuccess = (e) => {
              out[s] = e.target.result.map((x) => ({ id: x.id, floorId: x.floorId, name: x.name, size: x.sizeBytes, mime: x.mimeType, dims: x.dims && [x.dims.lengthMm, x.dims.widthMm, x.dims.confirmed] }));
              if (++n === 4) res(out);
            };
        };
      }),
  );
  log(`IndexedDB v${living.version}: ${living.homes.length} home, ${living.floors.length} floors, ${living.rooms.length} rooms, ${living.recordings.length} recordings`, JSON.stringify(living.recordings.map((r) => [r.size, r.mime])));
  if (living.floors.length !== 2 || living.rooms.length !== 5) fail('wrong stored counts');
  if (living.recordings.length < 2 || living.recordings.some((r) => !(r.size > 0))) fail('recordings not stored locally');

  await page.getByTestId('open-assessment').click();
  await page.getByTestId('assessment').waitFor();
  const findings = await page.getByTestId('findings').innerText();
  log('findings:\n  ' + findings.split('\n').filter((l) => /Missing information|Example finding/.test(l)).join('\n  '));
  if (!/ceiling 2350 mm below demo threshold/.test(findings)) fail('expected demo ceiling finding for Bedroom 1');
  if (!/Hall: dimensions not confirmed/.test(findings)) fail('expected info gap for Hall');
  await page.screenshot({ path: join(outDir, 'assessment.png'), fullPage: true });
  const ext = errors.filter((e) => e.startsWith('EXTERNAL'));
  if (ext.length) fail(ext.join('\n'));
  if (errors.length) log('page errors:', errors);
  log('PASS');
} finally {
  await browser.close();
  server.kill();
}
