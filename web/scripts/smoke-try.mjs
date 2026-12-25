// Headless test of the notebook page: node scripts/smoke-try.mjs [address of the app] [screenshot file]
// Runs the tutorial with Kwant inside the browser and checks what the viewers show.
import puppeteer from 'puppeteer-core';

const base = process.argv[2] ?? 'http://localhost:4173/';
const shot = process.argv[3];
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const started = Date.now();
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1360, height: 900 });
  // The app first, so its service worker is running when the notebook opens.
  await page.goto(base, { waitUntil: 'load' });
  await page.evaluate(() => navigator.serviceWorker?.ready);
  await page.goto(new URL('try/', base).href, { waitUntil: 'load' });
  await page.waitForSelector('.jp-Notebook .jp-CodeCell', { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 1500));

  const press = async (selector, label) => {
    for (const el of await page.$$(selector)) if ((await el.evaluate((e) => e.textContent)).startsWith(label)) return el.click();
    throw new Error(`no ${selector} reading "${label}"`);
  };
  await press('.lm-MenuBar-item', 'Run');
  await page.waitForSelector('.lm-Menu-item');
  await press('.lm-Menu-item', 'Run All Cells');

  const outcome = await page.waitForFunction(
    () => {
      const wrong = document.querySelector('.jp-OutputArea-output[data-mime-type*="error"], .jp-OutputArea-output[data-mime-type*="stderr"]');
      if (wrong) return wrong.textContent.slice(-400);
      const cells = [...document.querySelectorAll('.jp-CodeCell .jp-InputPrompt')].map((e) => e.textContent);
      return cells.length > 0 && cells.every((t) => /\[\d+\]/.test(t)) && 'done';
    },
    { timeout: 180000, polling: 500 },
  );
  const said = await outcome.jsonValue();
  if (said !== 'done') throw new Error(said);
  console.log(`PASS every cell ran: ${((Date.now() - started) / 1000).toFixed(0)} s`);

  const expected = ['0.13 t, transmission 1.00', '0.24 t, transmission 0.66', '−1.70 t, transmission 0.53'];
  const seen = [];
  for (const cell of await page.$$('.jp-OutputArea-output iframe')) {
    await cell.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    const holder = await cell.contentFrame();
    const view = await (await holder.waitForSelector('iframe')).contentFrame();
    const slider = await view.waitForSelector('[role="slider"][aria-label="Energy"]', { timeout: 30000 });
    seen.push(await slider.evaluate((e) => e.getAttribute('aria-valuetext')));
    if (shot && seen.length === 1) {
      await new Promise((r) => setTimeout(r, 1500));
      await page.screenshot({ path: shot });
    }
  }
  if (seen.join('|') !== expected.join('|')) throw new Error(`the viewers show ${seen.join(' | ')}`);
  console.log(`PASS the viewers show the three results: ${seen.join(' | ')}`);
} catch (e) {
  console.log(`FAIL ${e?.message ?? e}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
