// Browser benchmark: node scripts/bench.mjs [baseUrl] [--only name,name] [--json out.json] [--slow] [--soft-gl]
//
// Runs the app the way a visitor does, on the real GPU, and measures what a
// visitor feels: how long a sweep takes, how smooth the view is while
// dragging it or a slider, how long the main thread blocks, and how long
// each export takes. Point it at a production build (`pnpm build` then
// `pnpm preview`); the dev server adds overhead no visitor sees.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const base = args.find((a) => a.startsWith('http')) ?? 'http://localhost:4173/';
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const chrome = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const DEVICES = {
  'zigzag default': '?d=zigzag',
  'armchair default': '?d=armchair',
  'wire default': '?d=wire',
  'zigzag max': '?d=zigzag&width=30&length=200',
  'armchair max': '?d=armchair&width=40&length=200',
  'wire max': '?d=wire&width=8&height=8&length=80',
};

// --slow slows the main thread four times, as on an older laptop or phone.
// --soft-gl draws WebGL on the CPU: far slower than any real GPU, a worst
// case for how much the scene costs to draw.
const slow = args.includes('--slow');
const softGl = args.includes('--soft-gl');
const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: softGl ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--ignore-gpu-blocklist'],
});
const results = {};
const record = (group, name, value, unit) => {
  (results[group] ??= {})[name] = { value: Number(value.toFixed(2)), unit };
  console.log(`${group.padEnd(18)} ${name.padEnd(34)} ${value.toFixed(1).padStart(9)} ${unit}`);
};

// Long tasks and frame intervals, recorded in the page between start() and stop().
const probe = () => {
  const b = (window.__bench = { long: [], frames: [], on: false });
  new PerformanceObserver((l) => {
    if (b.on) for (const e of l.getEntries()) b.long.push(e.duration);
  }).observe({ type: 'longtask', buffered: false });
  const tick = (t) => {
    if (b.on) b.frames.push(t);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  b.start = () => {
    b.long = [];
    b.frames = [];
    b.on = true;
  };
  b.stop = () => {
    b.on = false;
    const gaps = b.frames.slice(1).map((t, i) => t - b.frames[i]).sort((x, y) => x - y);
    const q = (p) => (gaps.length ? gaps[Math.min(gaps.length - 1, Math.floor(p * gaps.length))] : NaN);
    return {
      frames: gaps.length,
      p50: q(0.5),
      p95: q(0.95),
      worst: gaps.length ? gaps[gaps.length - 1] : NaN,
      longCount: b.long.length,
      longTotal: b.long.reduce((s, x) => s + x, 0),
    };
  };
};

async function open(query) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => localStorage.setItem('ldos-scope-toured', '1'));
  await page.evaluateOnNewDocument(probe);
  await page.setViewport({ width: 1440, height: 900 });
  if (slow) await (await page.createCDPSession()).send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const t0 = Date.now();
  await page.goto(new URL(query, base).href, { waitUntil: 'load' });
  return { page, t0 };
}

const swept = (page, timeout = 120000) =>
  page.waitForFunction(() => /energies in/.test(document.querySelector('.status.wide')?.textContent ?? ''), { timeout, polling: 50 });
const sweepSeconds = (page) =>
  page.$eval('.status.wide', (e) => Number(/in ([\d.]+) s/.exec(e.textContent)?.[1] ?? NaN));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function setRange(page, id, value, commit = true) {
  await page.$eval(`input[type=range]#${id}`, (el, [v, c]) => {
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    if (c) el.dispatchEvent(new Event('change', { bubbles: true }));
  }, [value, commit]);
}
async function tab(page, name) {
  for (const el of await page.$$('[role=tab]')) if ((await el.evaluate((e) => e.textContent.trim())).startsWith(name)) return el.click();
}
const stageBox = (page) => page.$eval('.stage', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });

const want = (name) => !only || only.some((o) => name.includes(o));

// 1. First load to a finished sweep, and the solver's own sweep time.
for (const [name, q] of Object.entries(DEVICES)) {
  if (!want('sweep') && !want(name)) continue;
  const { page, t0 } = await open(q);
  await swept(page);
  record('sweep', `${name}: load to done`, (Date.now() - t0) / 1000, 's');
  record('sweep', `${name}: solver`, await sweepSeconds(page), 's');
  const heap = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? 0);
  record('memory', `${name}: JS heap`, heap / 2 ** 20, 'MB');
  // The same device again: what a second sweep costs once the leads are known.
  await tab(page, 'Potential');
  await setRange(page, 'gate', 0.31);
  await wait(200);
  await swept(page);
  record('sweep', `${name}: re-sweep after gate`, await sweepSeconds(page), 's');
  await page.close();
}

// 2. Dragging a slider: frames and blocking while the device re-solves live.
for (const name of ['armchair default', 'zigzag max']) {
  if (!want('drag')) continue;
  const { page } = await open(DEVICES[name]);
  await swept(page);
  await tab(page, 'Potential');
  await page.evaluate(() => window.__bench.start());
  for (let i = 0; i <= 60; i++) {
    await setRange(page, 'gate', (0.05 + i * 0.01).toFixed(2), false);
    await wait(16);
  }
  const t1 = Date.now();
  await setRange(page, 'gate', 0.65, true);
  await wait(100);
  await swept(page);
  const s = await page.evaluate(() => window.__bench.stop());
  record('drag gate', `${name}: frame p50`, s.p50, 'ms');
  record('drag gate', `${name}: frame p95`, s.p95, 'ms');
  record('drag gate', `${name}: worst frame`, s.worst, 'ms');
  record('drag gate', `${name}: main thread blocked`, s.longTotal, 'ms');
  record('drag gate', `${name}: release to done`, (Date.now() - t1) / 1000, 's');
  await page.close();
}

// 2b. Dragging the length slider: a new geometry and device on every step.
for (const name of ['armchair max', 'zigzag default']) {
  if (!want('resize')) continue;
  const { page } = await open(DEVICES[name]);
  await swept(page);
  const start = name.includes('max') ? 200 : 40;
  await page.evaluate(() => window.__bench.start());
  for (let i = 0; i <= 40; i++) {
    await setRange(page, 'length', start - i, false);
    await wait(16);
  }
  const t1 = Date.now();
  await setRange(page, 'length', start - 40, true);
  await wait(100);
  await swept(page);
  const s = await page.evaluate(() => window.__bench.stop());
  record('drag length', `${name}: frame p95`, s.p95, 'ms');
  record('drag length', `${name}: worst frame`, s.worst, 'ms');
  record('drag length', `${name}: main thread blocked`, s.longTotal, 'ms');
  record('drag length', `${name}: release to done`, (Date.now() - t1) / 1000, 's');
  await page.close();
}

// 3. Moving the view: orbit a wire, pan a ribbon.
for (const name of ['wire max', 'armchair max', 'zigzag default']) {
  if (!want('orbit')) continue;
  const { page } = await open(DEVICES[name]);
  await swept(page);
  const b = await stageBox(page);
  await page.mouse.move(b.x + b.w * 0.5, b.y + b.h * 0.5);
  await page.evaluate(() => window.__bench.start());
  await page.mouse.down();
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2;
    await page.mouse.move(b.x + b.w * (0.5 + 0.2 * Math.cos(a)), b.y + b.h * (0.5 + 0.2 * Math.sin(a)));
    await wait(8);
  }
  await page.mouse.up();
  const s = await page.evaluate(() => window.__bench.stop());
  record('move view', `${name}: frame p50`, s.p50, 'ms');
  record('move view', `${name}: frame p95`, s.p95, 'ms');
  record('move view', `${name}: main thread blocked`, s.longTotal, 'ms');
  // Hovering: the picking path.
  await page.evaluate(() => window.__bench.start());
  for (let i = 0; i < 120; i++) {
    await page.mouse.move(b.x + b.w * (0.1 + (0.8 * i) / 120), b.y + b.h * (0.3 + 0.4 * Math.sin(i / 9)));
    await wait(8);
  }
  const h = await page.evaluate(() => window.__bench.stop());
  record('hover', `${name}: frame p95`, h.p95, 'ms');
  record('hover', `${name}: main thread blocked`, h.longTotal, 'ms');
  await page.close();
}

// 4. Scrubbing energy with the keyboard: recolour every atom per step.
for (const name of ['armchair max', 'wire max']) {
  if (!want('scrub')) continue;
  const { page } = await open(DEVICES[name]);
  await swept(page);
  await page.$eval('[role="slider"][aria-label="Energy"]', (e) => e.focus());
  await page.evaluate(() => window.__bench.start());
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press(i < 30 ? 'ArrowUp' : 'ArrowDown');
    await wait(16);
  }
  await wait(200);
  const s = await page.evaluate(() => window.__bench.stop());
  record('scrub energy', `${name}: frame p95`, s.p95, 'ms');
  record('scrub energy', `${name}: worst frame`, s.worst, 'ms');
  record('scrub energy', `${name}: main thread blocked`, s.longTotal, 'ms');
  await page.close();
}

// 5. Saving: every export on the largest ribbon, click to file on disk.
if (want('export')) {
  const { page } = await open(DEVICES['armchair max']);
  await swept(page);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ldos-bench-'));
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
  for (const label of ['Plot as PNG', 'Plot as SVG', 'Device as PNG', 'Curves as CSV', 'Atoms as CSV']) {
    const before = new Set(fs.readdirSync(dir));
    await page.$eval('.plot-tools .menu:not(.pinned .menu) .trigger', (e) => e.click()).catch(async () => {
      const t = await page.$$('.plot-tools .trigger');
      await t[t.length - 1].click();
    });
    await page.waitForSelector('[role=menuitem]', { timeout: 3000 });
    await page.evaluate(() => window.__bench.start());
    const t0 = performance.now();
    await page.$$eval('[role=menuitem]', (els, l) => els.find((e) => e.querySelector('.label').textContent === l).click(), label);
    let file;
    while (!(file = fs.readdirSync(dir).find((f) => !before.has(f) && !f.endsWith('.crdownload')))) await wait(10);
    const s = await page.evaluate(() => window.__bench.stop());
    record('export', `${label}: click to file`, performance.now() - t0, 'ms');
    record('export', `${label}: main thread blocked`, s.longTotal, 'ms');
    record('export', `${label}: size`, fs.statSync(path.join(dir, file)).size / 1024, 'KB');
  }
  await page.close();
}

await browser.close();
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(results, null, 2));
