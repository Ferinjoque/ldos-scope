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
    () => document.querySelector('.status')?.textContent?.includes('energies in'),
    { timeout: 20000 },
  );
const slider = '[role="slider"][aria-label="Energy"]';
const num = (page, attr) => page.$eval(slider, (el, a) => Number(el.getAttribute(a)), attr);

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  watch(page);
  await page.goto(base, { waitUntil: 'load' });

  await step('(b) status shows "energies in"', async () => {
    await status(page);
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
    // Status should leave "energies in" while solving, then return to it.
    await page
      .waitForFunction(() => !document.querySelector('.status')?.textContent?.includes('energies in'), { timeout: 3000 })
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
