/**
 * What the flood tunnel that Howard County is digging does in this model, on its own and together with the dams.
 *   node tools/tunnel.ts [--plan plan.json] [--side 4]
 * The county's North Tunnel takes water out of the Hudson Branch at two places and carries it under the hill to the
 * Patapsco River, up to 98 m³/s. Its real inlets are not in any open data we found. Here each is a pit 20 m square in the
 * stream bed, from which water leaves the model. The two share the stated 98 m³/s by the land that drains to each, so
 * together they never take more. This shows what taking the water away does, not how the county's design works.
 * Writes public/data/tunnel.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, siteAt, type Pond } from '../src/plan/ponds.ts';
import { damage } from '../src/town/damage.ts';
import { cellAt, CURVES, setRain } from '../src/town/scene.ts';
import { readStorms } from '../src/town/storms.ts';
import { json } from './load.ts';
import { runNative } from './native.ts';
import { CACHE, keyOf, minutesOf, planKey, runner, town, type Wish } from './plan.ts';
import { roadsOf } from './sites.ts';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf('--' + k);
  return i < 0 ? d : process.argv[i + 1];
};
/** The tunnel's stated capacity: 26,000 gallons a second. */
const MOST = 98.4;
/** Map metres. The county names the 8800 block of Frederick Road, at Papillon Drive, and Parking Lot F, where Ellicott Mills Drive meets Main Street. */
const INLETS = [{ name: 'Frederick Road at Papillon Drive', x: 1546, y: 3614 }, { name: 'Parking Lot F', x: 2786, y: 3458 }];
const PIT = 4, WIDE = 2; // metres deep, and cells to each side of the middle

interface Ask { id: string; picks: Wish[]; inlets: typeof INLETS }
interface Kept { usd: number; depth: number; buildings: number; full: number[]; most: number[] }
const one = arg('one', ''), ask = one ? (JSON.parse(readFileSync(one + '.ask', 'utf8')) as Ask) : null, storms = readStorms(json('storms.json'));

if (ask) {
  const storm = storms[ask.id], { s, rows } = town(4, storm), roads = roadsOf(s), rate = (a: number[]) => a.map((v) => v / 3.6e6);
  setRain(s, rows, storm);
  const z = s.grid.z.slice(), f = s.grid.f.slice(), pits = new Map<number, number>();
  // The stream itself: the cell nearby that drains the most land.
  const middle = ask.inlets.map(({ x, y }) => {
    const c = cellAt(s, rows, x, y);
    let bed = c;
    for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) { const k = c + j * s.nx + i; if (s.active[k] && s.drain.area[k] > s.drain.area[bed]) bed = k; }
    return bed;
  });
  const land = middle.map((k) => s.drain.area[k]), most = land.map((a, i) => (MOST * (a - (land[i - 1] ?? 0))) / land.at(-1)!);
  middle.forEach((bed, n) => {
    const l: number[] = [];
    for (let j = -WIDE; j <= WIDE; j++) for (let i = -WIDE; i <= WIDE; i++) { const k = bed + j * s.nx + i; if (s.active[k] && (!s.building[k] || s.passage[k])) l.push(k); }
    const floor = Math.min(...l.map((k) => z[k])) - PIT;
    for (const k of l) { pits.set(k, z[k] - floor); z[k] = floor; f[k] = most[n] / (l.length * 16); }
  });
  const ponds = ask.picks.map((w) => { const [k, h] = w.id.split(':').map(Number); return { ...siteAt(s, s.drain, k, h, roads)!, cda: w.cda } as Pond; });
  const street = cellAt(s, rows, 3228, 3290);
  const r = runNative({
    nx: s.nx, ny: s.ny, dx: 4, grid: build(s, { ...s.grid, z, f }, ponds), rain: rate(storm.a), rainB: rate(storm.b), rainStep: 60,
    tEnd: minutesOf(storm) * 60, curves: CURVES, alpha: 0.5, probes: [street],
  });
  const full = middle.map((k) => r.hMax[k]);
  for (const [k, dug] of pits) r.hMax[k] = Math.max(0, r.hMax[k] - dug); // depth above the old ground, for the damage
  const d = damage(s, r.hMax);
  writeFileSync(one, JSON.stringify({ usd: d.usd, depth: r.hMax[street], buildings: d.share.filter((v) => v > 0.01).length, full, most } satisfies Kept));
  process.exit(0);
}

const DATA = fileURLToPath(new URL('../public/data/', import.meta.url));
const plan = arg('plan', '') ? (JSON.parse(readFileSync(arg('plan', ''), 'utf8')) as { res: number; picks: Wish[] }) : null, picks = plan?.picks ?? [];
if (plan && plan.res !== 4) throw new Error('this needs a plan that was searched on 4 m cells');
if (plan && (JSON.parse(readFileSync(DATA + 'plans.json', 'utf8')) as { key?: string }).key !== planKey(picks)) throw new Error('plans.json shows another plan: run tools/present.ts with this one first');
const pool = runner(fileURLToPath(import.meta.url), Number(arg('side', '4')), 1);
const go = async (id: string, l: Wish[], name: string) => {
  const r = await pool.run<Kept>({ id, picks: l, inlets: INLETS } satisfies Ask, `${CACHE}${keyOf(['tunnel', 'shared', id, INLETS, MOST, PIT, WIDE, l.map((w) => [w.id, w.cda])])}.tunnel`);
  console.log(`${id} ${name}: damage $${(r.usd / 1e6).toFixed(2)}M, ${r.depth.toFixed(2)} m on lower Main Street, ${r.buildings} buildings, inlets take up to ${r.most.map((v) => v.toFixed(0)).join(' and ')} m3/s, water in the pits at most ${r.full.map((v) => v.toFixed(1)).join(' and ')} m deep`);
  return { damage: r.usd, depth: r.depth };
};
const [a, b, c, d] = await Promise.all([go('2016', [], 'tunnel'), arg('only', '') ? null : go('2018', [], 'tunnel'), picks.length ? go('2016', picks, 'tunnel and dams') : null, picks.length ? go('2018', picks, 'tunnel and dams') : null]);
if (c && d) writeFileSync(DATA + 'tunnel.json', JSON.stringify({ key: planKey(picks), capacity: MOST, inlets: INLETS, tunnel: { 2016: a, 2018: b }, both: { 2016: c, 2018: d } }));
