/**
 * Asks the finished plan harder questions, each with full floods on 4 m cells:
 *   - what do the dams do in smaller storms, which come more often?
 *   - does the plan still beat the best simple rule when the ground, the soil or the rain is different?
 *   - how much of the saving comes from dams that stand close to ponds the county has finished since the survey?
 *   - what if every pipe is blocked?
 *   node tools/stress.ts --plan plan.json [--side 4]
 * Run tools/present.ts first: the best simple rule is read from plans.json. Writes public/data/stress.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, siteAt, type Pond } from '../src/plan/ponds.ts';
import { damage } from '../src/town/damage.ts';
import { cellAt, CURVES, setRain } from '../src/town/scene.ts';
import { readStorms } from '../src/town/storms.ts';
import { json } from './load.ts';
import { lineSection, runNative } from './native.ts';
import { CACHE, harmed, keyOf, minutesOf, planKey, runner, town, type Wish } from './plan.ts';
import { roadsOf } from './sites.ts';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf('--' + k);
  return i < 0 ? d : process.argv[i + 1];
};
const DATA = fileURLToPath(new URL('../public/data/', import.meta.url));
/** Inches of rain at the town's gauge in the 145 minutes modelled of the July 2016 storm. */
const GAUGE = 5.92;
/** Map metres of the ponds the county has finished, roughly: the middle of two mapped basins, and for H-4 its street address. */
const PONDS = [{ name: 'H-7', x: 1178, y: 4609 }, { name: 'H-4', x: 956, y: 3877 }, { name: 'Quaker Mill', x: 1994, y: 3818 }];
const CLOSE = 300;

/** What is different from the presented run: shares of the rain, the roughness and the soaking rate, and blocked pipes. */
interface Change { rain?: number; rough?: number; soak?: number; blocked?: boolean }
interface Ask { picks: Wish[]; change: Change }
interface Kept { usd: number; depth: number; foot: number }

const one = arg('one', ''), ask = one ? (JSON.parse(readFileSync(one + '.ask', 'utf8')) as Ask) : null;
const storm = readStorms(json('storms.json'))['2016'], { s, rows } = town(4, storm);

if (ask) {
  const { rain = 1, rough = 1, soak = 1, blocked = false } = ask.change, roads = roadsOf(s), rate = (a: number[]) => a.map((v) => (v * rain) / 3.6e6);
  const row = (y: number) => Math.floor((rows * 4 - y) / 4) - s.row0, col = (x: number) => Math.floor(x / 4) - s.col0;
  setRain(s, rows, storm);
  const ponds = ask.picks.map((w) => {
    const [k, h] = w.id.split(':').map(Number);
    return { ...siteAt(s, s.drain, k, h, roads)!, cda: blocked ? 0 : w.cda } as Pond;
  });
  const street = cellAt(s, rows, 3228, 3290), ground = { ...s.grid, n: s.grid.n.map((v) => v * rough), f: s.grid.f.map((v) => v * soak) };
  const r = runNative({
    nx: s.nx, ny: s.ny, dx: 4, grid: build(s, ground, ponds), rain: rate(storm.a), rainB: rate(storm.b), rainStep: 60,
    tEnd: minutesOf(storm) * 60, curves: CURVES, alpha: 0.5, probes: [street], sections: [lineSection(s.nx, 'x', col(3290), row(3345), row(3255))],
  });
  writeFileSync(one + '.max', Buffer.from(r.hMax.buffer, r.hMax.byteOffset, r.hMax.byteLength));
  writeFileSync(one, JSON.stringify({ usd: damage(s, r.hMax).usd, depth: r.hMax[street], foot: Math.max(...r.series.map((e) => Math.abs(e[2]))) } satisfies Kept));
  process.exit(0);
}

interface Plan { res: number; picks: Wish[]; rules: { name: string; picks: Wish[] }[] }
const plan = JSON.parse(readFileSync(arg('plan', ''), 'utf8')) as Plan;
const shown = JSON.parse(readFileSync(DATA + 'plans.json', 'utf8')) as { key: string; rival: { name: string } };
if (plan.res !== 4) throw new Error('this needs a plan that was searched on 4 m cells');
if (shown.key !== planKey(plan.picks)) throw new Error('plans.json shows another plan: run tools/present.ts with this one first');
const rule = plan.rules.find((q) => q.name === shown.rival.name)!.picks;
const pool = runner(fileURLToPath(import.meta.url), Number(arg('side', '4')), 1);
const wet = (f: string) => {
  const b = readFileSync(f + '.max');
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
const go = async (name: string, picks: Wish[], change: Change) => {
  const file = `${CACHE}${keyOf(['stress', change, picks.map((w) => [w.id, w.cda])])}.stress`, r = await pool.run<Kept>({ picks, change } satisfies Ask, file);
  console.log(`  ${name.padEnd(56)} damage $${(r.usd / 1e6).toFixed(2)}M, ${r.depth.toFixed(2)} m on lower Main Street, ${r.foot.toFixed(0)} m3/s at its foot`);
  return { ...r, file };
};

const far = (w: Wish) => Math.min(...PONDS.map((q) => Math.hypot(w.x - q.x, w.y - q.y))), rest = plan.picks.filter((w) => far(w) > CLOSE);
for (const w of plan.picks) console.log(`  ${w.id} at ${Math.round(w.x)}, ${Math.round(w.y)}: ${Math.round(far(w))} m from the closest finished pond`);
// The rule stops at whatever fits its budget. For a fair race the plan gets no more money than the rule spent.
const money = (l: Wish[]) => l.reduce((a, w) => a + w.cost, 0), fair = plan.picks.filter((_, i) => money(plan.picks.slice(0, i + 1)) <= money(rule) + 1);
console.log(`  the race: ${fair.length} dams for $${(money(fair) / 1e6).toFixed(1)}M against ${rule.length} for $${(money(rule) / 1e6).toFixed(1)}M`);
const twists: { name: string; change: Change }[] = [
  { name: 'the ground a fifth rougher', change: { rough: 1.2 } },
  { name: 'soil that soaks up half as much', change: { soak: 0.5 } },
  { name: 'a fifth more rain', change: { rain: 1.2 } },
];
const [none, all, near, blocked, storms, hold] = await Promise.all([
  go('as recorded, no dams', [], {}),
  go('as recorded, all dams', plan.picks, {}),
  go('without the dams close to finished ponds', rest, {}),
  go('every pipe blocked', plan.picks, { blocked: true }),
  Promise.all([2, 3, 4, 5].map(async (inches) => {
    const change = { rain: inches / GAUGE }, [a, b] = await Promise.all([go(`${inches} inches, no dams`, [], change), go(`${inches} inches, all dams`, plan.picks, change)]);
    return { inches, before: a.usd, after: b.usd, depthBefore: a.depth, depthAfter: b.depth, worse: harmed(s, wet(a.file), wet(b.file)) };
  })),
  Promise.all(twists.map(async (t) => {
    const [a, b, c] = await Promise.all([go(`${t.name}, no dams`, [], t.change), go(`${t.name}, first ${fair.length} dams`, fair, t.change), go(`${t.name}, ${shown.rival.name}`, rule, t.change)]);
    return { name: t.name, before: a.usd, plan: b.usd, rule: c.usd };
  })),
]);
writeFileSync(DATA + 'stress.json', JSON.stringify({
  key: shown.key, gauge: GAUGE, storms, hold, race: { count: fair.length, cost: money(fair), rule: money(rule) }, blocked: blocked.usd, foot: { before: none.foot, after: all.foot },
  near: { count: plan.picks.length - rest.length, within: CLOSE, cost: money(rest), damage: near.usd },
}));
