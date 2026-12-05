// Acceptance: recorded video → frames → wall assignment (corners, OpenCV
// rectification, door marked on the frame) → the same saved wall model in the
// 2D plan (evidence markers + sheet), the 3D view and the first-person tour
// (wall selection + playback from the frame's timestamp), surviving a reload.
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { addAndCaptureRoom, createHome, readHomes, selectFloor, startPreview, watchErrors, writeVariedY4m } from './appFlows.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = join(root, 'tests/e2e/out');
mkdirSync(outDir, { recursive: true });
const PORT = 4185;
const BASE = `http://localhost:${PORT}/`;
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const log = (...a) => console.log('[video-e2e]', ...a);
const fail = (m) => {
  throw new Error(m);
};
const step = (n, m) => log(`step ${n}: ${m}`);
const y4m = join(outDir, 'video-camera.y4m');
writeVariedY4m(y4m, 12);
const server = await startPreview(root, PORT);
const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const idb = (page, store) =>
  page.evaluate(
    (s) =>
      new Promise((res, rej) => {
        const q = indexedDB.open('homescore');
        q.onerror = () => rej(q.error);
        q.onsuccess = () => {
          const g = q.result.transaction(s).objectStore(s).getAll();
          g.onsuccess = () => {
            res(g.result.map(({ blob, ...m }) => ({ ...m, blobType: blob?.type ?? null, blobSize: blob?.size ?? 0 })));
            q.result.close();
          };
        };
      }),
    store,
  );

/** Drag a corner handle to a normalised point of the frame. */
async function dragCorner(page, i, nx, ny) {
  await page.getByTestId('we-quad').scrollIntoViewIfNeeded();
  const q = await page.getByTestId('we-quad').boundingBox();
  const c = await page.getByTestId(`we-corner-${i}`).boundingBox();
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
  await page.mouse.down();
  await page.mouse.move(q.x + q.width * nx, q.y + q.height * ny, { steps: 5 });
  await page.mouse.up();
}

try {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2 });
  await ctx.grantPermissions(['camera']);
  const page = await ctx.newPage();
  const errors = watchErrors(page);

  step(1, 'create home');
  const homeId = await createHome(page, BASE, 'Video House');
  let homes = await readHomes(page);
  const floors0 = homes[0].floors.length;

  step(2, 'add a floor');
  await page.getByRole('button', { name: 'Floor', exact: true }).click();
  await page.waitForTimeout(300);
  homes = await readHomes(page);
  if (homes[0].floors.length !== floors0 + 1) fail('floor was not added');
  await selectFloor(page, 'Ground floor');

  step('3-6', 'living room with confirmed dimensions; record a walkthrough (tapping Wall 1, Wall 2) and save it');
  const livingId = await addAndCaptureRoom(page, homeId, { label: 'Living room', name: 'Living Room', record: 8000, taps: [['Wall 1', 2000], ['Wall 2', 5000]], dims: { l: 5.2, w: 4.1, h: 2.7 } });
  homes = await readHomes(page);
  const living = homes[0].rooms.find((r) => r.id === livingId);
  if (!living.dimensions || living.dimensions.length !== 5.2) fail('dimensions not confirmed');
  const cap = living.capture;
  log('capture:', JSON.stringify({ recordingId: cap.recordingId, sessionId: cap.sessionId, hasVideo: cap.hasVideo, checkpoints: cap.checkpoints }));
  if (!cap.recordingId || !cap.sessionId || !cap.hasVideo) fail('recording/session IDs missing on the capture');
  let recs = await idb(page, 'recordings');
  const rec = recs.find((r) => r.id === cap.recordingId);
  log('recording record:', JSON.stringify(rec && { homeId: rec.homeId === homeId, floorId: rec.floorId === living.floorId, roomId: rec.roomId === livingId, sessionId: rec.sessionId === cap.sessionId, type: rec.blobType, kb: Math.round(rec.blobSize / 1024), checkpointTimes: rec.checkpointTimes }));
  if (!rec || rec.homeId !== homeId || rec.floorId !== living.floorId || rec.roomId !== livingId || rec.sessionId !== cap.sessionId || !rec.blobSize) fail('recording is not linked to home/floor/room/session');

  step(7, 'extract frames');
  await page.goto(`${BASE}#/home/${homeId}/room/${livingId}/photos`);
  await page.getByTestId('fs-extract').click();
  await page.getByTestId('fs-msg').filter({ hasText: 'Extracted' }).waitFor({ timeout: 60000 }).catch(async () => fail('extraction failed: ' + (await page.locator('main').innerText()).slice(0, 300)));
  const nFrames = await page.getByTestId('fs-frame').count();
  log('extraction:', await page.getByTestId('fs-msg').innerText(), '| thumbnails', nFrames);
  let frames = await idb(page, 'frames');
  const times = frames.map((f) => f.timeSec).sort((a, b) => a - b);
  log('frame times (s):', times.map((t) => t.toFixed(1)).join(', '));
  if (frames.length < 2 || !frames.every((f) => f.recordingId === cap.recordingId && f.roomId === livingId && f.homeId === homeId)) fail('frames not linked to the recording');

  step(8, 'assign a real frame to the front wall');
  const w1 = page.locator('[data-surface="wall-1"]');
  if (await w1.getByTestId('fs-suggest').count()) await w1.getByTestId('fs-suggest').click();
  else {
    await w1.getByTestId('fs-pick').click();
    await w1.getByTestId('fs-pick-frame').first().click();
  }
  await page.waitForTimeout(300);
  homes = await readHomes(page);
  const f1 = homes[0].rooms.find((r) => r.id === livingId).surfaces['wall-1'].frameId;
  log('front wall frame at', frames.find((f) => f.id === f1)?.timeSec.toFixed(1), 's');

  step('9-10', 'mark the four wall corners and preview the rectified wall');
  await w1.getByTestId('fs-corners').click();
  await page.getByTestId('we-quad').waitFor();
  await dragCorner(page, 0, 0.06, 0.92);
  await dragCorner(page, 1, 0.95, 0.84);
  await dragCorner(page, 2, 0.9, 0.12);
  await dragCorner(page, 3, 0.1, 0.05);
  await page.getByTestId('we-preview').click();
  await page.getByTestId('we-rectified').waitFor({ timeout: 30000 }).catch(async () => fail('no rectified preview: ' + ((await page.getByTestId('we-msg').count()) ? await page.getByTestId('we-msg').innerText() : '')));
  const rimg = await page.getByTestId('we-rectified').evaluate((el) => ({ w: el.naturalWidth, h: el.naturalHeight }));
  log('rectified preview:', JSON.stringify(rimg), 'aspect', (rimg.w / rimg.h).toFixed(3), 'expected', (5.2 / 2.7).toFixed(3));
  if (Math.abs(rimg.w / rimg.h - 5.2 / 2.7) > 0.02) fail('rectified image aspect does not match the wall');
  // Mark a door on the frame.
  await page.getByRole('button', { name: 'Door', exact: true }).click();
  await page.getByTestId('we-quad').scrollIntoViewIfNeeded();
  const qb = await page.getByTestId('we-quad').boundingBox();
  await page.mouse.move(qb.x + qb.width * 0.3, qb.y + qb.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(qb.x + qb.width * 0.45, qb.y + qb.height * 0.86, { steps: 5 });
  await page.mouse.up();
  await page.getByTestId('we-opening').waitFor();
  const draft = { offset: await page.getByTestId('we-op-offsetMm').inputValue(), width: await page.getByTestId('we-op-widthMm').inputValue(), height: await page.getByTestId('we-op-heightMm').inputValue() };
  log('door drafted from the frame (mm):', JSON.stringify(draft));
  await page.getByTestId('we-op-add').click();
  await page.getByTestId('we-msg').filter({ hasText: 'Door added' }).waitFor();
  await page.screenshot({ path: join(outDir, 'video-wall-editor.png'), fullPage: true });
  await page.getByTestId('we-save').click();
  await page.waitForURL(/\/photos/);

  step(11, 'add a second wall (from the 2D plan evidence marker)');
  await page.goto(`${BASE}#/home/${homeId}/plan`);
  const marker2 = page.locator('[data-testid="wall-evidence"][data-room="Living Room"][data-wall="2"]');
  log('right wall status before:', await marker2.getAttribute('data-status'));
  await marker2.click();
  await page.getByTestId('wall-evidence-sheet').waitFor();
  await page.getByTestId('evidence-edit').click();
  await page.getByTestId('we-frames').waitFor();
  await page.getByTestId('we-frame').last().click();
  await page.getByTestId('we-quad').waitFor();
  await dragCorner(page, 0, 0.1, 0.9);
  await dragCorner(page, 3, 0.12, 0.08);
  await page.getByTestId('we-extent-u1').fill('60'); // only 60 % of the wall is visible
  await page.getByTestId('we-save').click();
  await page.waitForURL(/\/photos/);
  homes = await readHomes(page);
  const surf = homes[0].rooms.find((r) => r.id === livingId).surfaces;
  log('wall surfaces:', JSON.stringify(Object.fromEntries(Object.entries(surf).map(([k, v]) => [k, { rectified: !!v.rectifiedId, corners: v.corners?.length ?? 0, extent: v.extent, mode: v.mode }]))));
  if (!surf['wall-1']?.rectifiedId || !surf['wall-2']?.rectifiedId) fail('both walls should have rectified images');
  if (surf['wall-2'].extent.u1 !== 0.6) fail('partial extent not saved');

  step(12, '2D plan shows wall-by-wall status, evidence preview and video playback');
  await page.goto(`${BASE}#/home/${homeId}/plan`);
  const ev = await page.locator('[data-testid="wall-evidence"][data-room="Living Room"]').evaluateAll((els) => els.map((e) => `${e.dataset.wall}:${e.dataset.status}`));
  log('2D wall evidence:', ev.join(' '));
  if (ev.filter((x) => x.endsWith(':photo')).length !== 2 || !ev.includes('1:photo') || !ev.includes('2:photo')) fail('2D plan should show photos on walls 1 and 2');
  await page.screenshot({ path: join(outDir, 'video-plan-2d.png'), fullPage: true });
  await page.locator('[data-testid="wall-evidence"][data-room="Living Room"][data-wall="1"]').click();
  await page.getByTestId('evidence-frame').waitFor();
  await page.getByTestId('evidence-rectified').waitFor();
  const opText = await page.getByTestId('wall-evidence-sheet').innerText();
  if (!/Door[\s\S]*Marked on the frame at/.test(opText)) fail('door annotation not linked to its source frame');
  await page.getByTestId('evidence-play').click();
  await page.waitForFunction(() => (document.querySelector('[data-testid="evidence-video"]')?.readyState ?? 0) >= 2, null, { timeout: 15000 });
  const t1 = frames.find((f) => f.id === f1).timeSec;
  const pv = await page.getByTestId('evidence-video').evaluate((el) => ({ t: el.currentTime, src: el.src.slice(0, 5), rec: el.dataset.recording }));
  log('2D evidence playback:', JSON.stringify(pv), 'frame time', t1.toFixed(2));
  if (pv.src !== 'blob:' || pv.rec !== cap.recordingId || pv.t < t1 - 0.6) fail('evidence playback did not start at the frame time');
  await page.screenshot({ path: join(outDir, 'video-evidence.png'), fullPage: true });
  await page.keyboard.press('Escape');
  await page.reload();

  step(13, '3D view shows the photos on the correct walls');
  await page.getByTestId('mode-3d').click();
  const fv = page.getByTestId('floorview3d');
  await fv.locator('canvas').waitFor({ timeout: 15000 });
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="floorview3d"]')?.dataset.photos ?? 0) >= 2, null, { timeout: 15000 }).catch(() => {});
  const d3 = { photos: await fv.getAttribute('data-photos'), walls: await fv.getAttribute('data-walls') };
  log('3D:', JSON.stringify(d3));
  if (Number(d3.photos) < 2) fail('3D view should show 2 wall photos');
  await page.waitForTimeout(500);
  await fv.screenshot({ path: join(outDir, 'video-3d.png') });

  step('14-15', 'tour: photos on walls; select the front wall and play its recording');
  await page.goto(`${BASE}#/home/${homeId}/tour?room=${livingId}`);
  const canvas = page.getByTestId('tour-canvas');
  await canvas.locator('canvas').waitFor({ timeout: 15000 });
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="tour-canvas"]')?.dataset.wallPhotos ?? 0) >= 2, null, { timeout: 15000 }).catch(() => {});
  const tw = await canvas.getAttribute('data-wall-photos');
  log('tour wall photos:', tw);
  if (Number(tw) < 2) fail('tour should show 2 wall photos');
  await page.screenshot({ path: join(outDir, 'video-tour.png'), fullPage: true });
  const wallBtns = await page.getByTestId('tour-wall').evaluateAll((els) => els.map((e) => `${e.dataset.wall}:${e.dataset.hasPhoto}`));
  log('tour wall buttons:', wallBtns.join(' '));
  await page.locator('[data-testid="tour-wall"][data-wall="1"]').click();
  await page.getByTestId('wall-evidence-sheet').waitFor();
  await page.getByTestId('evidence-play').click();
  await page.waitForFunction(() => (document.querySelector('[data-testid="evidence-video"]')?.readyState ?? 0) >= 2, null, { timeout: 15000 });
  const tv = await page.getByTestId('evidence-video').evaluate((el) => ({ t: el.currentTime, w: el.videoWidth, rec: el.dataset.recording }));
  log('tour wall playback:', JSON.stringify(tv));
  if (tv.rec !== cap.recordingId || !tv.w || tv.t < t1 - 0.6) fail('tour wall playback failed');
  await page.screenshot({ path: join(outDir, 'video-tour-evidence.png'), fullPage: true });

  step('16-18', 'refresh: recordings, frames, assignments and annotations intact');
  await page.reload();
  await canvas.locator('canvas').waitFor({ timeout: 15000 });
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="tour-canvas"]')?.dataset.wallPhotos ?? 0) >= 2, null, { timeout: 15000 }).catch(() => {});
  if (Number(await canvas.getAttribute('data-wall-photos')) < 2) fail('tour wall photos lost after reload');
  await page.getByTestId('tour-exit-plan').click();
  await page.waitForURL(/\/plan/);
  await page.locator('[data-testid="wall-evidence"]').first().waitFor({ timeout: 10000 }).catch(() => {});
  const ev2 = await page.locator('[data-testid="wall-evidence"][data-room="Living Room"][data-status="photo"]').count();
  if (ev2 !== 2) fail('2D evidence lost after reload');
  homes = await readHomes(page);
  const lr = homes[0].rooms.find((r) => r.id === livingId);
  recs = await idb(page, 'recordings');
  frames = await idb(page, 'frames');
  const rect = frames.filter((f) => f.kind === 'rectified');
  const door = (lr.doorways ?? []).find((d) => d.source);
  log('after reload:', JSON.stringify({ recordings: recs.length, frames: frames.length, rectified: rect.map((f) => ({ src: !!frames.find((x) => x.id === f.sourceFrameId), w: f.width, h: f.height })), door: door && { wall: door.wall, widthMm: door.widthMm, fromFrame: door.source.frameId === surf['wall-1'].frameId, t: door.source.timeSec } }));
  if (rect.length !== 2 || !rect.every((f) => frames.some((x) => x.id === f.sourceFrameId) && f.recordingId === cap.recordingId)) fail('rectified frames not persisted/linked');
  if (!door || door.wall !== 1 || door.source.recordingId !== cap.recordingId) fail('door annotation not persisted with its source frame');
  if (lr.surfaces['wall-1'].rectifiedId !== surf['wall-1'].rectifiedId) fail('assignment changed after reload');

  const ext = errors.filter((e) => e.startsWith('EXTERNAL'));
  if (ext.length) fail(ext.join('\n'));
  if (errors.length) log('page errors:', errors);
  log('PASS');
} finally {
  await browser.close();
  server.kill();
}
