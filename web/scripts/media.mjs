// Records the README animations: node scripts/media.mjs [baseUrl] [name ...]
// Needs Chrome and ffmpeg. Each frame is one step of a scene, so a slow
// machine gives the same animation as a fast one.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const base = process.argv[2] ?? 'http://localhost:5199/';
const only = process.argv.slice(3);
const chrome = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const out = resolve(import.meta.dirname, '../../docs/media');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const FULL = { width: 1280, height: 720, scale: 0.8 };
/** The device and the plot alone, from the embed without its header. */
const PAIR = { width: 1080, height: 577, scale: 0.8, top: 57 };

const button = (page, selector, label) =>
  page.evaluate((s, l) => [...document.querySelectorAll(s)].find((e) => e.textContent.trim().startsWith(l)).click(), selector, label);
const slide = (page, id, value, commit) =>
  page.$eval(`#${id}`, (el, v, c) => {
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    if (c) el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value, commit);
const solved = (page) => page.waitForFunction(() => document.querySelector('.status')?.dataset.state === 'done', { timeout: 60000 });
/** The page itself takes the energy keys, so nothing needs the focus ring. */
const key = async (page, name, times = 1) => {
  for (let i = 0; i < times; i++) await page.keyboard.press(name);
};
/** Turns a wire by dragging from an empty corner of the stage. */
async function turner(page) {
  const [x, y] = await page.$eval('.viewport', (e) => { const r = e.getBoundingClientRect(); return [r.x + 24, r.bottom - 60]; });
  await page.mouse.move(x, y);
  await page.mouse.down();
  return (dx, dy = 0) => page.mouse.move(x + dx, y + dy);
}
/** Moves the pointer over the device until the readout names the atom. */
async function find(page, atom) {
  const box = await page.$eval('.viewport', (e) => e.getBoundingClientRect().toJSON());
  for (let y = box.top + 70; y < box.bottom - 40; y += 10) {
    for (let x = box.left + 20; x < box.right - 20; x += 10) {
      await page.mouse.move(x, y);
      const at = await page.evaluate(() => document.querySelector('.readout dd')?.textContent);
      if (Number(at) === atom) return [x, y];
    }
  }
  throw new Error(`atom ${atom} is not on screen`);
}

const SCENES = {
  majorana: {
    ...FULL, fps: 12, url: '?data=majorana&e=-0.6',
    async run(page, frame) {
      await frame(5);
      for (let i = 0; i < 60; i++) {
        await key(page, 'ArrowUp');
        await frame(i === 29 ? 12 : 1);
      }
      await frame(5);
    },
  },
  wire3d: {
    ...PAIR, scale: 0.72, fps: 10, url: '?embed=1&d=wire&width=6&height=6&length=24&gate=1.2&disorder=0&e=-5.4',
    async run(page, frame) {
      const turn = await turner(page);
      for (let i = 0; i < 100; i++) {
        await turn(48 * Math.sin((2 * Math.PI * i) / 100), 20 * Math.sin((2 * Math.PI * i) / 100));
        if (i % 2 && i < 90) await key(page, 'ArrowUp');
        await frame();
      }
      await page.mouse.up();
    },
  },
  channels: {
    ...PAIR, scale: 0.72, fps: 10, url: '?embed=1&d=wire&width=6&height=6&length=20&gate=0&disorder=0&v=channel&e=-2.22',
    async run(page, frame) {
      const turn = await turner(page);
      for (let i = 0; i < 96; i++) {
        if (i && i % 24 === 0) await button(page, '.channel-pick [role=radio]', String(i / 24 + 1));
        await turn(62 * Math.sin((Math.PI * i) / 96));
        await frame();
      }
      await page.mouse.up();
    },
  },
  hall: {
    ...PAIR, fps: 12, url: '?embed=1&d=zigzag&width=30&length=40&field=1000&v=current&e=0.15',
    async run(page, frame) {
      const [x, y] = await page.$eval('.viewport', (e) => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height * 0.3]; });
      await page.mouse.move(x, y);
      for (let i = 0; i < 6; i++) await page.mouse.wheel({ deltaY: -100 });
      await page.mouse.move(2, 2);
      await wait(400);
      await frame(5);
      for (let i = 0; i < 44; i++) {
        await key(page, 'ArrowUp');
        await wait(120);
        await frame(2);
      }
      await frame(8);
    },
  },
  current: {
    ...FULL, fps: 12, url: '?d=armchair&width=9&length=12&gate=0&cut=38&v=current&e=0.45',
    async run(page, frame) {
      await frame(5);
      for (let i = 0; i < 36; i++) {
        await key(page, 'ArrowUp');
        await wait(60);
        await frame(2);
      }
      await frame(8);
    },
  },
  cut: {
    ...FULL, fps: 12, url: '?d=zigzag&width=6&length=12&e=0.05',
    async run(page, frame) {
      await frame(8);
      const spots = [await find(page, 66), await find(page, 71)];
      await page.mouse.move(2, 2);
      await button(page, '.controls .btn', 'Remove atoms');
      await wait(300);
      await frame(10);
      for (const [x, y] of spots) {
        await page.mouse.move(x, y);
        await wait(250);
        await frame(10);
        await page.mouse.click(x, y);
        for (let i = 0; i < 8; i++) await frame();
        await solved(page);
        await page.mouse.move(2, 2);
        await wait(300);
        await frame(18);
      }
    },
  },
  pins: {
    ...FULL, fps: 12, url: '?d=armchair&width=20&length=30&gate=0&e=0.6',
    async run(page, frame) {
      const drag = async (id, to, step) => {
        for (let v = step; v <= to + 1e-9; v += step) {
          await slide(page, id, v.toFixed(2), false);
          await wait(100);
          await frame(2);
        }
        await slide(page, id, to, true);
        await wait(150);
        await solved(page);
        await wait(300);
        await frame(8);
      };
      const pin = async () => {
        await button(page, '.plot-tools .btn', 'Pin curve');
        await wait(200);
        await frame(6);
      };
      await button(page, '[role=tab]', 'Fields');
      await wait(300);
      await frame(8);
      await pin();
      await drag('gate', 0.45, 0.05);
      await pin();
      await button(page, '[role=tab]', 'Disorder');
      await wait(300);
      await frame(5);
      await drag('disorder', 0.85, 0.05);
      await pin();
      await frame(10);
    },
  },
};

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: ['--no-sandbox', '--enable-gpu'],
});
try {
  for (const [name, scene] of Object.entries(SCENES)) {
    if (only.length && !only.includes(name)) continue;
    const { width, height, scale, top = 0 } = scene;
    const dir = mkdtempSync(join(tmpdir(), 'ldos-media-'));
    const page = await browser.newPage();
    await page.setViewport({ width, height, deviceScaleFactor: scale });
    await page.evaluateOnNewDocument(() => localStorage.setItem('ldos-scope-welcomed', '1'));
    await page.goto(new URL(scene.url, base).href, { waitUntil: 'load' });
    await solved(page);
    await wait(2500); // three.js arrives after the plots
    let n = 0;
    await scene.run(page, async (times = 1) => {
      await wait(40);
      const shot = await page.screenshot({ captureBeyondViewport: false, clip: { x: 0, y: top, width, height: height - top } });
      for (let i = 0; i < times; i++) writeFileSync(join(dir, `${String(n++).padStart(4, '0')}.png`), shot);
    });
    await page.close();
    const made = spawnSync('ffmpeg', [
      '-v', 'error', '-y', '-framerate', String(scene.fps), '-i', join(dir, '%04d.png'),
      '-vf', 'split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', join(out, `${name}.gif`),
    ], { encoding: 'utf8' });
    if (made.status !== 0) throw new Error(made.stderr || String(made.error));
    rmSync(dir, { recursive: true });
    console.log(`${name}: ${n} frames`);
  }
} finally {
  await browser.close();
}
