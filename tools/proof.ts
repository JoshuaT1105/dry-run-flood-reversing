/**
 * Collects every check the Proof chapter shows into public/data/proof.json. Nothing is typed in by hand.
 *   node tools/validate.ts --storm 2016 --res 4 --dump out/v16 && node tools/validate.ts --storm 2018 --res 4 --dump out/v18
 *   node tests/browser/run.mjs > out/gpu.txt
 *   node tools/blocks.ts --res 4 --out out/blocks4.json
 *   node tools/blocks.ts --res 8 --out out/blocks8.json
 *   node tools/proof.ts --v16 out/v16 --v18 out/v18 --gpu out/gpu.txt --blocks4 out/blocks4.json --blocks8 out/blocks8.json
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { gradient, run } from '../src/solver/reference.ts';
import { DEPTHS_2016, HUDSON_GAUGE } from '../src/town/records.ts';
import { harmOfByte } from '../src/app/scales.ts';
import { readStorms } from '../src/town/storms.ts';
import { rng, town as testTown } from '../tests/scenes.ts';
import { json } from './load.ts';
import { town } from './plan.ts';
import { record } from './sites.ts';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf('--' + k);
  return i < 0 ? d : process.argv[i + 1];
};
interface Dump { J: number; flows: { name: string; model: number; seen: number | null; at: number }[]; depths: { place: string; model: number; seen: number; note: string }[]; gauge: { ft: number; at: number; over: number | null } }
const read = (dir: string) => JSON.parse(readFileSync(`${dir}/meta.json`, 'utf8')) as Dump;
const storms = readStorms(json('storms.json')), v = { 2016: read(arg('v16', '')), 2018: read(arg('v18', '')) };
const clock = (id: string, sec: number) => {
  const m = Math.round(storms[id].startMinute + sec / 60), h = Math.floor(m / 60) % 24;
  return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};

const flows = ([2016, 2018] as const).flatMap((year) => v[year].flows.filter((f) => f.seen).map((f) => ({ name: f.name, year, model: f.model, seen: f.seen! })));
const depths = v[2016].depths.map(({ place, model, seen, note }) => ({ place, model, seen, note }));
const timing = [
  { what: 'Hudson Branch gauge, highest level 2016, ft', model: v[2016].gauge.ft.toFixed(1), seen: HUDSON_GAUGE.peakFt2016.toFixed(1) },
  { what: 'Hudson Branch gauge, highest level 2018, ft', model: v[2018].gauge.ft.toFixed(1), seen: HUDSON_GAUGE.peakFt2018.toFixed(1) },
  { what: 'Time of that level in 2018', model: clock('2018', v[2018].gauge.at), seen: '5:53 pm' },
];

// Extra water in single cells, small town, double precision: backward run against re-running.
const { t, storm, dmg } = testTown(), g = gradient(t, storm, dmg), m = t.nx * t.ny, r = rng(3);
let worst = 0, checked = 0;
for (let c = 0; c < 200 && checked < 12; c++) {
  const k = Math.floor(r() * m);
  if (Math.abs(g.grad.source[k]) < 1e6) continue;
  const e = 1e-9, f = (s: number) => { const src = new Float64Array(m); src[k] = s; return run(t, storm, dmg, false, undefined, undefined, src).J; };
  worst = Math.max(worst, Math.abs((f(e) - f(-e)) / (2 * e) / g.grad.source[k] - 1));
  checked++;
}
const d = Float64Array.from({ length: m }, () => r() / 3.6e6), gd = d.reduce((s, q, k) => s + q * g.grad.source[k], 0);
const miss = [2.5e-2, 1.25e-2].map((e) => Math.abs(run(t, storm, dmg, false, undefined, undefined, d.map((q) => q * e)).J - g.J - e * gd)), rate = Math.log2(miss[0] / miss[1]);
console.log(`single cells: worst ${(100 * worst).toFixed(4)}% of ${checked}; Taylor rate ${rate.toFixed(2)}`);

// The price map of the real valley against more and less rain on every block of it, from tools/blocks.ts. And the same storm on 8 m cells.
interface Blocks { wide: number; limited: { off: number; lean: number }; blocks: { name: string; water: number; limited: number; more: number; less: number }[] }
const fine = JSON.parse(readFileSync(arg('blocks4', ''), 'utf8')) as Blocks, rough = JSON.parse(readFileSync(arg('blocks8', ''), 'utf8')) as Blocks, cent = (v: number) => +v.toFixed(2);
const s16 = storms['2016'], T = town(8, s16), coarse = record(T.s, s16, T.s.grid, [], false).J;

// Where the costly rain falls: distances from the middle of lower Main Street, over all the land of the 4 m price map.
const DATA = new URL('../public/data/', import.meta.url), MILE = 1609;
const map = gunzipSync(readFileSync(new URL('bucket-2016.gzb', DATA))), F = JSON.parse(readFileSync(new URL('bucket-2016.json', DATA), 'utf8')) as { cols: number; x0: number; y1: number; res: number }, inside = town(4, s16).s.active;
const land = Array.from(map, (b, k) => ({ b, far: Math.hypot(F.x0 + ((k % F.cols) + 0.5) * F.res - 3228, F.y1 - (Math.floor(k / F.cols) + 0.5) * F.res - 3290) })).filter((_, k) => inside[k]);
const top = [...land].sort((p, q) => q.b - p.b).slice(0, Math.round(land.length / 10)), beyond = (l: typeof land) => l.filter((q) => q.far > MILE).length / l.length;
const mean = (from: number, to: number) => { const l = land.filter((q) => q.far >= from && q.far < to); return l.reduce((a, q) => a + harmOfByte(q.b), 0) / l.length; };
const where = { top: +beyond(top).toFixed(3), all: +beyond(land).toFixed(3), near: +mean(0, 400).toFixed(2), far: +mean(2000, 3000).toFixed(2) };
console.log('where the costly rain falls', where);

const gpu = JSON.parse(readFileSync(arg('gpu', ''), 'utf8').replace(/^[^{]*/, '').replace(/}[^}]*$/, '}')) as { peak: { rel: number }; source: { rel: number } };
const pct = (q: number) => (100 * q < 0.01 ? 'under 0.01%' : `${(100 * q).toFixed(100 * q < 0.1 ? 3 : 2)}%`);
const tests = [
  { name: `Price of water in ${checked} single cells of a test town, backward run against re-running the flood: worst difference`, result: pct(worst) },
  { name: 'Halve the change, and the leftover error should fall 4 times: it falls', result: `${(2 ** rate).toFixed(1)} times` },
  { name: 'Water depths on a test town, browser version against slow double-precision code: difference', result: pct(gpu.peak.rel) },
  { name: 'Water prices on a test town, browser version against slow double-precision code: difference', result: pct(gpu.source.rel) },
];

const off = (f: { model: number; seen: number }) => f.model / f.seen - 1, by = flows.filter((f) => f.year === 2018), low = by.filter((f) => off(f) < -0.25).length;
const err = depths.reduce((a, q) => a + Math.abs(q.model - q.seen), 0) / depths.length, bias = depths.reduce((a, q) => a + q.model - q.seen, 0) / depths.length;
// The four addresses at the bottom of the street, where the water was deepest.
const foot = depths.filter((q) => DEPTHS_2016.some((r) => r.place === q.place && r.x > 3200)), deep = foot.reduce((a, q) => a + q.model - q.seen, 0) / foot.length;
const list = by.map((f) => `${f.name} ${Math.abs(Math.round(100 * off(f)))}% ${off(f) < 0 ? 'low' : 'high'}`).join(', ');
const out = {
  flows, depths, timing, tests, totals: { fine: v[2016].J / 1e6, coarse: coarse / 1e6 },
  where,
  blocks: {
    wide: fine.wide, off: fine.limited.off, lean: fine.limited.lean, coarse: rough.limited.off,
    list: fine.blocks.map((b) => ({ name: b.name, water: Math.round(b.water), says: cent(b.limited), more: cent(b.more), less: cent(b.less) })).sort((p, q) => q.says - p.says),
  },
  verdict2018: `At the Hudson gauge the highest water comes at ${timing[2].model} in the model and at ${timing[2].seen} in the record. But the model carries ${low === by.length ? 'too little water on every branch' : low ? `too little water on ${low} of ${by.length} branches` : 'flows inside the uncertainty of the records'}: ${list}.`,
  verdictDepths: `On average the model is ${err.toFixed(1)} m off at these doors, and ${Math.abs(bias) < 0.05 ? 'neither high nor low overall' : `${Math.abs(bias).toFixed(1)} m too ${bias > 0 ? 'deep' : 'shallow'} overall`}. On the lower street, where the water was deepest, it is about ${Math.abs(deep).toFixed(1)} m too ${deep > 0 ? 'deep' : 'shallow'}. Nine of the ten records are measured from shop floors, the model from the street outside.`,
};
writeFileSync(fileURLToPath(new URL('proof.json', DATA)), JSON.stringify(out, null, 1));
console.log(out.verdict2018, '\n' + out.verdictDepths);
