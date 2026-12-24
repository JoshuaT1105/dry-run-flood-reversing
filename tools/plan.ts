/**
 * Chooses ponds one at a time.
 *   node tools/plan.ts --storm 2016 --res 8 --budget 80 --try 4 --out plan.json
 * Each round: run the flood and its exact backward run, price every remaining site from that one
 * run, build the few that look best per dollar, run the flood again for each, keep the winner.
 */
import { writeFileSync } from 'node:fs';
import { build, findSites, type Pond } from '../src/plan/ponds.ts';
import { buildScene, CURVES, setRain, type Scene } from '../src/town/scene.ts';
import { readStorms, type StormRecord } from '../src/town/storms.ts';
import { json, loadTown } from './load.ts';
import { price, record, roadsOf } from './sites.ts';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf('--' + k);
  return i < 0 ? d : process.argv[i + 1];
};

const lookup = (a: ArrayLike<number>, d: number) => {
  const x = Math.min(d / CURVES.step, a.length - 1.001), i = Math.floor(x);
  return a[i] + (a[i + 1] - a[i]) * (x - i);
};

/** Dollars of damage in every cell. */
export function damageMap(s: Scene, hMax: ArrayLike<number>): Float32Array {
  const w = s.grid.weight!, o = new Float32Array(s.nx * s.ny);
  for (let k = 0; k < o.length; k++)
    if (w[2 * k] || w[2 * k + 1]) o[k] = w[2 * k] * lookup(CURVES.home, hMax[k]) + w[2 * k + 1] * lookup(CURVES.business, hMax[k]);
  return o;
}

/** Dollars of new damage in cells that a plan makes worse: more than $2,000 and more than 5 cm deeper. */
export function harmed(s: Scene, before: ArrayLike<number>, after: ArrayLike<number>): number {
  const a = damageMap(s, before), b = damageMap(s, after);
  let sum = 0;
  for (let k = 0; k < a.length; k++) if (b[k] - a[k] > 2000 && after[k] - before[k] > 0.05) sum += b[k] - a[k];
  return sum;
}

export const overlaps = (a: Pick<Pond, 'pool' | 'dam'>, b: Pick<Pond, 'pool' | 'dam'>) => {
  const seen = new Set([...a.pool, ...a.dam]);
  return b.dam.some((k) => seen.has(k)) || b.pool.some((k) => seen.has(k));
};

export const brief = (p: Pond, s: Scene, rows: number) => {
  const c = p.cell % s.nx, r = Math.floor(p.cell / s.nx);
  return { x: (c + s.col0 + 0.5) * s.dx, y: (rows - r - s.row0 - 0.5) * s.dx, height: p.height, volume: p.volume, cda: p.cda, hectares: p.hectares, cost: p.cost };
};

export function town(res: 8 | 4, storm: StormRecord) {
  const t = loadTown(res), s = buildScene(t.layers, t.buildings, t.surfaces, t.mainStreet);
  setRain(s, t.layers.rows, storm);
  return { t, s, rows: t.layers.rows };
}

if (process.argv[1].endsWith('plan.ts')) {
  const storm = readStorms(json('storms.json'))[arg('storm', '2016')], res = Number(arg('res', '8')) as 8 | 4;
  const { s, rows } = town(res, storm), tries = Number(arg('try', '4')), budget = Number(arg('budget', '80')) * 1e6;
  let sites = findSites(s, roadsOf(s), s.drain);
  const picks: Pond[] = [], log: object[] = [], out = arg('out', '');
  let spent = 0, start = 0, base: Float32Array | null = null;
  console.log(`${sites.length} sites`);
  for (let round = 1; round <= Number(arg('rounds', '14')); round++) {
    const t0 = performance.now(), grid = build(s, s.grid, picks), r = record(s, storm, grid, sites, true);
    if (!base) { base = r.hMax; start = r.J; }
    const priced = price(s, sites, r).filter((p) => p.saves > 0 && spent + p.pond.cost <= budget);
    priced.sort((a, b) => b.saves / b.pond.cost - a.saves / a.pond.cost);
    // Best few, no two of which overlap much: different valleys, or clearly different sizes.
    const field: typeof priced = [];
    for (const p of priced) {
      if (field.length === tries) break;
      if (!field.some((q) => q.pond.cell === p.pond.cell || (overlaps(q.pond, p.pond) && Math.abs(q.pond.volume / p.pond.volume - 1) < 0.5))) field.push(p);
    }
    let best: { pond: Pond; saves: number; actual: number; worse: number } | null = null;
    for (const p of field) {
      const q = record(s, storm, build(s, s.grid, [...picks, p.pond]), [], false);
      const actual = r.J - q.J, worse = harmed(s, base, q.hMax);
      console.log(`    try ${p.pond.id} $${(p.pond.cost / 1e6).toFixed(1)}M ${(p.pond.volume / 1e3).toFixed(0)}k m3: predicted ${(p.saves / 1e6).toFixed(2)}, re-run ${(actual / 1e6).toFixed(2)}, makes worse ${(worse / 1e3).toFixed(0)}k`);
      log.push({ round, ...brief(p.pond, s, rows), predicted: p.saves, actual, worse });
      if (actual > 0 && worse < 50000 && (!best || actual / p.pond.cost > best.actual / best.pond.cost)) best = { ...p, actual, worse };
    }
    if (!best) { console.log('no site left that helps'); break; }
    picks.push(best.pond);
    spent += best.pond.cost;
    sites = sites.filter((q) => !overlaps(best.pond, q));
    const b = brief(best.pond, s, rows);
    console.log(`${round}. @${b.x},${b.y} ${b.height} m high ${(b.volume / 1000).toFixed(0)}k m3 $${(b.cost / 1e6).toFixed(1)}M: damage $${((r.J - best.actual) / 1e6).toFixed(2)}M of ${(start / 1e6).toFixed(2)}, spent $${(spent / 1e6).toFixed(1)}M  (${((performance.now() - t0) / 1000).toFixed(0)} s)`);
    if (out) writeFileSync(out, JSON.stringify({ storm: storm.id, res, start, picks: picks.map((p) => brief(p, s, rows)), log }, null, 1));
  }
}
