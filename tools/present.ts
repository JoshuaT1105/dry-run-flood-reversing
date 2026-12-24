/**
 * Checks a finished plan on the fine grid and writes what the app shows about it.
 *   node tools/present.ts --plan plan.json --res 4
 * The plan was searched on 8 m cells. Here every step of it, and every simpler way of spending the
 * same money, is built again on 4 m cells and the whole storm is re-run. Results are kept in .cache
 * so the job can be stopped and started.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build, findSites, pipeFor, siteAt, type Pond, type Site } from '../src/plan/ponds.ts';
import { damage } from '../src/town/damage.ts';
import { cellAt, CURVES, setRain, type Scene } from '../src/town/scene.ts';
import { readStorms } from '../src/town/storms.ts';
import { depthByte, filmOf } from './export.ts';
import { json } from './load.ts';
import { runNative } from './native.ts';
import { harmed, overlaps, town } from './plan.ts';
import { roadsOf } from './sites.ts';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf('--' + k);
  return i < 0 ? d : process.argv[i + 1];
};
const ROOT = fileURLToPath(new URL('../', import.meta.url)), CACHE = ROOT + '.cache/', DATA = ROOT + 'public/data/';
mkdirSync(CACHE, { recursive: true });

const res = Number(arg('res', '4')) as 4 | 8, storms = readStorms(json('storms.json'));
const { s, rows } = town(res, storms['2016']), roads = roadsOf(s);
/** The street in the middle of lower Main Street. */
const street = cellAt(s, rows, 3228, 3290);

interface Wish { x: number; y: number; height: number; cda: number; volume: number }
interface Result { usd: number; depth: number; hurt: Record<string, number>; worse: number; peak: string }

/** The same dam on this grid: the biggest stream within a cell or two of where it was found. */
function place(w: Wish, scene: Scene): Pond | null {
  const c = Math.floor(w.x / res) - scene.col0, r = rows - 1 - Math.floor(w.y / res) - scene.row0, R = Math.round(20 / res);
  const near: { k: number; a: number; d: number }[] = [];
  for (let j = -R; j <= R; j++)
    for (let i = -R; i <= R; i++) {
      const k = (r + j) * scene.nx + c + i;
      if (scene.active[k]) near.push({ k, a: scene.drain.area[k], d: Math.hypot(i, j) });
    }
  const most = Math.max(...near.map((q) => q.a));
  let best: { p: Pond; miss: number } | null = null;
  for (const q of near.filter((v) => v.a > 0.6 * most))
    for (const dh of [0, 0.5, -0.5, 1, -1]) {
      const site = siteAt(scene, scene.drain, q.k, w.height + dh, roads);
      if (!site) continue;
      const miss = Math.abs(Math.log(site.volume / w.volume)) + q.d * res * 0.004 + Math.abs(dh) * 0.05;
      if (!best || miss < best.miss) best = { p: { ...site, cda: w.cda }, miss };
    }
  return best?.p ?? null;
}

let baseMax: Float32Array | null = null;
/** Runs a storm with these ponds, or fetches the kept result. */
function flood(id: string, ponds: Pond[], label: string): Result {
  const key = createHash('sha1').update(JSON.stringify([res, 0.5, id, ponds.map((p) => [p.id, p.crest, +p.cda.toFixed(4)])])).digest('hex').slice(0, 12), file = CACHE + key;
  if (!existsSync(file + '.json')) {
    const storm = storms[id], t0 = performance.now(), rate = (a: number[]) => a.map((v) => v / 3.6e6);
    setRain(s, rows, storm);
    const r = runNative({
      nx: s.nx, ny: s.ny, dx: res, grid: build(s, s.grid, ponds), rain: rate(storm.a), rainB: rate(storm.b), rainStep: 60,
      tEnd: Math.min(storm.minutes, id === '2016' ? 145 : 200) * 60, curves: CURVES, alpha: 0.5, probes: [street],
    });
    const d = damage(s, r.hMax), hurt: Record<string, number> = {};
    d.share.forEach((v, i) => { if (v > 0.01) hurt[i] = Math.round(100 * v); });
    writeFileSync(file + '.max', Buffer.from(r.hMax.buffer, r.hMax.byteOffset, r.hMax.byteLength));
    writeFileSync(file + '.json', JSON.stringify({ usd: d.usd, depth: r.hMax[street], hurt }));
    console.log(`  ran ${label} in ${((performance.now() - t0) / 1000).toFixed(0)} s: $${(d.usd / 1e6).toFixed(2)}M, ${r.hMax[street].toFixed(2)} m on lower Main Street`);
  }
  const b = readFileSync(file + '.max'), hMax = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  if (id === '2016' && !ponds.length) baseMax = hMax;
  const kept = JSON.parse(readFileSync(file + '.json', 'utf8')) as Omit<Result, 'worse' | 'peak'>;
  return { ...kept, worse: id === '2016' && baseMax ? harmed(s, baseMax, hMax) : 0, peak: file + '.max' };
}

const xy = (k: number): [number, number] => [((k % s.nx) + s.col0 + 0.5) * res, (rows - Math.floor(k / s.nx) - s.row0 - 0.5) * res];
/** The two ends of a dam. */
function ends(p: Pond): [number, number][] {
  let pair: [number, number][] = [xy(p.dam[0]), xy(p.dam[0])], far = -1;
  for (const i of p.dam) for (const j of p.dam) { const a = xy(i), b = xy(j), d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (d > far) { far = d; pair = [a, b]; } }
  return pair.map((q) => q.map((v) => Math.round(v * 10) / 10) as [number, number]);
}
const cost = (l: Pond[]) => l.reduce((a, p) => a + p.cost, 0), storage = (l: Pond[]) => l.reduce((a, p) => a + p.volume, 0);

/** Goes down a list of sites and builds each one that still fits the ground and the money. */
function fill(order: Site[], budget: number, pipe: (q: Site) => number): Pond[] {
  const out: Pond[] = [];
  let left = budget;
  for (const q of order) {
    if (q.cost > left || out.some((p) => overlaps(p, q))) continue;
    out.push({ ...q, cda: pipe(q) });
    left -= q.cost;
    if (left < 6e5) break;
  }
  return out;
}

const found = JSON.parse(readFileSync(arg('plan', ''), 'utf8')) as { picks: Wish[] };
const ponds = found.picks.map((w) => place(w, s)).filter((p): p is Pond => p !== null);
console.log(`${ponds.length} of ${found.picks.length} dams placed on the ${res} m grid`);
ponds.forEach((p, i) => console.log(`  ${i + 1}. ${xy(p.cell)} ${p.height} m, ${(p.volume / 1000).toFixed(1)}k m3 (searched with ${(found.picks[i].volume / 1000).toFixed(1)}k), $${(p.cost / 1e6).toFixed(1)}M`));

const base = flood('2016', [], 'no dams'), steps = [{ n: 0, r: base }];
for (let n = 1; n <= ponds.length; n++) steps.push({ n, r: flood('2016', ponds.slice(0, n), `first ${n}`) });
steps.forEach(({ n, r }) => console.log(`  ${String(n).padStart(2)} dams $${(cost(ponds.slice(0, n)) / 1e6).toFixed(1)}M: damage $${(r.usd / 1e6).toFixed(2)}M, ${r.depth.toFixed(2)} m, new harm $${(r.worse / 1e3).toFixed(0)}k`));

const best = Math.min(Number(arg('best', String(ponds.length))), ponds.length), chosen = ponds.slice(0, best), money = cost(chosen);

// Simpler rules, with the same money, the same dams to choose from and the same pipe rule for all.
const sites = findSites(s, roads, s.drain).filter((q) => q.volume >= 1500), wet = new Float32Array(readFileSync(base.peak).buffer.slice(0));
const share = Number(arg('pipe', '0.2')), pipe = (q: Site) => pipeFor(q, share * q.hectares * 0.42);
let seed = 7;
const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const rules: { name: string; note: string; order: () => Site[] }[] = [
  { name: 'Biggest streams first', note: 'Dams where the most land drains through.', order: () => [...sites].sort((a, b) => b.hectares - a.hectares || b.volume - a.volume) },
  { name: 'Deepest water first', note: 'Dams where the flood map is deepest.', order: () => [...sites].sort((a, b) => wet[b.cell] - wet[a.cell] || b.volume - a.volume) },
  { name: 'Cheapest storage first', note: 'Dams that hold the most water per dollar.', order: () => [...sites].sort((a, b) => b.volume / b.cost - a.volume / a.cost) },
];
const others = rules.map((q) => {
  const l = fill(q.order(), money, pipe), r = flood('2016', l, q.name);
  return { name: q.name, note: `${q.note} ${l.length} dams.`, cost: cost(l), storage: storage(l), damage: r.usd, depth: r.depth };
});
const draws = Number(arg('random', '3')), lots = Array.from({ length: draws }, (_, i) => {
  const l = fill([...sites].map((q) => ({ q, v: rand() })).sort((a, b) => a.v - b.v).map((q) => q.q), money, pipe), r = flood('2016', l, `random ${i + 1}`);
  return { cost: cost(l), storage: storage(l), damage: r.usd, depth: r.depth };
});
const mean = (f: (q: (typeof lots)[number]) => number) => lots.reduce((a, q) => a + f(q), 0) / lots.length;
if (draws) others.push({ name: 'Scattered at random', note: `Average of ${draws} random draws from the same sites.`, cost: mean((q) => q.cost), storage: mean((q) => q.storage), damage: mean((q) => q.damage), depth: mean((q) => q.depth) });
others.forEach((o) => console.log(`  ${o.name.padEnd(24)} $${(o.cost / 1e6).toFixed(1)}M ${(o.storage / 1000).toFixed(0)}k m3: damage $${(o.damage / 1e6).toFixed(2)}M, ${o.depth.toFixed(2)} m`));

const b18 = flood('2018', [], '2018 without dams'), a18 = flood('2018', chosen, '2018 with the plan');

// Files for the app.
const pack = (file: string, name: string) => {
  const b = readFileSync(file), h = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  writeFileSync(DATA + name, gzipSync(Uint8Array.from(h, depthByte), { level: 9 }));
  return name;
};
const out = {
  grid: { cols: s.nx, rows: s.ny, res, x0: s.col0 * res, y1: 6144 - s.row0 * res }, sites: Number(arg('sites', '762')),
  ponds: ponds.map((p) => ({ x: xy(p.cell)[0], y: xy(p.cell)[1], height: p.height, crest: +p.crest.toFixed(2), volume: Math.round(p.volume), cost: Math.round(p.cost), cda: +p.cda.toFixed(3), hectares: Math.round(p.hectares), line: ends(p), cells: p.dam })),
  steps: steps.map(({ n, r }) => ({ count: n, cost: cost(ponds.slice(0, n)), storage: storage(ponds.slice(0, n)), damage: r.usd, depth: r.depth, hurt: r.hurt, peak: pack(r.peak, `peak-plan-${n}.gzb`) })),
  best, film: 'flood-plan.film', others,
  test: { storm: '2018', before: b18.usd, after: a18.usd, depthBefore: b18.depth, depthAfter: a18.depth },
};
writeFileSync(DATA + 'plans.json', JSON.stringify(out));
console.log(`2018: $${(b18.usd / 1e6).toFixed(2)}M without, $${(a18.usd / 1e6).toFixed(2)}M with; ${b18.depth.toFixed(2)} and ${a18.depth.toFixed(2)} m`);
if (!process.argv.includes('--no-film')) filmOf('2016', res, chosen, 'flood-plan.film');
