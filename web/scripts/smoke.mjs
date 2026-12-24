// Headless smoke test: node scripts/smoke.mjs [baseUrl]
import puppeteer from 'puppeteer-core';

const base = process.argv[2] ?? 'http://localhost:5199/';
const chrome = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

let failed = 0;
const report = (name, ok, why = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${why ? ': ' + why : ''}`);
};
const step = async (name, fn) => {
  try {
    const why = await fn();
    report(name, true, why ?? '');
  } catch (e) {
    report(name, false, String(e?.message ?? e).split('\n')[0]);
  }
};

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const errors = [];
const watch = (page) => {
  page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
};
const status = (page) =>
  page.waitForFunction(
    () => document.querySelector('.status')?.dataset.state === 'done',
    { timeout: 45000 },
  );
const slider = '[role="slider"][aria-label="Energy"]';
const num = (page, attr) => page.$eval(slider, (el, a) => Number(el.getAttribute(a)), attr);

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  watch(page);
  await page.goto(base, { waitUntil: 'load' });

  await step('(b) the first sweep finishes', async () => {
    await status(page);
  });

  await step('(t) a first visit gets the intro, the energy moves by itself, then the tour runs', async () => {
    const title = await page.$eval('#intro-title', (e) => e.textContent);
    const seen = new Set();
    for (let i = 0; i < 12; i++) {
      seen.add(await num(page, 'aria-valuenow'));
      await new Promise((r) => setTimeout(r, 200));
    }
    if (seen.size < 4) throw new Error(`the energy took ${seen.size} values`);
    await page.click('.intro .btn.primary');
    await page.waitForSelector('#tour-title', { timeout: 3000 });
    if (await page.$('.intro')) throw new Error('the intro stayed open behind the tour');
    const start = await num(page, 'aria-valuenow');
    if (Math.abs(start - 0.1) > 1e-6) throw new Error(`the energy was left at ${start}`);
    const titles = [];
    for (let i = 0; i < 4; i++) {
      titles.push(await page.$eval('#tour-title', (e) => e.textContent));
      await page.click('[aria-labelledby=tour-title] .btn.primary');
      await new Promise((r) => setTimeout(r, 150));
    }
    if (await page.$('#tour-title')) throw new Error('tour still open');
    return [title, ...titles].join(' / ');
  });

  await step('(t2) the intro does not come back on a second visit', async () => {
    await page.reload({ waitUntil: 'load' });
    await status(page);
    if (await page.$('.intro')) throw new Error('the intro came back');
  });

  await step('(a) no console or page errors', async () => {
    if (errors.length) throw new Error(errors.join(' | '));
  });

  await step('(c) ArrowUp raises the energy slider', async () => {
    await page.waitForSelector(slider, { timeout: 5000 });
    const before = await num(page, 'aria-valuenow');
    await page.$eval(slider, (el) => el.focus()); // may be an SVG element
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp');
    const after = await num(page, 'aria-valuenow');
    if (!(after > before)) throw new Error(`valuenow ${before} -> ${after}`);
    return `${before} -> ${after}`;
  });

  await step('(d) valuetext mentions transmission and a number', async () => {
    const t = await page.$eval(slider, (el) => el.getAttribute('aria-valuetext') ?? '');
    if (!/transmission\D{0,20}-?\d/i.test(t)) throw new Error(`valuetext "${t}"`);
    return t;
  });

  await step('(e) Nanowire radio re-solves and sets d=wire', async () => {
    const radio = await page.$$('[role="radio"]');
    let target = null;
    for (const r of radio) {
      const label = await r.evaluate((el) => el.getAttribute('aria-label') ?? el.textContent ?? '');
      if (/nanowire/i.test(label)) target = r;
    }
    if (!target) throw new Error('no radio named Nanowire');
    await target.click();
    // The sweep should restart, then finish.
    await page
      .waitForFunction(() => document.querySelector('.status')?.dataset.state !== 'done', { timeout: 3000 })
      .catch(() => {});
    await status(page);
    await page.waitForFunction(() => new URLSearchParams(location.search).get('d') === 'wire', { timeout: 5000 });
    return page.url();
  });

  await step('(f) ?d=armchair&e=0.5 restores state', async () => {
    const p2 = await browser.newPage();
    await p2.setViewport({ width: 1280, height: 800 });
    await p2.goto(new URL('?d=armchair&e=0.5', base).href, { waitUntil: 'load' });
    await p2.waitForSelector(slider, { timeout: 10000 });
    const radios = await p2.$$eval('[role="radio"]', (els) =>
      els.map((el) => ({ n: el.getAttribute('aria-label') ?? el.textContent ?? '', c: el.getAttribute('aria-checked') })),
    );
    const arm = radios.find((r) => /armchair/i.test(r.n));
    if (!arm || arm.c !== 'true') throw new Error(`armchair radio: ${JSON.stringify(radios)}`);
    const v = await num(p2, 'aria-valuenow');
    if (Math.abs(v - 0.5) > 0.03) throw new Error(`valuenow ${v}`);
    await p2.close();
    return `valuenow ${v}`;
  });

  // Feature checks, on a fresh zigzag page. The first page closes so the two
  // do not share the CPU.
  await page.close();
  const z = await browser.newPage();
  await z.setViewport({ width: 1440, height: 900 });
  watch(z);
  await step('(h0) a fresh page solves', async () => {
    await z.goto(base, { waitUntil: 'load' });
    await status(z);
  });
  const setRange = (id, v) =>
    z.$eval(`input[type=range]#${id}`, (el, v) => {
      el.value = String(v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, v);
  const clickText = async (selector, text) => {
    const els = await z.$$(selector);
    for (const el of els) if ((await el.evaluate((e) => e.textContent.trim())).startsWith(text)) return el.click();
    throw new Error(`no ${selector} reading "${text}"`);
  };
  const measureText = () => z.$eval('.measure', (el) => el.textContent.replace(/\s+/g, ' ').trim());

  await step('(h) pinning a curve adds a Pinned menu and keeps the toolbar inside the panel', async () => {
    await clickText('button', 'Pin curve');
    await z.waitForSelector('.pinned .trigger', { timeout: 3000 });
    const before = await z.$eval('.plot-tools', (el) => el.getBoundingClientRect().height);
    const inside = await z.$$eval('.plot-tools > *', (els) => {
      const box = els[0].parentElement.getBoundingClientRect();
      return els.every((e) => { const r = e.getBoundingClientRect(); return r.width === 0 || r.right <= box.right + 0.5; });
    });
    if (!inside) throw new Error('a toolbar control sits outside the panel');
    await new Promise((r) => setTimeout(r, 400));
    await z.click('.pinned .trigger');
    await clickText('[role=menuitem] .label', 'Remove');
    await z.waitForFunction(() => !document.querySelector('.pinned'), { timeout: 3000 });
    return `toolbar ${before}px tall`;
  });

  await step('(i) Curves as CSV downloads 241 rows', async () => {
    const dir = (await import('node:fs')).mkdtempSync((await import('node:path')).join((await import('node:os')).tmpdir(), 'ldos-'));
    const cdp = await z.createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
    await clickText('.plot-tools .trigger', 'Export');
    await clickText('[role=menuitem] .label', 'Curves as CSV');
    const fs = await import('node:fs');
    for (let i = 0; i < 50 && !fs.readdirSync(dir).some((f) => f.endsWith('.csv')); i++) await new Promise((r) => setTimeout(r, 100));
    const file = fs.readdirSync(dir).find((f) => f.endsWith('.csv'));
    if (!file) throw new Error('no csv downloaded');
    const rows = fs.readFileSync(`${dir}/${file}`, 'utf8').trim().split('\n').filter((l) => !l.startsWith('#'));
    if (!rows[0].startsWith('energy_eV,T') || rows.length !== 242) throw new Error(`${rows[0]} / ${rows.length} rows`);
    return `${file}, ${rows.length - 1} rows`;
  });

  await step('(j) temperature and bias change the readouts', async () => {
    await clickText('[role=tab]', 'Measure');
    await setRange('temperature', 300);
    await setRange('bias', 0.2);
    await z.waitForFunction(() => /G at 300 K/.test(document.querySelector('.measure')?.textContent ?? '') && /µA/.test(document.querySelector('.measure')?.textContent ?? ''), { timeout: 5000 });
    return await measureText();
  });

  await step('(k) current and channel views solve on demand without errors', async () => {
    await clickText('[role=radio]', 'Current');
    await z.waitForSelector('.legend-line', { timeout: 3000 });
    await clickText('[role=radio]', 'Channels');
    await z.waitForFunction(() => /Channel 1/.test(document.querySelector('.stage .bar')?.textContent ?? ''), { timeout: 8000 });
    await clickText('[role=radio]', 'LDOS');
    if (errors.length) throw new Error(errors.join(' | '));
  });

  await step('(l) the scissors remove an atom and record it in the URL', async () => {
    await z.click('button[aria-label="Remove atoms"]');
    const box = await z.$eval('.stage', (el) => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    // Try a few points near the middle until one lands on an atom.
    for (const [dx, dy] of [[0, 0], [3, 0], [0, 3], [6, 2], [-4, 5]]) {
      await z.mouse.click(box.x + dx, box.y + dy);
      await new Promise((r) => setTimeout(r, 400));
      if (new URL(z.url()).searchParams.get('cut')) break;
    }
    await z.waitForFunction(() => new URLSearchParams(location.search).get('cut'), { timeout: 3000 });
    await z.keyboard.press('Escape');
    return new URL(z.url()).search;
  });

  await step('(m) averaging over samples shows a mean and spread', async () => {
    await clickText('[role=tab]', 'Potential');
    await setRange('disorder', 1);
    await status(z);
    await clickText('[role=tab]', 'Measure');
    await setRange('samples', 4);
    await z.waitForFunction(() => /Mean ± spread/.test(document.querySelector('.figure svg')?.textContent ?? ''), { timeout: 5000 });
    await z.waitForFunction(() => document.querySelector('.status.wide')?.dataset.state === 'done', { timeout: 60000 });
  });

  await step('(n) an example opens with its note and settings', async () => {
    await z.click('.main-menu .trigger');
    await new Promise((r) => setTimeout(r, 400));
    await clickText('[role=menuitem] .label', 'A single vacancy');
    await z.waitForSelector('.example-note', { timeout: 3000 });
    const place = await z.$eval('.example-note .facts', (e) => e.textContent);
    if (place !== 'Example 4 of 6') throw new Error(place);
    // The URL follows a moment later, once the new device is in.
    await z.waitForFunction(() => new URLSearchParams(location.search).get('d') === 'armchair', { timeout: 15000, polling: 200 });
    const query = new URL(z.url()).searchParams.toString();
    await clickText('.example-note .btn', 'Next: Anderson localisation');
    await z.waitForFunction(() => document.querySelector('.example-note .facts')?.textContent === 'Example 5 of 6', { timeout: 3000 });
    await clickText('.example-note .btn', 'Change the settings');
    await z.waitForSelector('.controls [role=tab]', { timeout: 3000 });
    return query;
  });

  await step('(o) embed mode shows the stage and plot only', async () => {
    const e = await browser.newPage();
    await e.goto(new URL('?embed=1', base).href, { waitUntil: 'load' });
    await e.waitForSelector('.stage', { timeout: 10000 });
    const controls = await e.$('.controls');
    const link = await e.$('a.link');
    await e.close();
    if (controls || !link) throw new Error(`controls ${!!controls}, link ${!!link}`);
  });

  await step('(p) no errors across the feature checks', async () => {
    if (errors.length) throw new Error(errors.join(' | '));
  });
  await z.close();

  await step('(g) no horizontal overflow at 375 px', async () => {
    const p3 = await browser.newPage();
    await p3.setViewport({ width: 375, height: 800 });
    await p3.goto(base, { waitUntil: 'load' });
    await status(p3);
    const w = await p3.evaluate(() => document.documentElement.scrollWidth);
    await p3.close();
    if (w > 375) throw new Error(`scrollWidth ${w}`);
    return `scrollWidth ${w}`;
  });
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
