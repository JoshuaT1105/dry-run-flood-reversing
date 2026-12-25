/**
 * Records one shot of the demo video, frame by frame, on a clock it controls, so the picture is
 * smooth however slow the machine is.
 *   node tools/video/record.mjs <shot> <folder> [--url http://127.0.0.1:5199/] [--fps 60] [--from 0] [--to 99] [--sharp 2]
 * Shots are in shots.mjs. Each sets the app up, then lists what happens at which second.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { shots } from './shots.mjs';

const { chromium } = createRequire(process.env.PLAYWRIGHT ?? '/usr/lib/node_modules/')('playwright');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
const [, , name, out] = process.argv, fps = Number(arg('fps', '60')), shot = shots[name], from = Number(arg('from', '0')), to = Math.min(Number(arg('to', '999')), shot.secs);
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--hide-scrollbars'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 654 }, deviceScaleFactor: Number(arg('sharp', '2')) });
page.on('pageerror', (e) => console.log('error', e.message));
// The clock of the browser tool gives the page one turn to draw every 16 ms. A film frame lasts longer, so the page is
// shown a clock that runs a little faster: then each frame of the film is exactly so many turns, with none left over.
const TURN = 16, turns = Math.max(1, Math.round(60 / fps)), pace = 1000 / fps / (TURN * turns);
if (!shot.live) {
  await page.clock.install({ time: new Date('2026-12-24T12:00:00Z') });
  await page.addInitScript((k) => {
    const now = performance.now.bind(performance), turn = window.requestAnimationFrame.bind(window);
    performance.now = () => now() * k;
    window.requestAnimationFrame = (f) => turn((t) => f(t * k));
  }, pace);
}
await page.goto(arg('url', 'http://127.0.0.1:5199/'));
const step = async (ms) => (shot.live ? page.waitForTimeout(ms) : page.clock.runFor(ms));
for (let i = 0; !(await page.evaluate(() => window.ready === true)); i++) { if (i > 900) throw new Error('the app did not start'); await step(100); await new Promise((r) => setTimeout(r, 100)); }
// From here on only this program moves the app's clock. Left alone it runs on between two pictures, and the film rushes.
if (!shot.live) await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000));
// Draw only the frames that are kept.
const drawing = (on) => page.evaluate((v) => { dryrun.stage.app.autoRender = v; }, on);
if (!shot.live) await drawing(false);
await page.evaluate(() => { dryrun.steady = true; dryrun.sharp = Infinity; dryrun.fit(); }); // full size, however slow this computer is
for (let i = 0; i < 12; i++) await step(100); // past the loading screen

// A pointer that can be seen, for shots with clicks.
await page.evaluate(() => {
  const c = document.createElement('div');
  c.id = 'pointer';
  c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 11.5-7 .9 4 7.3-3 1.6-4-7.4-5 5z" fill="#13252a" stroke="#fff" stroke-width="1.6"/></svg>';
  Object.assign(c.style, { position: 'fixed', left: '0', top: '0', zIndex: 99, pointerEvents: 'none', opacity: 0 });
  document.body.append(c);
});
/** Draws one picture that is not kept. Labels and the pointer read the camera of the last picture drawn. */
const draw = async () => { for (let i = 0; i < 2; i++) { await page.evaluate(() => { dryrun.stage.app.renderNextFrame = true; }); await step(17); } };
const hand = { x: 900, y: 400, on: false };
const show = () => page.evaluate(({ x, y, on }) => Object.assign(document.querySelector('#pointer').style, { transform: `translate(${x}px, ${y}px)`, opacity: on ? 1 : 0 }), hand);
let glide = null;
const tools = {
  page, hand, draw,
  run: (f, a) => page.evaluate(f, a),
  /** waits in real time while the app's clock ticks slowly: for downloads and unpacking */
  settle: async (n = 20) => { for (let i = 0; i < n; i++) { await step(16); await new Promise((r) => setTimeout(r, 60)); } },
  /** lets the app's own timers fire while the picture stands still */
  tick: () => step(1),
  /** moves the pointer over some seconds */
  move: (x, y, secs = 0.8) => { glide = { x0: hand.x, y0: hand.y, x, y, t: 0, secs }; hand.on = true; },
  click: async () => { await page.mouse.click(hand.x, hand.y); },
  hide: () => { hand.on = false; },
  /** the model over the whole picture, without the panel; `legend` keeps the colour scale in a corner */
  wide: async (legend = false) => {
    await page.evaluate((legend) => {
      document.querySelector('#app').style.gridTemplateColumns = '0 1fr';
      for (const q of ['.panel', '.views']) document.querySelector(q).style.visibility = 'hidden';
      if (!legend) return;
      const e = document.createElement('div');
      e.id = 'scale';
      e.innerHTML = '<div class="legend"><div class="bar"></div><div class="ends"><span>1 cent</span><span>damage per bucket of rain</span><span>$1 or more</span></div></div>';
      Object.assign(e.style, { position: 'fixed', left: '24px', top: '20px', width: '380px', background: '#eef2f0', borderRadius: '8px', padding: '0 16px', zIndex: 5, opacity: 0, transition: 'opacity .6s' });
      e.firstChild.style.margin = '14px 0 10px';
      document.body.append(e);
    }, legend);
  },
};
await shot.setup?.(tools);
if (!shot.live) await draw();
const todo = [...(shot.at ?? [])].sort((a, b) => a[0] - b[0]);
const total = Math.round(to * fps), t0 = Date.now();
for (let i = 0; i < total; i++) {
  const t = i / fps;
  while (todo.length && todo[0][0] <= t) await todo.shift()[1](tools);
  if (glide) {
    glide.t += 1 / fps;
    const u = Math.min(glide.t / glide.secs, 1), e = u * u * (3 - 2 * u);
    hand.x = glide.x0 + (glide.x - glide.x0) * e;
    hand.y = glide.y0 + (glide.y - glide.y0) * e;
    await page.mouse.move(hand.x, hand.y);
    if (u === 1) glide = null;
  }
  await show();
  await shot.each?.(tools, t);
  if (!shot.live) {
    for (let k = 1; k < turns; k++) await page.clock.runFor(TURN);
    await page.evaluate(() => { dryrun.stage.app.autoRender = false; dryrun.stage.app.renderNextFrame = true; });
    await page.clock.runFor(TURN);
  }
  if (t >= from) await page.screenshot({ path: `${out}/${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 93, timeout: 0 }); // while the model runs, a picture can take minutes
  if (i % 60 === 0) console.log(`${name} ${t.toFixed(1)} s of ${to}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
await browser.close();
console.log(`${name} done: ${total} frames in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
