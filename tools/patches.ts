/**
 * Tests the price map where the visitor sees it: on the real valley, on 4 m cells.
 *   node tools/patches.ts --out out/patches.json [--side 3] [--threads 1]
 * Puts a little more and a little less rain on one patch of ground, runs the whole 2016 storm again,
 * and compares the change in damage with what the price map says. Needs the map: run export.ts back first.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { harmOfByte } from '../src/app/scales.ts';
import { CURVES } from '../src/town/scene.ts';
import { readStorms } from '../src/town/storms.ts';
import { json } from './load.ts';
import { runNative } from './native.ts';
import { CACHE, keyOf, minutesOf, runner, town } from './plan.ts';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf('--' + k);
  return i < 0 ? d : process.argv[i + 1];
};
interface Patch { name: string; box: [number, number, number, number]; share: number }
/** West, south, east and north in map metres, and by how much the rain there is changed. */
const PATCHES: Patch[] = [
  { name: 'Hillside north of the Hudson Branch', box: [1824, 3808, 1984, 4000], share: 0.1 },
  { name: 'Hillside above US 29', box: [928, 3808, 1056, 3968], share: 0.1 },
  { name: 'Hillside on the upper Tiber Branch', box: [1056, 3168, 1248, 3360], share: 0.1 },
  { name: 'The whole valley', box: [-1e9, -1e9, 1e9, 1e9], share: 0.003 },
];
const storm = readStorms(json('storms.json'))['2016'], { s, rows } = town(4, storm), rate = (a: number[]) => a.map((v) => v / 3.6e6);
/** Cells of a patch. */
const inside = (p: Patch) => {
  const l: number[] = [];
  for (let k = 0; k < s.active.length; k++) {
    const x = ((k % s.nx) + s.col0 + 0.5) * 4, y = (rows - Math.floor(k / s.nx) - s.row0 - 0.5) * 4;
    if (s.active[k] && x > p.box[0] && x < p.box[2] && y > p.box[1] && y < p.box[3]) l.push(k);
  }
  return l;
};

const one = arg('one', '');
if (one) {
  // Child: one full flood with the rain changed on a patch.
  const a = JSON.parse(readFileSync(one + '.ask', 'utf8')) as { patch: Patch; by: number }, A = s.grid.rainMap!.slice(), B = s.grid.rainMapB!.slice();
  for (const k of inside(a.patch)) { A[k] *= 1 + a.by; B[k] *= 1 + a.by; }
  const r = runNative({
    nx: s.nx, ny: s.ny, dx: 4, grid: { ...s.grid, rainMap: A, rainMapB: B }, rain: rate(storm.a), rainB: rate(storm.b), rainStep: 60,
    tEnd: minutesOf(storm) * 60, curves: CURVES, alpha: 0.5,
  });
  writeFileSync(one, JSON.stringify({ J: r.J }));
  process.exit(0);
}

const pool = runner(fileURLToPath(import.meta.url), Number(arg('side', '3')), Number(arg('threads', '1')));
const map = gunzipSync(readFileSync(fileURLToPath(new URL('../public/data/bucket-2016.gzb', import.meta.url))));
const metres = (a: number[]) => rate(a).reduce((p, q) => p + q, 0) * 60, mA = metres(storm.a), mB = metres(storm.b);
const go = async (patch: Patch, by: number) => (await pool.run<{ J: number }>({ patch, by }, `${CACHE}${keyOf(['patch', patch, by])}.patch`)).J;
const base = go(PATCHES[0], 0);
const out = await Promise.all(PATCHES.map(async (p) => {
  const [J, up, down] = await Promise.all([base, go(p, p.share), go(p, -p.share)]), cells = inside(p);
  let extra = 0, says = 0;
  for (const k of cells) {
    const v = (s.grid.rainMap![k] * mA + s.grid.rainMapB![k] * mB) * 16 * p.share;
    extra += v;
    says += v * harmOfByte(map[k]);
  }
  console.log(`${p.name}: ${cells.length * 16} m2, ${extra.toFixed(0)} m3; the map says $${says.toFixed(0)}, more rain $${(up - J).toFixed(0)}, less rain $${(down - J).toFixed(0)}`);
  return { name: p.name, share: p.share, hectares: (cells.length * 16) / 1e4, extra, says, more: up - J, less: J - down };
}));
writeFileSync(arg('out', '/dev/null'), JSON.stringify(out, null, 1));
