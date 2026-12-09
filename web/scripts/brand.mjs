// Renders the icon set and the share card into public/.
// node scripts/brand.mjs [baseUrl]   (the share card captures the running app)
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const base = process.argv[2] ?? 'http://localhost:5199/';
const chrome = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const root = fileURLToPath(new URL('..', import.meta.url));
const pub = (f) => `${root}public/${f}`;
const mark = (await readFile(`${root}brand/mark.svg`, 'utf8')).replace('<svg ', '<svg width="100%" height="100%" ');
const PAPER = '#f8f4f0';

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

/** The mark centred on a square of paper, taking `fill` of its width. */
async function icon(size, fill, radius = 0) {
  const page = await browser.newPage();
  await page.setViewport({ width: size, height: size });
  const m = Math.round(size * fill);
  await page.setContent(`<body style="margin:0;background:transparent">
    <div style="width:${size}px;height:${size}px;background:${PAPER};border-radius:${radius * size}px;display:grid;place-items:center">
      <div style="width:${m}px;height:${m}px">${mark}</div></div></body>`);
  const png = await page.screenshot({ omitBackground: true, type: 'png' });
  await page.close();
  return png;
}

/** An .ico holding PNG images, which every browser since IE 9 reads. */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size % 256, e);
    head.writeUInt8(size % 256, e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.png)]);
}

async function shareCard() {
  const app = await browser.newPage();
  await app.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  await app.evaluateOnNewDocument(() => localStorage.setItem('ldos-scope-toured', '1'));
  await app.goto(new URL('?d=zigzag&e=0.05', base).href, { waitUntil: 'load' });
  await app.waitForFunction(() => document.querySelector('.status')?.dataset.state === 'done', { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 1200));
  const work = await app.$eval('.stage', (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  const shot = (await app.screenshot({ type: 'png', clip: work })).toString('base64');
  await app.close();

  const card = await browser.newPage();
  await card.setViewport({ width: 1200, height: 630 });
  await card.setContent(`<!doctype html><html><head>
    <link href="https://api.fontshare.com/v2/css?f[]=general-sans@500,600&display=swap" rel="stylesheet" />
    <link href="https://fonts.googleapis.com/css2?family=Geist+Mono:wght@400&display=swap" rel="stylesheet" />
    <style>
      body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: oklch(97% 0.006 55); color: oklch(21% 0.012 38); font-family: "General Sans", sans-serif; }
      .text { position: absolute; left: 72px; top: 0; bottom: 0; width: 400px; display: flex; flex-direction: column; justify-content: center; }
      .lockup { display: flex; align-items: center; gap: 14px; margin-bottom: 44px; }
      .lockup .m { width: 52px; height: 48px; }
      .lockup span { font-size: 34px; font-weight: 600; letter-spacing: -0.03em; }
      h1 { font-size: 50px; line-height: 1.04; font-weight: 600; letter-spacing: -0.035em; margin: 0 0 24px; }
      p { font-family: "Geist Mono", monospace; font-size: 17px; line-height: 1.5; color: oklch(47% 0.013 45); margin: 0; }
      .shot { position: absolute; left: 516px; top: 50%; transform: translateY(-50%); width: 760px; border-radius: 14px; box-shadow: 0 0 0 1px oklch(32% 0.03 50 / 0.12), 18px 16px 40px -18px oklch(32% 0.03 50 / 0.35); }
    </style></head><body>
    <div class="text">
      <div class="lockup"><div class="m">${mark}</div><span>ldos-scope</span></div>
      <h1>Click an energy. See where the electrons sit.</h1>
      <p>Quantum transport through graphene ribbons and nanowires, in the browser.</p>
    </div>
    <img class="shot" src="data:image/png;base64,${shot}" />
  </body></html>`, { waitUntil: 'networkidle0' });
  await card.evaluate(() => document.fonts.ready);
  const png = await card.screenshot({ type: 'png' });
  await card.close();
  return png;
}

try {
  await writeFile(pub('apple-touch-icon.png'), await icon(180, 0.78));
  await writeFile(pub('icon-192.png'), await icon(192, 0.78, 0.22));
  await writeFile(pub('icon-512.png'), await icon(512, 0.78, 0.22));
  // Maskable icons are cropped to a circle as small as 80 % of the width.
  await writeFile(pub('icon-maskable-512.png'), await icon(512, 0.6));
  const small = await Promise.all([16, 32, 48].map(async (size) => ({ size, png: await icon(size, 0.9, 0.22) })));
  await writeFile(pub('favicon.ico'), ico(small));
  await writeFile(pub('og.png'), await shareCard());
  console.log('wrote apple-touch-icon.png, icon-192.png, icon-512.png, icon-maskable-512.png, favicon.ico, og.png');
} finally {
  await browser.close();
}
