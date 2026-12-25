/**
 * Opens the finished site under its own content policy: every chapter must open, with nothing blocked and no error.
 *   npm run build && npx vite preview --port 4173 &
 *   node tests/browser/built.mjs http://127.0.0.1:4173/ [folder for pictures]
 */
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const url = process.argv[2] ?? 'http://127.0.0.1:4173/', shots = process.argv[3];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await browser.newPage({ viewport: { width: 1280, height: 760 } }), bad = [];
p.on('console', (m) => { if (m.type() !== 'log' && !m.text().includes('GPU stall')) bad.push(`${m.type()}: ${m.text().slice(0, 300)}`); });
p.on('pageerror', (e) => bad.push(`error: ${e.message.slice(0, 300)}`));
p.on('requestfailed', (r) => bad.push(`failed: ${r.url()}`));
await p.goto(url);
// waitForFunction would need eval, which the policy forbids.
for (let i = 0; !(await p.evaluate(() => window.ready === true)); i++) { if (i > 300) throw new Error('the page did not start'); await p.waitForTimeout(300); }
for (const [chapter, wait] of [['flood', 2000], ['rewind', 2500], ['catch', 2500], ['proof', 2500], ['anywhere', 2000], ['build', 16000]]) {
  await p.evaluate(async (c) => { dryrun.playing(0); dryrun.touched = true; await dryrun.go(c); }, chapter);
  await p.waitForTimeout(wait);
  const text = await p.evaluate(() => document.querySelector('.body').innerText);
  if (text.length < 80 || /did not (load|download)|cannot run here|undefined|NaN/.test(text) || (chapter === 'build' && !/Ready\./.test(text))) bad.push(`${chapter}: ${text.slice(0, 200)}`);
  // An icon that lost its size to the policy would grow to the width of the panel.
  const big = await p.evaluate(() => [...document.querySelectorAll('.keys svg, button svg')].filter((e) => e.getBoundingClientRect().width > 40).length);
  if (big) bad.push(`${chapter}: ${big} icons are too big`);
  if (shots) await p.screenshot({ path: `${shots}/built-${chapter}.png` });
  console.log(`${chapter.padEnd(9)} ${text.length} characters`);
}
console.log(bad.length ? `PROBLEMS\n${bad.join('\n')}` : 'nothing blocked, no errors');
await browser.close();
process.exit(bad.length ? 1 : 0);
