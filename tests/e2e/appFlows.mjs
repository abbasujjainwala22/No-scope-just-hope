// Shared helpers that drive the main HomeScore UI (homescore-ui design) in Playwright.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function startPreview(root, port) {
  const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'pipe' });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('preview server did not start')), 20000);
    server.stdout.on('data', (d) => String(d).includes(String(port)) && (clearTimeout(t), res()));
    server.on('exit', (c) => rej(new Error(`preview exited ${c}`)));
  });
  return server;
}

/** Fake camera clip: a clearly different pattern every second (stands in for panning across walls). */
export function writeVariedY4m(path, seconds = 12) {
  const W = 640, H = 480, FPS = 10;
  const parts = [Buffer.from(`YUV4MPEG2 W${W} H${H} F${FPS}:1 Ip A1:1 C420jpeg\n`)];
  for (let s = 0; s < seconds; s++) {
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
  writeFileSync(path, Buffer.concat(parts));
}

export function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => {
    const u = new URL(r.url());
    // blob:/data: URLs are local object URLs, not network traffic.
    if (u.protocol !== 'blob:' && u.protocol !== 'data:' && u.hostname !== 'localhost') errors.push(`EXTERNAL REQUEST: ${r.url()}`);
  });
  return errors;
}

export async function createHome(page, base, name) {
  await page.goto(`${base}#/new`);
  await page.getByPlaceholder('e.g. Maple Street').fill(name);
  await page.getByRole('button', { name: 'Create home' }).click();
  await page.waitForURL(/#\/home\/[^/]+\/rooms/);
  return page.url().match(/#\/home\/([^/?]+)/)[1];
}

export async function selectFloor(page, floorName) {
  await page.getByRole('button', { name: floorName, exact: true }).first().click();
}

/**
 * Add a room on the current floor and run the capture flow:
 * record (optional, tapping checkpoints at given ms), keep, measure, finish.
 */
export async function addAndCaptureRoom(page, homeId, { label, name, record = 0, taps = [], dims = null }) {
  const floor = new URL(page.url().replace('#/', '')).searchParams.get('floor');
  await page.goto(page.url().split('#')[0] + `#/home/${homeId}/rooms/new${floor ? `?floor=${floor}` : ''}`);
  await page.getByRole('button', { name: label, exact: true }).click();
  const nameBox = page.locator('form#add-room input');
  await nameBox.fill(name);
  await page.getByRole('button', { name: 'Add and scan now' }).click();
  await page.getByRole('button', { name: 'Open camera' }).click();
  if (record) {
    await page.getByRole('button', { name: 'Start recording' }).waitFor();
    await page.waitForFunction(() => !document.querySelector('[aria-label="Start recording"]')?.hasAttribute('disabled'), null, { timeout: 15000 });
    await page.getByRole('button', { name: 'Start recording' }).click();
    const t0 = Date.now();
    for (const [cp, at] of taps) {
      await page.waitForTimeout(Math.max(0, at - (Date.now() - t0)));
      await page.getByRole('button', { name: cp, exact: true }).click();
    }
    await page.waitForTimeout(Math.max(0, record - (Date.now() - t0)));
    await page.getByRole('button', { name: 'Stop recording' }).click();
    await page.getByRole('button', { name: 'Keep and continue' }).click();
  } else {
    await page.getByRole('button', { name: 'Skip' }).click();
  }
  await page.getByTestId('dim-confirm').waitFor();
  if (dims) {
    await page.getByTestId('dim-length').fill(String(dims.l));
    await page.getByTestId('dim-width').fill(String(dims.w));
    await page.getByTestId('dim-height').fill(String(dims.h));
    if (dims.doors !== undefined) await page.getByTestId('dim-doors').fill(String(dims.doors));
    if (dims.windows !== undefined) await page.getByTestId('dim-windows').fill(String(dims.windows));
    await page.getByTestId('dim-confirm').click();
  } else {
    await page.getByRole('button', { name: 'Measure later' }).click();
  }
  await page.getByRole('button', { name: /^Finish/ }).click();
  await page.getByRole('link', { name: 'Back to rooms' }).click();
  await page.waitForURL(/#\/home\/[^/]+\/rooms/);
  return page.evaluate((n) => {
    const homes = JSON.parse(localStorage.getItem('homescore:homes:v1') ?? '[]');
    for (const h of homes) for (const r of h.rooms) if (r.name === n) return r.id;
    return null;
  }, name);
}

export async function readHomes(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('homescore:homes:v1') ?? '[]'));
}
