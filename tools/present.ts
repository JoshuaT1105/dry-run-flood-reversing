/**
 * Checks a finished plan with shorter time steps and writes what the app shows about it.
 *   node tools/present.ts --plan plan.json [--res 4] [--side 2] [--threads 2] [--no-film]
 * Every step of the plan, and every simpler way of spending the same money, is built again and the whole
 * storm is re-run. A plan searched on 8 m cells is first moved to the 4 m ground. Finished runs are kept in
 * .cache under a name made from the model, the maps and the dams, so the job can be stopped and started.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build, siteAt, type Pond } from '../src/plan/ponds.ts';
import { damage } from '../src/town/damage.ts';
import { cellAt, CURVES, setRain } from '../src/town/scene.ts';
import { readStorms } from '../src/town/storms.ts';
import { depthByte, filmOf } from './export.ts';
import { json } from './load.ts';
import { runNative } from './native.ts';
import { CACHE, harmed, keyOf, MAX_HARM, minutesOf, overlaps, place, planKey, runner, town, type Wish } from './plan.ts';
import { roadsOf } from './sites.ts';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf('--' + k);
  return i < 0 ? d : process.argv[i + 1];
};
const DATA = fileURLToPath(new URL('../public/data/', import.meta.url));
interface Plan { res: 4 | 8; picks: Wish[]; rules: { name: string; note: string; picks: Wish[]; half?: Wish[] }[]; places: number; dams: number; floods: number; backs: number }
/** One run: a storm and dams in the order they are built, as found by the search. */
interface Ask { id: string; res: 4 | 8; from: 4 | 8; picks: Wish[] }
interface Kept { usd: number; depth: number; hurt: Record<string, number> }

const one = arg('one', ''), ask = one ? (JSON.parse(readFileSync(one + '.ask', 'utf8')) as Ask) : null;
const res = ask?.res ?? (Number(arg('res', '4')) as 4 | 8), storms = readStorms(json('storms.json'));
const { s, rows } = town(res, storms['2016']), roads = roadsOf(s);
/** The street in the middle of lower Main Street. */
const street = cellAt(s, rows, 3228, 3290);

const plan = ask ? null : (JSON.parse(readFileSync(arg('plan', ''), 'utf8')) as Plan), from = ask?.from ?? plan!.res;
/** A dam on this grid, clear of the others: the very same one if it was found on this grid, else the nearest like it. */
function put(w: Wish, others: Pond[]): Pond | null {
  if (from !== res) return place(w, s, rows, roads, others);
  const [k, h] = w.id.split(':').map(Number), q = siteAt(s, s.drain, k, h, roads);
  return q && !others.some((p) => overlaps(p, q)) ? { ...q, cda: w.cda } : null;
}
/** The same dams on this grid, built in order. */
function dams(l: Wish[]): Pond[] {
  const out: Pond[] = [];
  for (const w of l) {
    const p = put(w, out);
    if (!p) throw new Error(`the dam at ${Math.round(w.x)}, ${Math.round(w.y)} does not fit the ${res} m ground`);
    out.push(p);
  }
  return out;
}

if (ask) {
  // Child: one full flood.
  const storm = storms[ask.id], rate = (a: number[]) => a.map((v) => v / 3.6e6);
  setRain(s, rows, storm);
  const r = runNative({
    nx: s.nx, ny: s.ny, dx: res, grid: build(s, s.grid, dams(ask.picks)), rain: rate(storm.a), rainB: rate(storm.b), rainStep: 60,
    tEnd: minutesOf(storm) * 60, curves: CURVES, alpha: 0.5, probes: [street],
  });
  const d = damage(s, r.hMax), hurt: Record<string, number> = {};
  d.share.forEach((v, i) => { if (v > 0.01) hurt[i] = Math.round(100 * v); });
  writeFileSync(one + '.max', Buffer.from(r.hMax.buffer, r.hMax.byteOffset, r.hMax.byteLength));
  writeFileSync(one, JSON.stringify({ usd: d.usd, depth: r.hMax[street], hurt } satisfies Kept));
  process.exit(0);
}

const pool = runner(fileURLToPath(import.meta.url), Number(arg('side', '2')), Number(arg('threads', '2')));
const wet = (f: string) => { const b = readFileSync(f + '.max'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
interface Result extends Kept { worse: number; file: string }
/** Runs a storm with these dams, or fetches the kept result. */
async function flood(id: string, picks: Wish[], label: string, bare?: Result): Promise<Result> {
  const file = `${CACHE}${keyOf(['present', id, res, ...(from === res ? ['same'] : []), picks.map((w) => [w.x, w.y, w.height, +w.volume.toFixed(1), +w.cda.toFixed(4)])])}.r${res}`;
  const r = await pool.run<Kept>({ id, res, from, picks } satisfies Ask, file), worse = bare ? harmed(s, wet(bare.file), wet(file)) : 0;
  console.log(`  ${label.padEnd(34)} damage $${(r.usd / 1e6).toFixed(2)}M, ${r.depth.toFixed(2)} m on lower Main Street, new harm $${(worse / 1000).toFixed(0)}k`);
  return { ...r, worse, file };
}

const xy = (k: number): [number, number] => [((k % s.nx) + s.col0 + 0.5) * res, (rows - Math.floor(k / s.nx) - s.row0 - 0.5) * res];
/** The two ends of a dam. */
function ends(p: Pond): [number, number][] {
  let pair: [number, number][] = [xy(p.dam[0]), xy(p.dam[0])], far = -1;
  for (const i of p.dam) for (const j of p.dam) { const a = xy(i), b = xy(j), d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (d > far) { far = d; pair = [a, b]; } }
  return pair.map((q) => q.map((v) => Math.round(v * 10) / 10) as [number, number]);
}
const cost = (l: Pond[]) => l.reduce((a, p) => a + p.cost, 0), storage = (l: Pond[]) => l.reduce((a, p) => a + p.volume, 0);

const picks = plan!.picks, ponds = dams(picks), money = cost(ponds);
ponds.forEach((p, i) => console.log(`  ${i + 1}. ${xy(p.cell).map(Math.round)} ${p.height} m high, ${(p.volume / 1000).toFixed(1)}k m3 (searched with ${(picks[i].volume / 1000).toFixed(1)}k), ${p.hectares.toFixed(0)} ha, $${(p.cost / 1e6).toFixed(1)}M (searched with $${(picks[i].cost / 1e6).toFixed(1)}M)`));
// A rule's dams that do not fit the finer ground beside each other are left out, and said so.
const rules = plan!.rules.map((q) => {
  const l: Wish[] = [], built: Pond[] = [];
  for (const w of q.picks) {
    const p = put(w, built);
    if (p) { built.push(p); l.push(w); } else console.log(`  ${q.name}: a dam at ${Math.round(w.x)}, ${Math.round(w.y)} does not fit beside the others`);
  }
  return { ...q, picks: l, built };
});

const base = await flood('2016', [], 'no dams'), base18 = await flood('2018', [], '2018, no dams');
const [steps, others, test] = await Promise.all([
  Promise.all(picks.map((_, i) => flood('2016', picks.slice(0, i + 1), `first ${i + 1}, $${(cost(ponds.slice(0, i + 1)) / 1e6).toFixed(1)}M`, base))),
  Promise.all(rules.map(async (q) => ({ ...q, r: await flood('2016', q.picks, `${q.name}, $${(cost(q.built) / 1e6).toFixed(1)}M`, base) }))),
  flood('2018', picks, '2018, all dams', base18),
]);
// The best of the simpler rules at every smaller budget too: the same rule with less money stops earlier in its list.
const best = others.filter((q) => !q.name.startsWith('Random') && q.r.worse <= MAX_HARM).sort((a, b) => a.r.usd - b.r.usd)[0];
const path = await Promise.all(best.picks.map((_, i) => flood('2016', best.picks.slice(0, i + 1), `${best.name}, first ${i + 1}, $${(cost(best.built.slice(0, i + 1)) / 1e6).toFixed(1)}M`, base)));
const half = best.half && dams(best.half), part = half && (await flood('2016', best.half!, `${best.name}, half the money`, base));
const last = steps.at(-1)!;
if (last.worse > MAX_HARM) { console.log(`STOPPED: on ${res} m cells the plan does $${(last.worse / 1000).toFixed(0)}k of new harm, over the limit of $${MAX_HARM / 1000}k. Nothing was written.`); process.exit(1); }
// How deep the water runs over each crest at worst. A few millimetres are only the rain that falls on the dam.
const crest16 = wet(last.file), crest18 = wet(test.file), over = ponds.map((p) => ({ 2016: +Math.max(...p.dam.map((k) => crest16[k])).toFixed(2), 2018: +Math.max(...p.dam.map((k) => crest18[k])).toFixed(2) }));
over.forEach((o, i) => console.log(`  dam ${i + 1}: water over the crest ${o[2016]} m in 2016, ${o[2018]} m in 2018`));
if (test.worse > MAX_HARM) console.log(`NOTE: in the 2018 storm the plan does $${(test.worse / 1000).toFixed(0)}k of new harm`);

const line = (name: string, note: string, l: { built: Pond[]; r: Result }[]) => {
  const mean = (f: (q: (typeof l)[number]) => number) => l.reduce((a, q) => a + f(q), 0) / l.length;
  return { name, note, count: Math.round(mean((q) => q.built.length)), cost: mean((q) => cost(q.built)), storage: mean((q) => storage(q.built)), damage: mean((q) => q.r.usd), depth: mean((q) => q.r.depth), worse: mean((q) => q.r.worse) };
};
const lots = others.filter((q) => q.name.startsWith('Random')), named = others.filter((q) => !q.name.startsWith('Random'));
const compared = [...named.map((q) => line(q.name, q.note, [q])), ...(lots.length ? [line('Scattered at random', `Average of ${lots.length} random draws from the same places.`, lots)] : [])];

// The same dams on the 8 m ground of the live model in the browser, as far as they fit there.
const T8 = town(8, storms['2016']), roads8 = roadsOf(T8.s), coarse: Pond[] = [];
for (const [i, w] of picks.entries()) {
  // Near a meeting of streams it could land on the bigger one. Then the land draining to it gives it away.
  const p = place(w, T8.s, T8.rows, roads8, coarse);
  if (p && Math.abs(Math.log(p.hectares / ponds[i].hectares)) < 0.5) coarse.push(p);
  else console.log(`  the dam at ${Math.round(w.x)}, ${Math.round(w.y)} does not fit the live model's 8 m ground`);
}

// Files for the app.
const pack = (file: string, name: string) => { writeFileSync(DATA + name, gzipSync(Uint8Array.from(wet(file), depthByte), { level: 9 })); return name; };
const facts = JSON.parse(readFileSync(DATA + 'bucket-2016.json', 'utf8')) as { soak?: object; volume: number };
const out = {
  key: planKey(picks),
  grid: { cols: s.nx, rows: s.ny, res, x0: s.col0 * res, y1: 6144 - s.row0 * res },
  dams: plan!.dams, places: plan!.places, floods: plan!.floods, backs: plan!.backs,
  ponds: ponds.map((p, i) => ({ x: xy(p.cell)[0], y: xy(p.cell)[1], height: p.height, crest: +p.crest.toFixed(2), volume: Math.round(p.volume), cost: Math.round(p.cost), cda: +p.cda.toFixed(3), hectares: Math.round(p.hectares), line: ends(p), cells: p.dam, over: over[i] })),
  steps: [base, ...steps].map((r, n) => ({ count: n, cost: cost(ponds.slice(0, n)), storage: storage(ponds.slice(0, n)), damage: r.usd, depth: r.depth, worse: r.worse, hurt: r.hurt, peak: pack(r.file, `peak-plan-${n}.gzb`) })),
  best: ponds.length, film: 'flood-plan.film', others: compared,
  rival: { name: best.name, half: half && part ? { count: half.length, cost: cost(half), damage: part.usd } : null, steps: [base, ...path].map((r, n) => ({ count: n, cost: cost(best.built.slice(0, n)), damage: r.usd })) },
  live: coarse.map((p) => [((p.cell % T8.s.nx) + T8.s.col0 + 0.5) * 8, (T8.rows - Math.floor(p.cell / T8.s.nx) - T8.s.row0 - 0.5) * 8, p.height, +p.cda.toFixed(2)]),
  soak: facts.soak ?? null, rain: Math.round(facts.volume),
  test: { storm: '2018', before: base18.usd, after: test.usd, depthBefore: base18.depth, depthAfter: test.depth, worse: test.worse },
};
writeFileSync(DATA + 'plans.json', JSON.stringify(out));
const old = readdirSync(DATA).filter((f) => { const n = /^peak-plan-(\d+)\.gzb$/.exec(f); return n && Number(n[1]) > ponds.length; });
if (old.length) console.log(`left over from a longer plan and no longer used: ${old.join(', ')}`);

console.log(`\n$${(money / 1e6).toFixed(1)}M for ${ponds.length} dams: 2016 $${(base.usd / 1e6).toFixed(2)}M to $${(last.usd / 1e6).toFixed(2)}M, 2018 $${(base18.usd / 1e6).toFixed(2)}M to $${(test.usd / 1e6).toFixed(2)}M`);
compared.forEach((o) => console.log(`  ${o.name.padEnd(24)} ${o.count} dams $${(o.cost / 1e6).toFixed(1)}M ${(o.storage / 1000).toFixed(0)}k m3: $${(o.damage / 1e6).toFixed(2)}M, new harm $${(o.worse / 1000).toFixed(0)}k`));
if (!process.argv.includes('--no-film')) { process.env.OMP_NUM_THREADS = arg('all', '4'); filmOf('2016', res, ponds, 'flood-plan.film'); }
if (!existsSync(DATA + 'flood-plan.film')) console.log('WARNING: no film of the plan yet');
