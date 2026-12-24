/**
 * Tests the price map patch by patch on pieces cut out of the real valley, on 4 m cells.
 *   node tools/windows.ts --out out/windows.json [--side 4]
 * Each piece is 91 x 91 cells (364 m), small enough to run in seconds. It is split into 7 x 7 patches. For every patch
 * the whole 2016 storm is run twice more, with 10% more and 10% less rain on it, and the change in damage is compared
 * with what the backward run says, once exact and once with the limiter (limitPrices() in reference.ts).
 * No stream water enters from outside a piece, so its damage is not the damage of the full model.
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
interface Piece { name: string; x: number; y: number; why: string }
interface Patch { water: number; more: number; less: number; exact: number; kept: number }
interface Result { damage: number; patches: Patch[] }
/** The middle of each piece in map metres: four places where the exact run failed or looked doubtful, and the four pieces, clear of each other, with the most building value at stake. */
const PIECES: Piece[] = [
  { name: 'Slope behind lower Main Street', x: 3270, y: 3400, why: 'the exact run failed here' },
  { name: 'Hudson Branch bend', x: 1604, y: 3680, why: 'the exact run failed here' },
  { name: 'North of the Tiber Branch', x: 2840, y: 3400, why: 'the exact run looked doubtful here' },
  { name: 'Lower Tiber Branch', x: 2800, y: 3240, why: 'the exact run looked doubtful here' },
  { name: 'Most value at stake, first', x: 3010, y: 3418, why: 'chosen by rule' },
  { name: 'Most value at stake, second', x: 2410, y: 3634, why: 'chosen by rule' },
  { name: 'Most value at stake, third', x: 3374, y: 3442, why: 'chosen by rule' },
  { name: 'Most value at stake, fourth', x: 2026, y: 3586, why: 'chosen by rule' },
];
const R = 45, N = 2 * R + 1, P = 7;

function test(piece: Piece): Result {
  const storm = readStorms(json('storms.json'))['2016'], { s, rows } = town(4, storm), rate = (a: number[]) => a.map((v) => v / 3.6e6);
  const c0 = Math.floor(piece.x / 4) - s.col0 - R, r0 = rows - 1 - Math.floor(piece.y / 4) - s.row0 - R;
  const cut = (a: ArrayLike<number>, w = 1) => {
    const o = new Float32Array(N * N * w);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) for (let e = 0; e < w; e++) o[(j * N + i) * w + e] = a[((r0 + j) * s.nx + c0 + i) * w + e];
    return o;
  };
  const outlet = Uint8Array.from(cut(s.grid.outlet)); // water leaves at the edge of the piece
  for (let i = 0; i < N; i++) for (const k of [i, (N - 1) * N + i, i * N, i * N + N - 1]) outlet[k] = 1;
  const A = cut(s.grid.rainMap!), B = cut(s.grid.rainMapB!);
  const grid = { z: cut(s.grid.z), n: cut(s.grid.n), f: cut(s.grid.f), outlet, weight: cut(s.grid.weight!, 2) };
  const patch = (k: number) => Math.floor(((k % N) * P) / N) + P * Math.floor((Math.floor(k / N) * P) / N);
  const go = (p: number, by: number, gradient: boolean | 'exact' = false) => runNative({
    nx: N, ny: N, dx: 4, rain: rate(storm.a), rainB: rate(storm.b), rainStep: 60, tEnd: minutesOf(storm) * 60, curves: CURVES, alpha: 0.5, gradient,
    grid: { ...grid, rainMap: A.map((v, k) => (patch(k) === p ? v * (1 + by) : v)), rainMapB: B.map((v, k) => (patch(k) === p ? v * (1 + by) : v)) },
  });
  const metres = (a: number[]) => rate(a).slice(0, minutesOf(storm)).reduce((p, q) => p + q, 0) * 60, mA = metres(storm.a), mB = metres(storm.b);
  const kept = go(-1, 0, true), exact = go(-1, 0, 'exact'), all = Array.from({ length: P * P }, (): Patch => ({ water: 0, more: 0, less: 0, exact: 0, kept: 0 }));
  for (let k = 0; k < N * N; k++) {
    if (outlet[k]) continue;
    const q = all[patch(k)];
    q.water += (A[k] * mA + B[k] * mB) * 16;
    q.exact += exact.maps.rain[k];
    q.kept += kept.maps.rain[k];
  }
  // $ per m3, leaving out patches with hardly any ground inside the valley
  return { damage: kept.J, patches: all.flatMap((q, p) => q.water < 50 ? [] : [{
    water: q.water, exact: q.exact / q.water, kept: q.kept / q.water,
    more: (go(p, 0.1).J - kept.J) / (0.1 * q.water), less: (kept.J - go(p, -0.1).J) / (0.1 * q.water),
  }]) };
}

const one = arg('one', '');
if (one) {
  writeFileSync(one, JSON.stringify(test(JSON.parse(readFileSync(one + '.ask', 'utf8')) as Piece)));
  process.exit(0);
}

const pool = runner(fileURLToPath(import.meta.url), Number(arg('side', '4')), 1);
const score = (list: Patch[], of: (q: Patch) => number) => {
  let miss = 0, all = 0, worst = 0;
  for (const q of list) {
    const real = (q.more + q.less) / 2;
    miss += Math.abs(of(q) - real) * q.water;
    all += Math.abs(real) * q.water;
    worst = Math.max(worst, Math.abs(of(q) - real));
  }
  return { miss: miss / all, worst };
};
const out = await Promise.all(PIECES.map(async (p) => {
  const r = await pool.run<Result>(p, `${CACHE}${keyOf(['window', p.name, p.x, p.y, R, P])}.window`), kept = score(r.patches, (q) => q.kept), exact = score(r.patches, (q) => q.exact);
  return { ...p, ...r, kept, exact };
}));
for (const q of out)
  console.log(`${q.name} (${q.why}): ${q.patches.length} patches, damage $${q.damage.toFixed(0)}; with the limiter, off by ${(100 * q.kept.miss).toFixed(0)}% of the price, at worst $${q.kept.worst.toFixed(1)} per m3; exact, ${(100 * q.exact.miss).toFixed(0)}% and $${q.exact.worst.toFixed(1)}`);
const every = out.flatMap((q) => q.patches), k = score(every, (q) => q.kept), e = score(every, (q) => q.exact);
console.log(`all ${every.length} patches: with the limiter ${(100 * k.miss).toFixed(1)}%, exact ${(100 * e.miss).toFixed(1)}%`);
writeFileSync(arg('out', '/dev/null'), JSON.stringify({ patches: every.length, kept: k, exact: e, pieces: out }, null, 1));
