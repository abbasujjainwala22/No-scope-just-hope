// Acceptance (main HomeScore UI): 2D plan, 3D view, video frame extraction and
// surface assignment, first-person tour (look, walk, wall collision, doorway,
// floor switch, original video), return to plan/3D, persistence after reload.
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { addAndCaptureRoom, createHome, readHomes, selectFloor, startPreview, watchErrors, writeVariedY4m } from './appFlows.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = join(root, 'tests/e2e/out');
mkdirSync(outDir, { recursive: true });
const PORT = 4184;
const BASE = `http://localhost:${PORT}/`;
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const log = (...a) => console.log('[tour-e2e]', ...a);
const fail = (m) => {
  throw new Error(m);
};
const y4m = join(outDir, 'tour-camera.y4m');
writeVariedY4m(y4m, 10);
const server = await startPreview(root, PORT);
const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2 });
  await ctx.grantPermissions(['camera']);
  const page = await ctx.newPage();
  const errors = watchErrors(page);
  const homeId = await createHome(page, BASE, 'Tour House');
  const livingId = await addAndCaptureRoom(page, homeId, { label: 'Living room', name: 'Living Room', record: 7000, taps: [['Wall 1', 2000], ['Wall 2', 4500]], dims: { l: 5.2, w: 4.1, h: 2.7 } });
  await addAndCaptureRoom(page, homeId, { label: 'Kitchen', name: 'Kitchen', record: 3000, dims: { l: 3.6, w: 3.0, h: 2.7 } });
  await selectFloor(page, 'First floor');
  await addAndCaptureRoom(page, homeId, { label: 'Bedroom', name: 'Bedroom', record: 3000, dims: { l: 3.4, w: 3.1, h: 2.5 } });
  await selectFloor(page, 'Ground floor');

  // Living Room sheet → doors & windows: doorway on wall 2 at 2050 mm → Kitchen (reciprocal added).
  await page.getByRole('button', { name: /^Living Room/ }).click();
  await page.getByRole('link', { name: /Doors, windows/ }).click();
  await page.getByTestId('add-doorway').click();
  const row = page.getByTestId('door-row').first();
  await row.locator('select').selectOption('2');
  await page.getByTestId('door-offset').fill('2050');
  await page.getByTestId('door-link').selectOption({ label: '→ Kitchen' });
  await page.waitForTimeout(300);
  let homes = await readHomes(page);
  const kitchen = homes[0].rooms.find((r) => r.name === 'Kitchen');
  log('doorways: living', JSON.stringify(homes[0].rooms.find((r) => r.id === livingId).doorways.map((d) => [d.wall, d.offsetMm, d.toRoomId === kitchen.id])), '· kitchen back-link', kitchen.doorways?.length);
  if (!kitchen.doorways?.some((d) => d.toRoomId === livingId)) fail('reciprocal doorway missing');

  // Tour photos: extract from the Living Room's real recording, accept checkpoint suggestion, assign manually.
  await page.goto(`${BASE}#/home/${homeId}/room/${livingId}/photos`);
  await page.getByTestId('fs-extract').click();
  await page.getByTestId('fs-msg').filter({ hasText: 'Extracted' }).waitFor({ timeout: 60000 }).catch(async () => fail('extraction failed: ' + (await page.locator('main').innerText()).slice(0, 300)));
  log('extraction:', await page.getByTestId('fs-msg').innerText(), '| thumbnails', await page.getByTestId('fs-frame').count());
  const w1 = page.locator('[data-surface="wall-1"]');
  if (!(await w1.getByTestId('fs-suggest').count())) fail('expected a suggestion for Wall 1 from the checkpoint tap');
  log('wall-1 suggestion:', await w1.getByTestId('fs-suggest').innerText());
  await w1.getByTestId('fs-suggest').click();
  const w2 = page.locator('[data-surface="wall-2"]');
  if (await w2.getByTestId('fs-suggest').count()) await w2.getByTestId('fs-suggest').click();
  else {
    await w2.getByTestId('fs-pick').click();
    await w2.getByTestId('fs-pick-frame').last().click();
  }
  await w2.getByTestId('fs-mode-texture').click();
  const fl = page.locator('[data-surface="floor"]');
  await fl.getByTestId('fs-pick').click();
  await fl.getByTestId('fs-pick-frame').first().click();
  await page.waitForTimeout(300);
  homes = await readHomes(page);
  log('surfaces:', JSON.stringify(homes[0].rooms.find((r) => r.id === livingId).surfaces, (k, v) => (k === 'assignedAt' || k === 'frameId' ? undefined : v)));
  await page.screenshot({ path: join(outDir, 'app-photos.png'), fullPage: true });

  // 2D plan + 3D view
  await page.goto(`${BASE}#/home/${homeId}/plan`);
  const p2 = { rooms: await page.getByTestId('plan-room').count(), doors: await page.getByTestId('plan-door').count() };
  log('2D plan:', JSON.stringify(p2));
  if (p2.rooms !== 2 || p2.doors !== 2) fail('2D plan should show 2 rooms and 2 doorways');
  await page.getByTestId('mode-3d').click();
  await page.getByTestId('floorview3d').locator('canvas').waitFor({ timeout: 15000 });
  await page.getByTestId('fv-house').click();
  await page.waitForTimeout(800);
  await page.getByTestId('floorview3d').screenshot({ path: join(outDir, 'app-3d-house.png') });
  log('3D view rendered (floor + whole house)');

  // Tour from the room sheet in 2D.
  await page.getByTestId('mode-2d').click();
  await page.locator('[data-testid="plan-room"]').first().click();
  await page.getByTestId('sheet-tour').click();
  await page.getByTestId('tour-canvas').locator('canvas').waitFor({ timeout: 15000 });
  await page.waitForTimeout(1500);
  const canvas = page.getByTestId('tour-canvas');
  const ds = async () => ({ photos: await canvas.getAttribute('data-photos'), doors: await canvas.getAttribute('data-doors'), pos: await canvas.getAttribute('data-pos'), room: await page.getByTestId('tour-current').innerText() });
  let s = await ds();
  log('tour start:', JSON.stringify(s));
  if (s.room !== 'Living Room' || Number(s.photos) < 3) fail('tour should start in Living Room with 3 video photos');
  await page.screenshot({ path: join(outDir, 'app-tour.png'), fullPage: true });

  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300); // position is published every 8 frames
  const yaw1 = Number((await ds()).pos.split(',')[2]);
  if (Math.abs(yaw1 - Number(s.pos.split(',')[2])) < 0.3) fail('drag did not rotate the view');
  const fb = await page.getByTestId('mv-fwd').boundingBox();
  const before = (await ds()).pos.split(',').map(Number);
  await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await page.waitForTimeout(300);
  const moved = (await ds()).pos.split(',').map(Number);
  if (Math.hypot(moved[0] - before[0], moved[1] - before[1]) < 0.3) fail('forward did not move');
  await page.mouse.down();
  await page.waitForTimeout(4000);
  await page.mouse.up();
  const [bx, bz] = (await ds()).pos.split(',').map(Number);
  log('look/move ok; after walking 5 m into a wall:', bx, bz);
  if (!(bx > 0.2 && bx < 5.0 && bz > 0.2 && bz < 3.9)) fail('walked through a wall');

  await page.getByTestId('tour-room').filter({ hasText: 'Living Room' }).click();
  await page.waitForTimeout(300);
  const yaw = Number((await ds()).pos.split(',')[2]);
  const key = Math.cos(yaw) > 0.5 ? 'd' : Math.cos(yaw) < -0.5 ? 'a' : Math.sin(yaw) < 0 ? 'w' : 's';
  await page.keyboard.down(key);
  await page.waitForTimeout(3500);
  await page.keyboard.up(key);
  await page.waitForTimeout(400);
  s = await ds();
  log('walked through the doorway →', s.room);
  if (s.room !== 'Kitchen') fail('doorway did not lead to the Kitchen');

  await page.getByTestId('tour-floor').filter({ hasText: 'First floor' }).click();
  await page.waitForTimeout(1200);
  s = await ds();
  log('floor switch →', s.room);
  if (s.room !== 'Bedroom') fail('floor switch should enter the Bedroom');

  await page.getByTestId('tour-video').click();
  await page.waitForFunction(() => (document.querySelector('[data-testid="tour-video-el"]')?.readyState ?? 0) >= 2, null, { timeout: 15000 });
  const v = await page.getByTestId('tour-video-el').evaluate((el) => ({ w: el.videoWidth, h: el.videoHeight, src: el.src.slice(0, 5) }));
  log('original video replay:', JSON.stringify(v));
  if (v.src !== 'blob:' || !v.w) fail('original recording did not play from local storage');

  await page.getByTestId('tour-exit-3d').click();
  await page.getByTestId('floorview3d').locator('canvas').waitFor();
  log('returned to 3D view');

  // Reload and re-enter: photos and tour config persist.
  await page.reload();
  await page.goto(`${BASE}#/home/${homeId}/tour?room=${livingId}`);
  await page.getByTestId('tour-canvas').locator('canvas').waitFor({ timeout: 15000 });
  await page.waitForTimeout(1500);
  s = await ds();
  log('after reload:', JSON.stringify(s));
  if (Number(s.photos) < 3) fail('photo assignments lost after reload');
  homes = await readHomes(page);
  const frames = await page.evaluate(
    () =>
      new Promise((res) => {
        const q = indexedDB.open('homescore');
        q.onsuccess = () => {
          const g = q.result.transaction('frames').objectStore('frames').getAll();
          g.onsuccess = () => res(g.result.map((f) => ({ t: +f.timeSec.toFixed(2), kb: Math.round(f.sizeBytes / 1024), type: f.blob.type, rec: f.recordingId.split('@')[1] })));
        };
      }),
  );
  log(`frames stored: ${frames.length}`, JSON.stringify(frames.slice(0, 4)), '· tour config', JSON.stringify(homes[0].tour && { start: !!homes[0].tour.startRoomId, eye: homes[0].tour.eyeHeightMm }));
  if (!homes[0].tour?.startRoomId) fail('tour configuration not saved');
  const ext = errors.filter((e) => e.startsWith('EXTERNAL'));
  if (ext.length) fail(ext.join('\n'));
  if (errors.length) log('page errors:', errors);
  log('PASS');
} finally {
  await browser.close();
  server.kill();
}
