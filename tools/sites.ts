/**
 * Checks the shortcut behind the planner: one backward run prices every pond site.
 *   node tools/sites.ts --storm 2016 --check 12
 * Prints how many sites the terrain allows, the best by estimated saving per dollar, and, for a
 * spread of them, the saving found by actually building the pond and running the flood again.
 */
import { writeFileSync } from 'node:fs';
import { build, estimate, findSites, PIPE_SHARES, pipeFor, route, type Pond, type Site } from '../src/plan/ponds.ts';
import { buildScene, CURVES, setRain, type Scene } from '../src/town/scene.ts';
import { readStorms, type StormRecord } from '../src/town/storms.ts';
import { json, loadTown } from './load.ts';
import { faceCode, runNative, type NativeResult } from './native.ts';
import { minutesOf } from './plan.ts';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf('--' + k);
  return i < 0 ? d : process.argv[i + 1];
};

export const roadsOf = (s: Scene) => Uint8Array.from(s.surface, (v) => (v === 3 ? 1 : 0));

/** Flood run with the harm and the flow recorded at every site. */
export function record(s: Scene, storm: StormRecord, grid: Scene['grid'], sites: Site[], gradient: boolean, scale = 1): NativeResult {
  const k = scale / 3.6e6;
  const cells = [...new Set(sites.map((q) => q.cell))];
  return runNative({
    nx: s.nx, ny: s.ny, dx: s.dx, grid, rain: storm.a.map((v) => v * k), rainB: storm.b.map((v) => v * k), rainStep: 60,
    tEnd: minutesOf(storm) * 60, curves: CURVES, gradient, alpha: 0.7, probes: cells,
    sections: sites.map((q) => q.faces.map(([a, b]) => {
      const lo = Math.min(a, b), hi = Math.max(a, b);
      return faceCode(lo, hi - lo === 1 ? 'x' : 'y', a > b);
    })),
  });
}

/** Best pipe for each site and the saving it should bring, from one recorded backward run. */
export function price(s: Scene, sites: Site[], r: NativeResult): { pond: Pond; saves: number }[] {
  const cells = [...new Set(sites.map((q) => q.cell))], at = new Map(cells.map((c, i) => [c, i]));
  const dts = Array.from(r.dts, (d) => d * 64), m2 = s.dx * s.dx;
  return sites.map((site, i) => {
    const inflow = r.series.map((e) => e[1 + cells.length + i]), peak = Math.max(...inflow);
    const p = at.get(site.cell)!, harm = r.harm.map((h) => h[p] / m2), depth = r.series.map((e) => e[1 + p]);
    let best = { pond: { ...site, cda: 0 } as Pond, saves: -Infinity };
    for (const share of PIPE_SHARES) {
      const cda = pipeFor(site, share * peak), saves = estimate(route(site, cda, inflow, depth, dts), harm, dts);
      if (saves > best.saves) best = { pond: { ...site, cda }, saves };
    }
    return best;
  });
}

if (process.argv[1].endsWith('sites.ts')) {
  const res = Number(arg('res', '8')) as 8 | 4, storm = readStorms(json('storms.json'))[arg('storm', '2016')];
  const t = loadTown(res), s = buildScene(t.layers, t.buildings, t.surfaces, t.mainStreet);
  setRain(s, t.layers.rows, storm);
  let t0 = performance.now();
  const sites = findSites(s, roadsOf(s), s.drain);
  console.log(`${sites.length} workable dams at ${new Set(sites.map((q) => q.cell)).size} places, found in ${(performance.now() - t0).toFixed(0)} ms`);
  t0 = performance.now();
  const r = record(s, storm, s.grid, sites, true);
  console.log(`backward run ${((performance.now() - t0) / 1000).toFixed(0)} s, damage $${(r.J / 1e6).toFixed(2)}M`);
  if (arg('dump', '')) {
    const cells = [...new Set(sites.map((q) => q.cell))];
    writeFileSync(arg('dump', ''), JSON.stringify({ dts: [...r.dts], cells, series: r.series, harm: r.harm.map((h) => [...h]) }));
  }
  t0 = performance.now();
  const priced = price(s, sites, r).sort((a, b) => b.saves / b.pond.cost - a.saves / a.pond.cost);
  console.log(`priced in ${(performance.now() - t0).toFixed(0)} ms`);
  const show = (p: { pond: Pond; saves: number }) => {
    const c = p.pond.cell, x = ((c % s.nx) + s.col0) * res, y = (t.layers.rows - Math.floor(c / s.nx) - s.row0) * res;
    return `@${x},${y} ${p.pond.height} m high, ${(p.pond.volume / 1000).toFixed(1)}k m3, ${p.pond.hectares.toFixed(0)} ha, $${(p.pond.cost / 1e6).toFixed(1)}M, estimate saves $${(p.saves / 1e6).toFixed(2)}M`;
  };
  priced.slice(0, 8).forEach((p) => console.log('  ' + show(p)));
  const n = Number(arg('check', '0')), out: object[] = [];
  const pick = priced.filter((p) => p.saves > 0);
  for (let i = 0; i < n; i++) {
    const p = pick[Math.floor((i / n) ** 1.5 * pick.length)];
    const q = record(s, storm, build(s, s.grid, [p.pond]), [], false);
    console.log(`  ${show(p)}, re-run saves $${((r.J - q.J) / 1e6).toFixed(2)}M`);
    out.push({ id: p.pond.id, cda: p.pond.cda, cell: p.pond.cell, height: p.pond.height, volume: p.pond.volume, estimate: p.saves, actual: r.J - q.J });
  }
  if (n) writeFileSync(arg('out', '/dev/null'), JSON.stringify(out));
}
