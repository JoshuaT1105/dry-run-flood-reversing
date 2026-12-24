/**
 * Tests the backward run on the whole real valley, block by block, on 8 m cells.
 *   node tools/blocks.ts --out out/blocks.json [--side 4]
 * Splits the valley into blocks 640 m wide. For each one the whole 2016 storm is run twice more, with 10% more and 10%
 * less rain on it, and the change in damage is compared with what one backward run says, exact and with the limiter.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CURVES } from '../src/town/scene.ts';
import { readStorms } from '../src/town/storms.ts';
import { json } from './load.ts';
import { runNative } from './native.ts';
import { CACHE, keyOf, minutesOf, runner, town } from './plan.ts';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf('--' + k);
  return i < 0 ? d : process.argv[i + 1];
};
const WIDE = 640, LEAST = 8000; // block width in metres; smaller amounts of rain than this many m3 are left out
interface Ask { block: string; by: number; gradient: false | true | 'exact' }
interface Answer { J: number; price?: Record<string, number>; whole?: number }

const storm = readStorms(json('storms.json'))['2016'], { s, rows } = town(8, storm), rate = (a: number[]) => a.map((v) => v / 3.6e6);
const metres = (a: number[]) => rate(a).reduce((p, q) => p + q, 0) * 60, mA = metres(storm.a), mB = metres(storm.b);
const nameOf = (k: number) => `${Math.floor((((k % s.nx) + s.col0 + 0.5) * 8) / WIDE)},${Math.floor(((rows - Math.floor(k / s.nx) - s.row0 - 0.5) * 8) / WIDE)}`;
const water = (k: number) => (s.active[k] ? (s.grid.rainMap![k] * mA + s.grid.rainMapB![k] * mB) * 64 : 0);

const one = arg('one', '');
if (one) {
  const a = JSON.parse(readFileSync(one + '.ask', 'utf8')) as Ask, A = s.grid.rainMap!.slice(), B = s.grid.rainMapB!.slice();
  for (let k = 0; k < A.length; k++) if (nameOf(k) === a.block) { A[k] *= 1 + a.by; B[k] *= 1 + a.by; }
  const r = runNative({
    nx: s.nx, ny: s.ny, dx: 8, grid: { ...s.grid, rainMap: A, rainMapB: B }, rain: rate(storm.a), rainB: rate(storm.b), rainStep: 60,
    tEnd: minutesOf(storm) * 60, curves: CURVES, alpha: 0.7, gradient: a.gradient,
  });
  const o: Answer = { J: r.J };
  if (a.gradient) {
    o.price = {};
    o.whole = 0;
    for (let k = 0; k < A.length; k++) if (water(k)) { o.price[nameOf(k)] = (o.price[nameOf(k)] ?? 0) + r.maps.rain[k]; o.whole += r.maps.rain[k]; }
  }
  writeFileSync(one, JSON.stringify(o));
  process.exit(0);
}

const pool = runner(fileURLToPath(import.meta.url), Number(arg('side', '4')), 1);
const go = (block: string, by: number, gradient: Ask['gradient'] = false) => pool.run<Answer>({ block, by, gradient }, `${CACHE}${keyOf(['block', WIDE, block, by, gradient])}.block`);
const volume = new Map<string, number>();
for (let k = 0; k < s.active.length; k++) if (water(k)) volume.set(nameOf(k), (volume.get(nameOf(k)) ?? 0) + water(k));
const names = [...volume].filter(([, v]) => v > LEAST).map(([n]) => n);
const [limited, exact, base, ...runs] = await Promise.all([go('', 0, true), go('', 0, 'exact'), go('', 0), ...names.flatMap((n) => [go(n, 0.1), go(n, -0.1)])]);
const blocks = names.map((name, i) => {
  const v = volume.get(name)!;
  return { name, water: v, limited: limited.price![name] / v, exact: exact.price![name] / v, more: (runs[2 * i].J - base.J) / (0.1 * v), less: (base.J - runs[2 * i + 1].J) / (0.1 * v) };
});
const score = (of: 'limited' | 'exact') => {
  let miss = 0, all = 0, lean = 0;
  for (const b of blocks) { const real = (b.more + b.less) / 2; miss += Math.abs(b[of] - real) * b.water; all += Math.abs(real) * b.water; lean += (b[of] - real) * b.water; }
  return { off: miss / all, lean: lean / all };
};
const out = { wide: WIDE, count: blocks.length, limited: score('limited'), exact: score('exact'), blocks };
for (const b of blocks) console.log(`${b.name}: ${(b.water / 1000).toFixed(0)}k m3, map $${b.limited.toFixed(1)} per m3 (exact $${b.exact.toFixed(1)}), true $${b.less.toFixed(1)} to $${b.more.toFixed(1)}`);
console.log(`${out.count} blocks: with the limiter off by ${(100 * out.limited.off).toFixed(1)}%, leaning ${(100 * out.limited.lean).toFixed(1)}%; exact off by ${(100 * out.exact.off).toFixed(1)}%, leaning ${(100 * out.exact.lean).toFixed(1)}%`);
writeFileSync(arg('out', '/dev/null'), JSON.stringify(out, null, 1));
