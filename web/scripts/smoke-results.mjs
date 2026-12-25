// Headless test of opening solved results: node scripts/smoke-results.mjs [baseUrl] [screenshot folder]
import puppeteer from 'puppeteer-core';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const base = process.argv[2] ?? 'http://localhost:5199/';
const shots = process.argv[3];
const chrome = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
let failed = 0;
const step = async (name, fn) => {
  try {
    console.log(`PASS ${name}: ${(await fn()) ?? ''}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}: ${String(e?.message ?? e).split('\n')[0]}`);
  }
};
const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  // CI has no graphics card. Drawing in software takes the processor from the solver.
  args: process.env.CI ? ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--no-sandbox', '--enable-gpu'],
});
const errors = [];
const slider = '[role="slider"][aria-label="Energy"]';

async function open(query, width = 1440, height = 900) {
  const page = await browser.newPage();
  await page.setViewport({ width, height });
  await page.evaluateOnNewDocument(() => localStorage.setItem('ldos-scope-welcomed', '1'));
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|CORS policy/.test(m.text()) && errors.push(m.text()));
  await page.goto(new URL(query, base).href, { waitUntil: 'load' });
  return page;
}
const shoot = async (page, name) => {
  if (!shots) return;
  await new Promise((r) => setTimeout(r, 900));
  await page.screenshot({ path: join(shots, `${name}.png`) });
};
/** A result of two sites and two energies. */
const f32 = (...v) => Buffer.from(new Float32Array(v).buffer).toString('base64');
const sample = (title) => JSON.stringify({ format: 'ldos-scope-result', version: 1, title, energies: [0, 1], curve: [0, 1], positions: f32(0, 0, 0, 1, 0, 0), ldos: f32(1, 2, 3, 4) });
const folder = mkdtempSync(join(tmpdir(), 'ldos-'));
const onDisk = (name, content) => {
  writeFileSync(join(folder, name), content);
  return join(folder, name);
};
const heading = (page, title) => page.waitForFunction((t) => document.querySelector('.result h2')?.textContent === t, { timeout: 15000 }, title);
const text = (page, selector) => page.$eval(selector, (e) => e.textContent.replace(/\s+/g, ' ').trim());
const click = async (page, selector, label) => {
  for (const el of await page.$$(selector)) if ((await el.evaluate((e) => e.textContent.trim())).startsWith(label)) return el.click();
  throw new Error(`no ${selector} reading "${label}"`);
};

try {
  const page = await open('.');
  await page.waitForSelector('.status[data-state=done]', { timeout: 45000 });

  await step('the menu opens the Majorana wire at zero energy with G = 2', async () => {
    await page.click('.examples-menu .trigger');
    await new Promise((r) => setTimeout(r, 400));
    await shoot(page, 'menu');
    await click(page, '[role=menuitem] .label', 'Majorana nanowire');
    await heading(page, 'Majorana nanowire');
    const t = await page.$eval(slider, (e) => e.getAttribute('aria-valuetext'));
    if (t !== '0.00 Δ, conductance 2.00') throw new Error(t);
    if (await page.$('.controls .cut')) throw new Error('the scissors are still there');
    await page.waitForFunction(() => new URLSearchParams(location.search).get('data') === 'majorana', { timeout: 3000 });
    await shoot(page, 'majorana');
    return t;
  });

  await step('the energy keys move through the result', async () => {
    await page.$eval(slider, (el) => el.focus()); // an SVG element
    for (let i = 0; i < 2; i++) await page.keyboard.press('PageUp');
    await shoot(page, 'majorana-gap');
    const top = () => page.$eval('.stage .bar', (e) => e.textContent.trim().match(/[\d.]+$/)[0]);
    const fixed = await top();
    await click(page, '[role=radio]', 'Per energy');
    await page.waitForFunction(() => new URLSearchParams(location.search).get('scale') === 'each', { timeout: 3000 });
    const own = await top();
    await click(page, '[role=radio]', 'Fixed scale');
    if (!(Number(own) < Number(fixed) / 5)) throw new Error(`scale ${fixed} fixed, ${own} per energy`);
    return page.$eval(slider, (e) => e.getAttribute('aria-valuetext'));
  });

  await step('going back restores the simulator', async () => {
    await click(page, '.result .btn', 'Back to the simulator');
    await page.waitForFunction(
      () => {
        const s = document.querySelector('.status');
        return !document.querySelector('.result') && s?.dataset.state === 'done' && s.dataset.seconds !== '0';
      },
      { timeout: 45000 },
    );
    await page.waitForFunction(() => new URLSearchParams(location.search).get('d') === 'zigzag', { timeout: 3000 });
    const size = await text(page, '.size');
    if (!/1,120 atoms/.test(size)) throw new Error(size);
    return size;
  });

  await step('choosing a device leaves a result', async () => {
    const p = await open('?data=ring');
    await heading(p, 'Aharonov-Bohm ring');
    await click(p, '[role=radio]', 'Zigzag ribbon');
    await p.waitForFunction(
      () => !document.querySelector('.result') && /1,120 atoms/.test(document.querySelector('.size')?.textContent ?? ''),
      { timeout: 45000 },
    );
    await p.close();
  });

  await step('a link restores the energy and the current view', async () => {
    const p = await open('?data=ring&e=0.7&v=current');
    await heading(p, 'Aharonov-Bohm ring');
    await p.waitForSelector('.legend-line', { timeout: 3000 });
    const e = await p.$eval(slider, (el) => Number(el.getAttribute('aria-valuenow')));
    if (Math.abs(e - 0.7) > 1e-6) throw new Error(`energy ${e}`);
    await shoot(p, 'ring-current');
    await p.close();
  });

  await step('a wrong file explains itself and leaves the simulator running', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'ldos-')), 'bad.json');
    writeFileSync(file, '{"hello": 1}');
    await (await page.$('.result-input')).uploadFile(file);
    await page.waitForFunction(() => /not a result file/.test(document.querySelector('.notice')?.textContent ?? ''), { timeout: 5000 });
    await shoot(page, 'bad-file');
    await click(page, '.notice .btn', 'Close');
  });

  await step('a file from disk opens, and its address holds no link', async () => {
    await (await page.$('.result-input')).uploadFile(resolve('src/results/ring.json'));
    await heading(page, 'Aharonov-Bohm ring');
    await page.waitForFunction(() => location.search === '', { timeout: 3000 });
    if (await page.$('button[aria-label="Copy a link to this view"]')) throw new Error('copy link is offered');
    await shoot(page, 'ring');
  });

  await step('a file dropped on the page opens', async () => {
    const p = await open('.');
    await p.evaluate((body) => {
      const data = new DataTransfer();
      data.items.add(new File([body], 'ring.json'));
      const target = document.querySelector('.stage');
      for (const type of ['dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
    }, readFileSync('src/results/ring.json', 'utf8'));
    await heading(p, 'Aharonov-Bohm ring');
    if (await p.$('.drop')) throw new Error('the drop hint stayed');
    await p.close();
  });

  await step('an .xyz ribbon opens through the same picker, from a result', async () => {
    const p = await open('?data=ring');
    await heading(p, 'Aharonov-Bohm ring');
    const d = 1.42;
    const h = (Math.sqrt(3) / 2) * d;
    const atoms = [];
    // An armchair ribbon of 7 dimer lines and 12 cells.
    for (let c = 0; c < 12; c++) for (let j = 0; j < 7; j++) for (const x of j % 2 ? [1.5 * d, 2.5 * d] : [0, d]) atoms.push(`C ${(3 * d * c + x).toFixed(4)} ${(h * j).toFixed(4)} 0`);
    const file = join(mkdtempSync(join(tmpdir(), 'ldos-')), 'ribbon.xyz');
    writeFileSync(file, `${atoms.length}\n\n${atoms.join('\n')}\n`);
    await (await p.$('.result-input')).uploadFile(file);
    await p.waitForFunction(() => !document.querySelector('.result') && /168 atoms/.test(document.querySelector('.size')?.textContent ?? ''), { timeout: 20000 }).catch(async () => {
      throw new Error(await p.evaluate(() => `${document.querySelector('.notice')?.textContent} / ${document.querySelector('.size')?.textContent}`));
    });
    const said = await text(p, '.controls .note');
    // The same file dropped on a fresh page.
    const q = await open('.');
    await q.evaluate((body) => {
      const data = new DataTransfer();
      data.items.add(new File([body], 'ribbon.xyz'));
      const target = document.querySelector('.stage');
      for (const type of ['dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
    }, readFileSync(file, 'utf8'));
    await q.waitForFunction(() => /168 atoms/.test(document.querySelector('.size')?.textContent ?? ''), { timeout: 20000 });
    await q.close();
    writeFileSync(file, 'nonsense');
    await (await p.$('.result-input')).uploadFile(file);
    await p.waitForSelector('.notice[role=alert]', { timeout: 5000 });
    await p.close();
    return said;
  });

  await step('CSV exports use the units and positions of the file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ldos-'));
    const p = await open('?data=majorana');
    await heading(p, 'Majorana nanowire');
    const cdp = await p.createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
    const save = async (label, ending) => {
      await click(p, '.plot-tools .trigger', 'Export');
      await click(p, '[role=menuitem] .label', label);
      for (let i = 0; i < 50 && !readdirSync(dir).some((f) => f.endsWith(ending)); i++) await new Promise((r) => setTimeout(r, 100));
      const name = readdirSync(dir).find((f) => f.endsWith(ending));
      return readFileSync(join(dir, name), 'utf8').trim().split('\n').filter((l) => !l.startsWith('#')).map((l) => l.split(','));
    };
    const curves = await save('Curves as CSV', '-curves.csv');
    const atoms = await save('Atoms as CSV', '-atoms.csv');
    await p.close();
    if (curves[0].join() !== 'energy_Δ,G,DOS_per_Δ' || curves.length !== 122) throw new Error(`${curves[0]}, ${curves.length} rows`);
    if (atoms[0].join() !== 'atom,x_a,y_a,z_a,onsite_Δ,LDOS_per_Δ' || atoms.length !== 247) throw new Error(`${atoms[0]}, ${atoms.length} rows`);
    const x = atoms.slice(1).map((r) => Number(r[1]));
    if (Math.min(...x) !== -1 || Math.max(...x) !== 80) throw new Error(`x from ${Math.min(...x)} to ${Math.max(...x)}`);
  });

  await step('a link to another site opens when that site allows it', async () => {
    const other = createServer((req, res) => {
      if (req.url === '/open.json') res.setHeader('Access-Control-Allow-Origin', '*');
      res.end(readFileSync('src/results/ring.json'));
    });
    await new Promise((r) => other.listen(0, '127.0.0.1', r));
    const at = `http://127.0.0.1:${other.address().port}`;
    try {
      const p = await open(`?data=${encodeURIComponent(`${at}/open.json`)}&e=0.5`);
      await heading(p, 'Aharonov-Bohm ring');
      await p.close();
      const q = await open(`?data=${encodeURIComponent(`${at}/closed.json`)}`);
      await q.waitForFunction(() => /CORS/.test(document.querySelector('.notice')?.textContent ?? ''), { timeout: 10000 });
      await q.close();
    } finally {
      other.closeAllConnections();
      other.close();
    }
  });

  await step('a dead link falls back to the simulator', async () => {
    const p = await open('?data=https://localhost:1/none.json');
    await p.waitForFunction(() => /could not be fetched/.test(document.querySelector('.notice')?.textContent ?? ''), { timeout: 10000 });
    await p.waitForSelector('.status[data-state=done]', { timeout: 45000 });
    await p.close();
  });

  await step('phones have no sideways scroll', async () => {
    const p = await open('?data=majorana', 375, 800);
    await heading(p, 'Majorana nanowire');
    await shoot(p, 'majorana-phone');
    const w = await p.evaluate(() => document.documentElement.scrollWidth);
    await p.close();
    if (w > 375) throw new Error(`${w} px`);
  });

  await step('embed mode shows the result without the panel', async () => {
    const p = await open('?data=majorana&embed=1');
    await p.waitForFunction(() => /sites/.test(document.querySelector('.size')?.textContent ?? ''), { timeout: 15000 });
    if (await p.$('.controls')) throw new Error('the panel is shown');
    await p.close();
  });

  await step('a page around the embed can hand it a result', async () => {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.setContent(`<iframe src="${new URL('?embed=1&data=parent', base).href}" style="width:1000px;height:560px"></iframe>`);
    await p.evaluate((text) => {
      addEventListener('message', (ev) => {
        if (ev.data?.type === 'ldos-scope-ready') ev.source.postMessage({ type: 'ldos-scope-result', text }, '*');
      });
      // The frame may have asked before this listener was there.
      const f = document.querySelector('iframe');
      f.src = f.src;
    }, readFileSync('src/results/ring.json', 'utf8'));
    const frame = await (await p.$('iframe')).contentFrame();
    await frame.waitForFunction(() => /sites/.test(document.querySelector('.size')?.textContent ?? ''), { timeout: 15000 });
    if (await frame.$('.bar.embed a, button[aria-label="Copy a link to this view"]')) throw new Error('a link is offered');
    await p.close();
    const alone = await open('?embed=1&data=parent');
    await alone.waitForFunction(() => /inside the page/.test(document.querySelector('.notice')?.textContent ?? ''), { timeout: 10000 });
    await alone.close();
  });

  await step('the menu leads to the notebook page', async () => {
    const p = await open('.');
    await p.evaluate(() => (window.open = (url) => (window.went = url)));
    await p.click('.main-menu .trigger');
    await new Promise((r) => setTimeout(r, 400));
    await click(p, '[role=menuitem] .label', 'Build one in Kwant');
    const went = await p.evaluate(() => window.went);
    await p.close();
    if (!went?.endsWith('/try/')) throw new Error(String(went));
  });

  await step('a slow link does not replace a file opened meanwhile', async () => {
    const server = createServer((_, res) => setTimeout(() => {
      res.setHeader('access-control-allow-origin', '*');
      res.end(sample('Late result'));
    }, 2500)).listen(0);
    const link = `?data=http://localhost:${server.address().port}/late.json`;
    const q = await open(link);
    await (await q.waitForSelector('.result-input')).uploadFile(onDisk('early.json', sample('Early result')));
    await heading(q, 'Early result');
    const other = await open(link);
    await click(other, '[role=radio]', 'Zigzag ribbon');
    await other.waitForSelector('.status[data-state=done]', { timeout: 45000 });
    await new Promise((r) => setTimeout(r, 3000));
    const titles = [await text(q, '.result h2'), await other.$('.result')];
    server.close();
    await q.close();
    await other.close();
    if (titles[0] !== 'Early result' || titles[1]) throw new Error(`the late result took over: ${titles[0]}`);
  });

  await step('a very long title leaves the device its place', async () => {
    const q = await open('.');
    await (await q.waitForSelector('.result-input')).uploadFile(onDisk('long.json', sample('x'.repeat(6000))));
    await q.waitForSelector('.result h2');
    const height = await q.$eval('.stage', (e) => e.clientHeight);
    await q.close();
    if (height < 250) throw new Error(`the device is ${height} px tall`);
    return `${height} px`;
  });

  await step('the offline copy stays the app, and other caches of the host stay', async () => {
    const context = await browser.createBrowserContext();
    const q = await context.newPage();
    // A file of the site opens first, before the worker exists.
    await q.goto(new URL('favicon.svg', base).href);
    await q.evaluate(async () => void (await (await caches.open('other-site')).put('/k', new Response('x'))));
    await q.goto(base);
    await q.waitForFunction(() => navigator.serviceWorker.controller, { timeout: 20000 });
    await q.goto(new URL('favicon.svg', base).href);
    await new Promise((r) => setTimeout(r, 500));
    const [kept, type] = await q.evaluate(async (home) => [await caches.has('other-site'), (await caches.match(home))?.headers.get('content-type')], base);
    await context.close();
    if (!kept) throw new Error('a cache of another site was deleted');
    if (!type?.startsWith('text/html')) throw new Error(`the offline page is ${type}`);
  });

  await step('no page errors', async () => {
    if (errors.length) throw new Error(errors.join(' | '));
  });
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
