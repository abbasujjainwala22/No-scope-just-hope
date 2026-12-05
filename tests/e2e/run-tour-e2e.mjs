// Acceptance for 2D plan + restored 3D Floor View + video-derived virtual tour.
// Real Chrome, fake camera, production build. Videos are recorded by the app
// itself (MediaRecorder) and frames are extracted from those recordings.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = join(root, 'tests/e2e/out');
mkdirSync(outDir, { recursive: true });
const PORT = 4184;
const URL_ = `http://localhost:${PORT}/`;
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const log = (...a) => console.log('[tour-e2e]', ...a);
const fail = (m) => {
  throw new Error(m);
};
const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'pipe' });
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('preview server did not start')), 20000);
  server.stdout.on('data', (d) => String(d).includes(String(PORT)) && (clearTimeout(t), res()));
});
// Fake camera clip: a different, clearly distinguishable pattern every second
// (stands in for panning across different walls). 640x480 @ 10 fps, 10 s loop.
const y4m = join(outDir, 'tour-camera.y4m');
{
  const W = 640, H = 480, FPS = 10;
  const parts = [Buffer.from(`YUV4MPEG2 W${W} H${H} F${FPS}:1 Ip A1:1 C420jpeg\n`)];
  for (let s = 0; s < 10; s++) {
    const Y = Buffer.alloc(W * H);
    const ang = (s * 37 * Math.PI) / 180, per = 18 + s * 7, base = 40 + ((s * 53) % 160);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const v = Math.sin(((x * Math.cos(ang) + y * Math.sin(ang)) / per) * Math.PI * 2);
        Y[y * W + x] = Math.max(0, Math.min(255, base + v * 70 + (((x >> 6) + (y >> 6) + s) % 3) * 20));
      }
    const U = Buffer.alloc((W * H) / 4, 128 + ((s * 29) % 60) - 30), V = Buffer.alloc((W * H) / 4, 128 - ((s * 41) % 60) + 30);
    for (let f = 0; f < FPS; f++) parts.push(Buffer.from('FRAME\n'), Y, U, V);
  }
  (await import('node:fs')).writeFileSync(y4m, Buffer.concat(parts));
}
const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2 });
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
  await page.getByTestId('home-name').fill('Tour House');
  await page.getByTestId('create-home').click();
  await page.getByTestId('home-view').waitFor();

  async function addRoom(name, type, l, w, h, { record = 0, wallTaps = [] } = {}) {
    await page.getByTestId('room-name').fill(name);
    await page.getByTestId('room-type').selectOption(type);
    await page.getByTestId('add-room').click();
    await page.getByTestId('room-view').waitFor();
    if (record) {
      await page.getByTestId('cap-camera').click();
      await page.getByTestId('cap-record').click();
      const t0 = Date.now();
      for (const [idx, at] of wallTaps) {
        await page.waitForTimeout(Math.max(0, at - (Date.now() - t0)));
        await page.getByTestId('checkpoint').nth(idx).getByTestId('cp-captured').click();
      }
      await page.waitForTimeout(Math.max(0, record - (Date.now() - t0)));
      await page.getByTestId('cap-stop').click();
      await page.getByTestId('cap-recordings').waitFor({ timeout: 15000 });
    }
    await page.getByTestId('dim-lengthMm').fill(String(l));
    await page.getByTestId('dim-widthMm').fill(String(w));
    await page.getByTestId('dim-heightMm').fill(String(h));
    await page.getByTestId('dim-confirm').click();
    await page.getByTestId('dim-status').filter({ hasText: 'USER-CONFIRMED' }).waitFor();
  }
  const back = async () => {
    await page.getByTestId('room-done').click();
    await page.getByTestId('home-view').waitFor();
  };

  await addRoom('Living Room', 'living', 5200, 4100, 2700, { record: 7000, wallTaps: [[0, 2000], [1, 4500]] });
  await back();
  await addRoom('Kitchen', 'kitchen', 3600, 3000, 2700, { record: 4000 });
  await back();
  // Living Room: doorway on wall 2 at 2050 mm → Kitchen (reciprocal door auto-added in Kitchen).
  await page.getByTestId('room-item').filter({ hasText: 'Living Room' }).click();
  await page.getByTestId('add-doorway').click();
  const row = page.getByTestId('door-row').first();
  await row.locator('select').first().selectOption('2');
  await row.locator('input').first().fill('2050');
  await row.getByTestId('door-link').selectOption({ label: '→ Kitchen' });
  await page.waitForTimeout(300);

  // Extract frames from the Living Room's actual recording.
  await page.getByTestId('fs-extract').click();
  await page.getByTestId('fs-msg').filter({ hasText: 'Extracted' }).waitFor({ timeout: 60000 }).catch(async () => fail('extraction did not finish: ' + (await page.getByTestId('frame-studio').innerText()).replace(/\n/g, ' | ').slice(0, 600)));
  const fsMsg = await page.getByTestId('fs-msg').innerText();
  const nFrames = await page.getByTestId('fs-frame').count();
  log('extraction:', fsMsg, `| thumbnails: ${nFrames}`);
  if (nFrames < 2) fail('expected at least 2 extracted frames');
  // Wall 1: accept the checkpoint-time suggestion. Wall 2: pick manually and use as flat texture. Floor: manual.
  const w1 = page.locator('[data-surface="wall-1"]');
  if (!(await w1.getByTestId('fs-suggest').count())) fail('expected a checkpoint-based suggestion for wall 1');
  log('wall-1 suggestion:', await w1.getByTestId('fs-suggest').innerText());
  await w1.getByTestId('fs-suggest').click();
  const w2 = page.locator('[data-surface="wall-2"]');
  await w2.getByTestId('fs-pick').click();
  await w2.getByTestId('fs-pick-frame').last().click();
  await w2.getByTestId('fs-mode').selectOption('texture');
  const fl = page.locator('[data-surface="floor"]');
  await fl.getByTestId('fs-pick').click();
  await fl.getByTestId('fs-pick-frame').first().click();
  await page.waitForTimeout(300);
  log('surfaces:', (await page.getByTestId('fs-surfaces').innerText()).replace(/\n/g, ' | ').slice(0, 300));
  await back();

  // Second floor with a bedroom.
  await page.getByTestId('add-floor').click();
  await page.getByTestId('floor-tabs').getByText('First floor').waitFor();
  await addRoom('Bedroom', 'bedroom', 3400, 3100, 2500, { record: 3000 });
  await back();
  await page.getByTestId('floor-tabs').getByText('Ground floor').click();

  // 2D plan
  await page.getByTestId('mode-2d').click();
  const plan = { rooms: await page.getByTestId('plan-room').count(), doors: await page.getByTestId('plan-door').count() };
  log('2D plan:', JSON.stringify(plan));
  if (plan.rooms !== 2 || plan.doors !== 2) fail('2D plan should show 2 rooms and 2 doorways on the ground floor');

  // Restored 3D Floor View
  await page.getByTestId('mode-3d').click();
  await page.getByTestId('floorview3d').locator('canvas').waitFor({ timeout: 15000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(outDir, 'floorview3d-floor.png'), fullPage: false });
  await page.getByTestId('fv-house').click();
  await page.waitForTimeout(800);
  await page.getByTestId('floorview3d').screenshot({ path: join(outDir, 'floorview3d-house.png') });
  log('3D Floor View rendered (floor + entire house)');

  // Virtual tour: enter Living Room
  await page.getByTestId('mode-2d').click();
  await page.locator('[data-testid="plan-room"]').first().click();
  await page.getByTestId('enter-room-tour').click();
  await page.getByTestId('tour-canvas').locator('canvas').waitFor({ timeout: 15000 });
  await page.waitForTimeout(1500);
  const canvas = page.getByTestId('tour-canvas');
  const ds = async () => ({ photos: await canvas.getAttribute('data-photos'), doors: await canvas.getAttribute('data-doors'), pos: await canvas.getAttribute('data-pos'), room: await page.getByTestId('tour-current').innerText() });
  let s = await ds();
  log('tour start:', JSON.stringify(s), '| HUD:', (await page.getByTestId('tour-hud').innerText()).replace(/\n/g, ' · '));
  if (s.room !== 'Living Room') fail('tour should start in Living Room');
  if (Number(s.photos) < 3) fail('expected ≥3 video-frame photo planes on the ground floor');
  await page.getByTestId('tour').screenshot({ path: join(outDir, 'tour-living.png') });

  // Look around (drag) changes yaw.
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const yawAfterDrag = Number((await ds()).pos.split(',')[2]);
  log('yaw before/after drag:', s.pos.split(',')[2], yawAfterDrag.toFixed(3));
  if (Math.abs(yawAfterDrag - Number(s.pos.split(',')[2])) < 0.3) fail('drag did not rotate the view');
  // Face back to +z (yaw π) so 'a' strafes towards +x (east wall with the doorway).
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  // Hold the on-screen forward button (real pointer press): position must change.
  const fb = await page.getByTestId('mv-fwd').boundingBox();
  const before = (await ds()).pos.split(',').map(Number);
  await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await page.waitForTimeout(200);
  const moved = (await ds()).pos.split(',').map(Number);
  log('position before/after holding forward:', before.slice(0, 2), moved.slice(0, 2));
  if (Math.hypot(moved[0] - before[0], moved[1] - before[1]) < 0.3) fail('forward button did not move the viewer');
  // Hold forward for ~5 m into the wall: must be blocked (Living Room is 5.2 × 4.1 m).
  await page.mouse.down();
  await page.waitForTimeout(4000);
  await page.mouse.up();
  const [bx, bz] = (await ds()).pos.split(',').map(Number);
  log('after walking 5 m into a wall:', bx, bz);
  if (!(bz < 4.1 - 0.2 && bz > 0.2 && bx > 0.2 && bx < 5.2 - 0.2)) fail('walker escaped through a wall');
  // Back to the middle (z = 2.05, the doorway centre line): walk backwards.
  await page.getByTestId('tour-room').filter({ hasText: 'Living Room' }).click();
  await page.waitForTimeout(300);
  // Strafe towards +x (east wall with the doorway) whatever the current heading is.
  const yaw = Number((await ds()).pos.split(',')[2]);
  const key = Math.cos(yaw) > 0.5 ? 'd' : Math.cos(yaw) < -0.5 ? 'a' : Math.sin(yaw) < 0 ? 'w' : 's';
  await page.keyboard.down(key);
  await page.waitForTimeout(3500);
  await page.keyboard.up(key);
  await page.waitForTimeout(500);
  s = await ds();
  log('after walking east through the doorway:', JSON.stringify(s));
  if (s.room !== 'Kitchen') fail('walking through the linked doorway should enter the Kitchen');

  // Switch floor → Bedroom
  await page.getByTestId('tour-floor').filter({ hasText: 'First floor' }).click();
  await page.waitForTimeout(1200);
  s = await ds();
  if (s.room !== 'Bedroom') fail('floor switch should enter the Bedroom');
  log('floor switch:', JSON.stringify(s));

  // Replay the original recording
  await page.getByTestId('tour-video').click();
  const vid = page.getByTestId('tour-video-el');
  await vid.waitFor();
  await page.waitForFunction(() => {
    const v = document.querySelector('[data-testid="tour-video-el"]');
    return v && v.readyState >= 2;
  }, null, { timeout: 15000 });
  const vinfo = await vid.evaluate((v) => ({ w: v.videoWidth, h: v.videoHeight, src: v.src.slice(0, 5), paused: v.paused }));
  log('original recording replay:', JSON.stringify(vinfo));
  if (vinfo.src !== 'blob:' || !vinfo.w) fail('recording did not load from local blob');

  // Return to the 3D Floor View
  await page.getByTestId('tour-exit-3d').click();
  await page.getByTestId('floorview3d').locator('canvas').waitFor();

  // Reload: everything must persist, tour rebuilds with the same photos.
  await page.reload();
  await page.getByTestId('home-view').waitFor({ timeout: 15000 });
  await page.getByTestId('floor-tabs').getByText('Ground floor').click();
  await page.getByTestId('mode-tour').click();
  await page.getByTestId('tour-canvas').locator('canvas').waitFor({ timeout: 15000 });
  await page.getByTestId('tour-room').filter({ hasText: 'Living Room' }).click();
  await page.waitForTimeout(1500);
  s = await ds();
  log('after reload:', JSON.stringify(s));
  if (Number(s.photos) < 3) fail('photo assignments did not survive reload');
  const db = await page.evaluate(
    () =>
      new Promise((res) => {
        const q = indexedDB.open('homescore');
        q.onsuccess = () => {
          const d = q.result;
          const t = d.transaction(['homes', 'rooms', 'frames', 'recordings']);
          const out = { version: d.version };
          let n = 0;
          for (const st of ['homes', 'rooms', 'frames', 'recordings'])
            t.objectStore(st).getAll().onsuccess = (e) => {
              out[st] = e.target.result;
              if (++n === 4) {
                out.homes = out.homes.map((h) => h.tour);
                out.rooms = out.rooms.map((r) => ({ n: r.name, surfaces: Object.keys(r.surfaces ?? {}), doors: (r.doorways ?? []).length }));
                out.frames = out.frames.map((f) => ({ t: +f.timeSec.toFixed(2), kb: Math.round(f.sizeBytes / 1024), w: f.width, h: f.height, type: f.blob.type }));
                out.recordings = out.recordings.length;
                res(out);
              }
            };
        };
      }),
  );
  log(`IndexedDB v${db.version}: tour config ${JSON.stringify(db.homes)}; rooms ${JSON.stringify(db.rooms)}; recordings ${db.recordings}`);
  log(`frames (${db.frames.length}):`, JSON.stringify(db.frames.slice(0, 6)));
  if (!db.homes[0]?.startRoomId) fail('tour configuration not stored');
  const ext = errors.filter((e) => e.startsWith('EXTERNAL'));
  if (ext.length) fail(ext.join('\n'));
  if (errors.length) log('page errors:', errors);
  log('PASS');
} finally {
  await browser.close();
  server.kill();
}
