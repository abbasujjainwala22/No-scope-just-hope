// Acceptance (main HomeScore UI): two-floor home, rooms with walkthroughs and
// user-confirmed sizes, measurement validation, separate to-scale floor plans
// with unmeasured rooms flagged, room-size rules in the report, persistence.
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { addAndCaptureRoom, createHome, readHomes, selectFloor, startPreview, watchErrors, writeVariedY4m } from './appFlows.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = join(root, 'tests/e2e/out');
mkdirSync(outDir, { recursive: true });
const PORT = 4183;
const BASE = `http://localhost:${PORT}/`;
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const log = (...a) => console.log('[plan-e2e]', ...a);
const fail = (m) => {
  throw new Error(m);
};
const y4m = join(outDir, 'plan-camera.y4m');
writeVariedY4m(y4m, 6);
const server = await startPreview(root, PORT);
const browser = await chromium.launch({ executablePath: chromePath, headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`] });
try {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2 });
  await ctx.grantPermissions(['camera']);
  const page = await ctx.newPage();
  const errors = watchErrors(page);
  const homeId = await createHome(page, BASE, 'Plan House');
  log('home created', homeId);

  // Measurement validation blocks bad values.
  await page.goto(`${BASE}#/home/${homeId}/rooms/new`);
  await page.getByRole('button', { name: 'Add and scan now' }).click();
  await page.goto(page.url().replace('step=tips', 'step=measure'));
  await page.getByTestId('dim-length').fill('-2');
  await page.getByTestId('dim-confirm').click();
  const errs = await page.getByTestId('dim-errors').innerText();
  log('validation:', errs.replace(/\n/g, ' | '));
  if (!/positive/.test(errs) || !/required/.test(errs)) fail('expected validation errors');
  const homesV = await readHomes(page);
  if (homesV[0].rooms[0].dimensions) fail('invalid dimensions must not be saved');
  // Remove that room via the sheet.
  await page.goto(`${BASE}#/home/${homeId}/rooms`);
  await page.getByRole('button', { name: /^Bedroom/ }).first().click();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Delete room' }).click();

  await addAndCaptureRoom(page, homeId, { label: 'Living room', name: 'Living', record: 3000, taps: [['Wall 1', 800]], dims: { l: 5.2, w: 4.1, h: 2.7, windows: 2 } });
  await addAndCaptureRoom(page, homeId, { label: 'Kitchen', name: 'Kitchen', dims: { l: 3.6, w: 3.0, h: 2.7 } });
  await addAndCaptureRoom(page, homeId, { label: 'Hallway', name: 'Hall' }); // not measured
  await selectFloor(page, 'First floor');
  await addAndCaptureRoom(page, homeId, { label: 'Bedroom', name: 'Bedroom 1', record: 2000, dims: { l: 2.4, w: 2.2, h: 2.05, windows: 0 } });

  // Plan tab: separate floors, unmeasured room flagged.
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await selectFloor(page, 'Ground floor');
  const plan = async () => ({
    rooms: await page.getByTestId('plan-room').count(),
    unverified: await page.locator('[data-testid="plan-room"][data-verified="false"]').count(),
    text: (await page.getByTestId('floorplan').textContent()).replace(/\s+/g, ' '),
  });
  const g = await plan();
  log('ground plan:', g.rooms, 'rooms,', g.unverified, 'unmeasured ·', g.text.slice(0, 120));
  if (g.rooms !== 3 || g.unverified !== 1) fail('ground floor should show 3 rooms, 1 unmeasured');
  if (!/5\.20 × 4\.10 m/.test(g.text)) fail('plan should label the user-confirmed size');
  await page.screenshot({ path: join(outDir, 'app-plan.png'), fullPage: true });
  await selectFloor(page, 'First floor');
  const f = await plan();
  if (f.rooms !== 1) fail('first floor should show only its own room');

  // Report: size-based rules + missing size.
  await page.getByRole('link', { name: 'Report', exact: true }).click();
  const report = await page.locator('main').innerText();
  const findings = ['Ceiling lower than the usual minimum', 'Bedroom smaller than the usual minimum', 'Bedroom has no window', 'Room size not measured'].filter((t) => report.includes(t));
  log('report shows:', findings.join(' | '));
  if (findings.length !== 4) fail('report should include size-based findings and the missing size');

  // Reload: persists.
  await page.reload();
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await selectFloor(page, 'Ground floor');
  const after = await plan();
  if (after.rooms !== 3 || after.unverified !== 1) fail('plan changed after reload');
  const homes = await readHomes(page);
  const h = homes.find((x) => x.id === homeId);
  const living = h.rooms.find((r) => r.name === 'Living');
  log('stored:', h.floors.length, 'floors,', h.rooms.length, 'rooms · Living', JSON.stringify(living.dimensions), living.dimensionsSource, '· video', living.capture.hasVideo, '· taps', JSON.stringify(living.capture.checkpointTimes));
  if (living.dimensionsSource !== 'user-confirmed' || !living.capture.hasVideo || !(living.capture.checkpointTimes['Wall 1'] > 0)) fail('room data not stored as expected');
  const ext = errors.filter((e) => e.startsWith('EXTERNAL'));
  if (ext.length) fail(ext.join('\n'));
  if (errors.length) log('page errors:', errors);
  log('PASS');
} finally {
  await browser.close();
  server.kill();
}
