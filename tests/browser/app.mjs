/**
 * Clicks through the app in a real browser, with downloads that fail on purpose.
 *   node tests/browser/app.mjs [part] [address]     part: films, catch, bench, links or all
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const part = process.argv[2] ?? 'all';
let url = process.argv[3], server = null;
if (!url) {
  server = await createServer({ root: process.cwd(), server: { port: 0, hmr: false, watch: null }, logLevel: 'error' });
  await server.listen();
  url = server.resolvedUrls.local[0];
}
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let bad = 0;
const check = (name, ok, more = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${more}`}`); };

async function open(options = {}, before = async () => {}, hash = '') {
  const context = await browser.newContext({ viewport: { width: 1000, height: 640 }, ...options }), page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await before(page);
  await page.goto(url + hash);
  await page.waitForFunction('window.ready === true', null, { timeout: 90000 });
  page.text = () => page.evaluate(() => document.querySelector('.body').innerText);
  page.go = (id) => page.evaluate(async (id) => { await dryrun.go(id); }, id);
  page.until = (f, ms = 40000) => page.waitForFunction(f, null, { timeout: ms }).then(() => true, () => false);
  return page;
}
const gone = (r) => r.abort();
const says = (t) => `document.querySelector('.body').innerText.includes(${JSON.stringify(t)})`;

async function films() {
  // The film of the flood breaks off half way: the page says so, and Play brings it back.
  const half = readFileSync('public/data/flood-2016.film'), cut = (r) => r.fulfill({ body: half.subarray(0, Math.floor(half.length / 2)) });
  let p = await open({}, (q) => q.route('**/flood-2016.film', cut));
  await p.until('dryrun.flood.failed');
  await p.evaluate(() => { dryrun.player.seek(dryrun.player.length * 0.6); dryrun.player.play(0); });
  await p.click('.timeline button');
  check('a broken film is reported', await p.until(says('The recording broke off')));
  await p.unroute('**/flood-2016.film', cut);
  await p.click('.timeline button');
  check('Play fetches it again', await p.until('dryrun.player.speed > 0 && !dryrun.flood.failed && !document.querySelector(".broke")'));

  // Rewind to the end: the timeline goes, the prices come.
  await p.go('rewind');
  await p.until('dryrun.player.speed < 0');
  await p.evaluate(() => dryrun.player.seek(1));
  check('the price map appears', await p.until(says('Now every patch of ground has a price.')));
  check('the timeline is put away', await p.evaluate(() => dryrun.timeline.root.hidden && dryrun.player.speed === 0));
  await p.click('text=Watch again');
  check('Watch again starts the film', await p.until('dryrun.player.speed < 0 && !dryrun.timeline.root.hidden'));

  // Keys work while the camera is flying.
  await p.go('proof');
  const turned = await p.evaluate(async () => {
    const c = document.querySelector('canvas'), rig = dryrun.stage.rig;
    c.focus();
    c.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    const yaw = rig.view.yaw, flying = rig.flying;
    await new Promise((r) => setTimeout(r, 1500));
    return !flying && Math.abs(rig.view.yaw - yaw) < 0.5;
  });
  check('an arrow key ends the flight', turned);
  check('no errors on the page', p.errors.length === 0, p.errors.join('; '));
  await p.context().close();

  p = await open({}, (q) => q.route('**/bucket-2016.gzb', gone));
  await p.go('rewind');
  await p.until('dryrun.player.speed < 0');
  await p.evaluate(() => dryrun.player.seek(1));
  check('a missing price map is reported', await p.until(says('The price map did not download.')));
  await p.context().close();

  p = await open({ reducedMotion: 'reduce' }, (q) => q.route('**/back-2016.film', gone));
  await p.go('rewind');
  check('without motion the map comes at once', await p.until(says('Now every patch of ground has a price.')));
  await p.context().close();

  p = await open({}, (q) => q.route('**/back-2016.film', gone));
  await p.go('rewind');
  check('a missing backward film is reported beside the map', await p.until(`${says('The film of the backward run did not download')} && ${says('Now every patch of ground has a price.')}`));
  await p.context().close();
}

async function budget() {
  const p = await open(), steps = await p.evaluate(() => dryrun.plans.steps.map((q) => q.cost));
  await p.go('catch');
  await p.until('!document.querySelector(".body .note")');
  await p.route('**/peak-plan-1.gzb', gone);
  const set = (v) => p.evaluate((v) => { const s = document.querySelector('#budget'); s.value = String(v); s.dispatchEvent(new Event('input')); }, v);
  const one = Math.ceil(steps[1] / 1e5) / 10;
  await set(one);
  check('missing water is reported', await p.until(says('The water for this budget did not download.')));
  await p.unroute('**/peak-plan-1.gzb', gone);
  await set(one + 0.1);
  check('the next small move fetches it', await p.until(`!${says('The water for this budget did not download.')}`));
  check('the slider speaks the budget on show', (await p.getAttribute('#budget', 'aria-valuetext')).startsWith(`$${(one + 0.1).toFixed(1)} million, 1 dam,`), await p.getAttribute('#budget', 'aria-valuetext'));
  const odd = (await p.text()).match(/[^\n]*(NaN|undefined|\b1 dams|\b1 cents|-\d+%|\$-)[^\n]*/);
  check('no odd numbers in the text', !odd, odd?.[0]);
  // The price map gives way to the water, and the film shows every dam even if it is started at once.
  await p.click('label:has(input[name="ground"]) >> text=Deepest water');
  check('the ground can show the water', await p.evaluate(() => !dryrun.bucket && document.body.scrollTop === 0 && document.documentElement.scrollTop === 0));
  await p.click('label:has(input[name="ground"]) >> text=Price of rain');
  check('and the price again', await p.until('!!dryrun.bucket'));
  await p.go('catch');
  await p.click('.foot .btn.plain');
  check('the film starts', await p.until('!!dryrun.player.flood'));
  await p.waitForTimeout(1500);
  check('with every dam on the model', await p.evaluate(() => dryrun.stage.pins.length === dryrun.plans.best));
  await p.go('build');
  check('the water leaves with the dams', await p.evaluate(() => { const w = dryrun.stage; return w.pins.length === 0; }));
  check('no errors on the page', p.errors.length === 0, p.errors.join('; '));
  await p.context().close();
}

async function bench() {
  const p = await open({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 640 } });
  await p.go('build');
  check('the live model starts', await p.until(says('Ready.'), 90000));
  // Somewhere on a stream where a dam fits.
  const spot = await p.evaluate(async () => {
    const S = dryrun.stage, box = document.querySelector('canvas').getBoundingClientRect();
    dryrun.touched = true;
    await S.rig.fly({ x: 1500, y: 4000, dist: 3600, yaw: 290, pitch: 60 }, 0);
    await new Promise((r) => setTimeout(r, 600));
    for (let y = 60; y < box.height - 60; y += 12)
      for (let x = 30; x < box.width - 30; x += 12) {
        const q = S.pick(x, y);
        if (q && (await dryrun.live.probe(q.x, q.y, 4, []))) return { x: x + box.x, y: y + box.y };
      }
    return null;
  });
  check('a dam fits somewhere', !!spot);
  await p.touchscreen.tap(spot.x, spot.y);
  await p.waitForTimeout(700);
  check('one tap only looks', (await p.text()).includes('No dams yet.'));
  await p.touchscreen.tap(spot.x, spot.y);
  check('a second tap builds', await p.until(says('1. ')) && (await p.text()).includes('1 dam, about'));
  await p.waitForTimeout(500);
  await p.click('text=Remove');
  check('Remove takes it away', (await p.text()).includes('No dams yet.'));
  // Stop part of the way.
  await p.click('.foot .btn');
  await p.until("/in the storm/.test(document.querySelector('.body').innerText)", 60000);
  await p.click('.foot .btn');
  const said = (await p.text()).match(/Stopped[^\n]*/)?.[0] ?? '';
  check('Stop says when', /^Stopped at \d+:\d\d [ap]m\.$/.test(said), said);
  check('no errors on the page', p.errors.length === 0, p.errors.join('; '));
  await p.context().close();
}

async function links() {
  let p = await open({}, undefined, '#proof');
  check('an address opens its chapter', (await p.evaluate(() => dryrun.step)) === 'proof');
  await p.go('build');
  check('the address follows the chapter', p.url().endsWith('#build'), p.url());
  await p.goBack();
  check('Back returns to the last chapter', await p.until('dryrun.step === "proof"'));
  await p.go('build');
  await p.until(says('Ready.'), 90000);
  const at = await p.evaluate(async () => { const d = (await dryrun.live.sites()).filter((q) => q.height === 3)[5]; return `${d.x}-${d.y}-30-55`; });
  const plan = await p.evaluate(() => dryrun.plans.live?.length ?? 0);
  if (plan) {
    await p.click('text=Set Dry Run’s own plan');
    const set = `dryrun.body.querySelectorAll('.picks li').length === `;
    check('the finished plan can be set', await p.until(set + plan), String(plan));
    await p.click('text=Remove');
    await p.click('text=Set Dry Run’s own plan');
    await p.until(set + plan);
    await p.goBack();
    check('Back brings the dams that were there before', await p.until(set + (plan - 1)), p.url());
  } else console.log('     (no finished plan to set)');
  check('no errors on the page', p.errors.length === 0, p.errors.join('; '));
  await p.context().close();

  p = await open({ permissions: ['clipboard-read', 'clipboard-write'] }, undefined, `#build/2018/120/${at}_1-1-30-0`);
  check('a link sets its dams', await p.until(says('1 dam set. 1 dam did not fit this ground and was left out.'), 90000));
  // Choosing a storm far down the panel must not push the page itself out of the window.
  await p.evaluate(() => { const b = document.querySelector('.body'); b.scrollTop = b.scrollHeight; });
  await p.click('label:has(input[value="2016"])');
  await p.click('label:has(input[value="2018"])');
  check('the page stays in its place', await p.evaluate(() => document.body.scrollTop === 0 && document.documentElement.scrollTop === 0));
  check('and its storm', (await p.text()).includes('20% more') && await p.evaluate(() => document.querySelector('input[value="2018"]').checked));
  await p.click('text=Copy a link');
  await p.until(says('Link copied.'));
  const link = await p.evaluate(() => navigator.clipboard.readText());
  check('the copied link is the same plan', link.endsWith(`#build/2018/120/${at}`), link);
  const [file] = await Promise.all([p.waitForEvent('download'), p.click('text=Save these dams as a map file')]);
  const saved = JSON.parse(readFileSync(await file.path(), 'utf8')), [lon, lat] = saved.features[0].geometry.coordinates[0];
  check('the map file has the dam, in the right place on Earth', file.suggestedFilename() === 'dry-run-dams.geojson' && saved.features.length === 1 && lon > -76.835 && lon < -76.785 && lat > 39.237 && lat < 39.294, `${lon}, ${lat}`);
  await p.click('label:has(input[value="2016"])');
  check('the address follows the storm', await p.until(`location.hash === "#build/2016/120/${at}"`), p.url());
  check('Alt and an arrow are left to the browser', await p.evaluate(() => { const e = new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true }); document.querySelector('canvas').dispatchEvent(e); return !e.defaultPrevented; }));
  await p.click('text=Remove');
  check('no dams, no plan in the address', await p.until('location.hash === "#build"'), p.url());
  check('no errors on the page', p.errors.length === 0, p.errors.join('; '));
  await p.context().close();

  // A link that lost its tail, and a visitor who looks at another chapter before the model has started.
  p = await open({}, undefined, `#build/2018/120/${at}_12-1).`);
  await p.go('proof');
  await p.go('build');
  check('dams asked for are not lost by leaving early', await p.until(says('1 dam set. Part of the link could not be read, so 1 dam is missing.'), 90000), await p.text());
  await p.context().close();

  // The plan of the Catch chapter is not mistaken for a broken link, and a broken link is called one.
  p = await open({}, undefined, '#catch');
  await p.click('text=Set these dams in Build');
  await p.until(says(' dams set.'), 90000);
  const told = (await p.text()).match(/\d+ dams set\.[^\n]*/)?.[0] ?? '';
  check('the plan is set from Catch', !!told && !/missing|-1/.test(told), told);
  await p.context().close();
  p = await open({}, undefined, '#build/2018/oops');
  check('a broken link is reported', await p.until(says('The dams in this link could not be read.'), 90000), await p.text());

  // Towns are found the way people write them.
  await p.go('anywhere');
  for (const [typed, want] of [['Boulder, Colorado', 'CO, United States'], ['London, UK', 'United Kingdom'], ['Tbilisi, Georgia', 'Georgia'], ['Atlanta, Georgia', 'GA, United States'], ['Paris, Fr', 'France']]) {
    await p.fill('#town', typed);
    check(`${typed} is found`, await p.until(`document.querySelector('.found li')?.textContent === ${JSON.stringify(`${typed.split(',')[0]} ${want}`)}`));
  }
  await p.context().close();
}

const parts = { films, catch: budget, bench, links };
for (const [name, f] of Object.entries(parts)) if (part === 'all' || part === name) { console.log(name); await f(); }
await browser.close();
await server?.close();
console.log(bad ? `${bad} failed` : 'PASS');
process.exit(bad ? 1 : 0);
