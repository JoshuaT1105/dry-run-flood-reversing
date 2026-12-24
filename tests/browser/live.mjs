/**
 * Runs a piece of the 2016 storm in the live model of the app, forwards and backwards, and saves what it found.
 *   node tests/browser/live.mjs minutes from out.json
 * tools/livecheck.ts then compares that with the C version. On a computer without a graphics card this is slow:
 * 25 minutes of storm took over half an hour.
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const [, , mins = '8', from = '55', out = 'live.json'] = process.argv;
const server = await createServer({ root: process.cwd(), server: { port: 0, hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
page.on('console', (m) => { if (m.type() === 'error' || m.text().startsWith('live:')) console.log(m.text()); });
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.goto(server.resolvedUrls.local[0]);
await page.waitForFunction('window.ready === true', null, { timeout: 90000 });
page.setDefaultTimeout(0);
const r = await page.evaluate(async ([mins, from]) => {
  const { readStorms } = await import('/src/town/storms.ts'), app = window.dryrun, live = app.live;
  app.playing(0);
  app.stage.app.autoRender = false; // the picture is not needed, and drawing it takes time
  await live.start();
  if (live.problem) return { failed: live.problem };
  const s = readStorms(app.town.file.storms)['2016'], storm = { ...s, a: s.a.slice(from, from + mins), b: s.b.slice(from, from + mins), minutes: mins };
  return await new Promise((ok) => {
    let done;
    setInterval(() => live.tick(), 200);
    live.simulate(storm, 1, [], true, {
      done: (m) => { done = { usd: m.usd, buildings: m.buildings, seconds: m.seconds, peak: Array.from(m.peak) }; console.log(`live: forward run done, damage $${Math.round(m.usd)}`); },
      progress: () => {},
      bucket: (m) => ok({ done, map: Array.from(m.map), grid: live.grid }),
      failed: (why) => ok({ failed: why }),
    });
  });
}, [Number(mins), Number(from)]);
await browser.close();
await server.close();
if (r.failed) { console.log(r.failed); process.exit(1); }
writeFileSync(out, JSON.stringify(r));
console.log(`saved ${out}`);
process.exit(0);
