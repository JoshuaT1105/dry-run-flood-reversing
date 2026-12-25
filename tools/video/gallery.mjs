/**
 * Takes the pictures for the README and the gallery, 3:2, from the finished page.
 *   node tools/video/gallery.mjs <folder> [--url http://127.0.0.1:4173/] [--only name]
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const { chromium } = createRequire(process.env.PLAYWRIGHT ?? '/usr/lib/node_modules/')('playwright');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
const out = process.argv[2], url = arg('url', 'http://127.0.0.1:4173/'), only = arg('only', '');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--hide-scrollbars'] });

const fly = (p, to) => p.evaluate((v) => { dryrun.touched = true; void dryrun.stage.rig.fly(v, 0); }, to);
const go = (p, c) => p.evaluate(async (k) => { dryrun.touched = true; await dryrun.go(k); }, c);
const at = (p, words) => p.evaluate((w) => { const b = document.querySelector('.body'), h = [...b.querySelectorAll('h2, h3')].find((q) => q.textContent.includes(w)); if (h) b.scrollTop = h.offsetTop - b.offsetTop - 12; }, words);
/** Plays the rewind to its end, so that the price map is on the ground. */
const priced = async (p) => {
  await go(p, 'rewind');
  await p.waitForFunction(() => dryrun.player.speed < 0, null, { timeout: 120000 });
  await p.evaluate(() => dryrun.playing(-60));
  await p.waitForFunction(() => !!dryrun.bucket, null, { timeout: 120000 });
  await p.waitForTimeout(2500);
};

const pictures = {
  /** The name beside the priced valley. */
  '0-cover': async (p) => {
    await priced(p);
    await fly(p, { x: 1850, y: 2950, dist: 8300, yaw: 294, pitch: 45 });
    await p.evaluate(() => {
      const body = document.querySelector('.body'), name = document.createElement('h2'), line = document.createElement('p');
      for (const e of document.querySelectorAll('.top, .steps, .foot, .views, .timeline, .labels')) e.style.visibility = 'hidden';
      name.textContent = 'Dry Run';
      line.textContent = 'Rehearse the flood before the rain does.';
      body.replaceChildren(name, line);
      Object.assign(body.style, { display: 'flex', flexDirection: 'column', justifyContent: 'center' });
      Object.assign(name.style, { fontSize: '84px', margin: '0 0 14px' });
      Object.assign(line.style, { fontSize: '29px', lineHeight: 1.25, fontWeight: 500 });
    });
  },
  '1-prices': async (p) => { await priced(p); await fly(p, { x: 1950, y: 3250, dist: 7600, yaw: 296, pitch: 42 }); },
  '2-flood': async (p) => {
    await p.waitForFunction(() => dryrun.player.flood && dryrun.player.flood.loaded >= dryrun.player.flood.length, null, { timeout: 120000 });
    await p.evaluate(() => { dryrun.playing(0); dryrun.player.seek(88); });
    await fly(p, { x: 3170, y: 3300, dist: 470, yaw: 294, pitch: 23 });
  },
  '3-rewind': async (p) => {
    await go(p, 'rewind');
    await p.waitForFunction(() => dryrun.player.speed < 0, null, { timeout: 120000 });
    await p.evaluate(() => { dryrun.playing(0); dryrun.player.seek(76); });
    await fly(p, { x: 2350, y: 3260, dist: 3600, yaw: 288, pitch: 34 });
  },
  '4-dams': async (p) => { await go(p, 'catch'); await p.waitForTimeout(4000); await fly(p, { x: 1950, y: 3250, dist: 7600, yaw: 296, pitch: 42 }); },
  '5-rules': async (p) => { await go(p, 'catch'); await p.waitForTimeout(4000); await fly(p, { x: 1500, y: 3650, dist: 4200, yaw: 288, pitch: 38 }); await at(p, 'Would a simpler rule do as well?'); },
  '6-proof': async (p) => { await go(p, 'proof'); await p.waitForTimeout(3000); await at(p, 'Does the price map match'); },
};
for (const [name, set] of Object.entries(pictures)) {
  if (only && !name.includes(only)) continue;
  const p = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 2 });
  p.on('pageerror', (e) => console.log(name, 'error', e.message));
  await p.goto(url);
  await p.waitForFunction(() => window.ready === true, null, { timeout: 90000 });
  await p.evaluate(() => { dryrun.touched = true; dryrun.steady = true; dryrun.sharp = Infinity; dryrun.fit(); });
  await set(p);
  await p.waitForTimeout(3000);
  await p.evaluate(() => dryrun.stage.settle());
  await p.waitForTimeout(2000);
  await p.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 90 });
  await p.close();
  console.log(name);
}
await browser.close();
