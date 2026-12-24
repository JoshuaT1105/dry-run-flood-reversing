/**
 * Looks for the dams that save the most for a budget, on the 8 m grid and the 2016 storm.
 *   node tools/search.ts --budget 40 --minutes 120 --out plan.json [--from plan.json|cheapest]
 *
 * 1. Find every dam the ground allows, and keep those that also fit on the 4 m grid, on the same stream.
 * 2. Build up: a backward run through the present plan prices every site left. The most promising are
 *    built, the whole storm is run again for each, and the one that saves most per dollar stays. Each trial
 *    also corrects the estimates for dams like it nearby, so that a stretch where dams fail is soon left alone.
 * 3. Try to beat it: add, drop or swap a dam, make one taller or shorter, change a pipe. Every try is a
 *    full run. What counts is damage + worth x cost, under the budget, with little new damage anywhere.
 * 4. Put the dams in order, so that any smaller budget gets a sensible plan too.
 * 5. Pick dams by simpler rules for the same money, with pipes sized by one backward run, for comparison.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, findSites, siteAt, type Pond, type Site } from '../src/plan/ponds.ts';
import { damage } from '../src/town/damage.ts';
import { readStorms } from '../src/town/storms.ts';
import { json } from './load.ts';
import { CACHE, harmed, keyOf, MAX_HARM, overlaps, place, runner, town, wish, type Wish } from './plan.ts';
import { price, record, roadsOf } from './sites.ts';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf('--' + k);
  return i < 0 ? d : process.argv[i + 1];
};
const storm = readStorms(json('storms.json'))['2016'], M = 1e6;
const { s, rows } = town(8, storm), roads = roadsOf(s), BASE = CACHE + keyOf('base8') + '.max';
interface Pick { id: string; cda: number }
interface Outcome { usd: number; worse: number }
const read = (f: string) => { const b = readFileSync(f); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };

if (arg('one', '')) {
  // Child: one full run of the storm with the dams in the .ask file.
  const file = arg('one', ''), l = JSON.parse(readFileSync(file + '.ask', 'utf8')) as Pick[];
  const ponds = l.map((p) => { const [k, h] = p.id.split(':').map(Number); return { ...siteAt(s, s.drain, k, h, roads)!, cda: p.cda } as Pond; });
  const r = record(s, storm, build(s, s.grid, ponds), [], false);
  writeFileSync(file, JSON.stringify({ usd: damage(s, r.hMax).usd, worse: harmed(s, read(BASE), r.hMax) } satisfies Outcome));
  process.exit(0);
}

const side = Number(arg('side', '4')), pool = runner(fileURLToPath(import.meta.url), side, Number(arg('threads', '1')));
process.env.OMP_NUM_THREADS = arg('all', '4');
process.env.OMP_WAIT_POLICY = 'passive';

// ---------------------------------------------------------------- sites
const found = findSites(s, roads, s.drain), fitFile = CACHE + keyOf('fits on the same stream') + '.fits';
if (!existsSync(fitFile)) {
  const f = town(4, storm), r4 = roadsOf(f.s);
  // Near a meeting of streams a dam could land on the bigger one. Then the land draining to it gives it away.
  writeFileSync(fitFile, JSON.stringify(found.filter((q) => { const p = place(wish(q, 1, s, rows), f.s, f.rows, r4); return p && Math.abs(Math.log(p.hectares / q.hectares)) < 0.5; }).map((q) => q.id)));
}
const fits = new Set(JSON.parse(readFileSync(fitFile, 'utf8')) as string[]), all = found.filter((q) => fits.has(q.id)), byId = new Map(all.map((q) => [q.id, q]));
const places = new Set(all.map((q) => q.cell)).size;
console.log(`${found.length} dams fit the 8 m ground, ${all.length} of them also the 4 m ground, at ${places} places`);

const pond = (w: Pick): Pond => ({ ...byId.get(w.id)!, cda: w.cda });
const cost = (l: Pick[]) => l.reduce((a, w) => a + byId.get(w.id)!.cost, 0);
const nameOf = (l: Pick[]) => keyOf(['run8', [...l].map((w) => [w.id, +w.cda.toFixed(3)]).sort()]);
/** Every plan tried by a full flood, also in the runs this one carries on from. */
const tries = new Set<string>();
const run = (l: Pick[]) => { tries.add(nameOf(l)); return pool.run<Outcome>(l, CACHE + nameOf(l) + '.r8'); };
let backs = 0;
const back = (l: Pick[], sites: Site[]) => { backs++; return record(s, storm, build(s, s.grid, l.map(pond)), sites, true); };

const clear = record(s, storm, s.grid, [], false);
writeFileSync(BASE, Buffer.from(clear.hMax.buffer, clear.hMax.byteOffset, clear.hMax.byteLength));
const bare = damage(s, clear.hMax).usd;

const budget = Number(arg('budget', '40')) * M, end = performance.now() + Number(arg('minutes', '60')) * 60000, out = arg('out', 'plan.json');
/** Dollars a dam must save in this storm for each dollar it costs. */
const worth = Number(arg('worth', '0.05'));
let now: Pick[] = [], have: Outcome = { usd: bare, worse: 0 };
const tell = (what: string) => console.log(`${what}: ${now.length} dams, $${(cost(now) / M).toFixed(1)}M, damage $${(have.usd / M).toFixed(2)}M of ${(bare / M).toFixed(2)}, new harm $${(have.worse / 1000).toFixed(0)}k  [${tries.size} runs, ${backs} back]`);
const file = (extra: object = {}) => writeFileSync(out, JSON.stringify({ storm: '2016', res: 8, start: bare, damage: have.usd, places, dams: all.length, floods: tries.size, backs, tries: [...tries], taught, picks: now.map((w) => wish(byId.get(w.id)!, w.cda, s, rows)), ...extra }, null, 1));

/** What the trial floods have taught so far: real saving over estimated saving, at each place tried. */
const lessons: { x: number; y: number; volume: number; ratio: number }[] = [], taught: [string, number, number][] = [];
const spot = (q: { cell: number }) => ({ x: (q.cell % s.nx) * s.dx, y: Math.floor(q.cell / s.nx) * s.dx });
function learn(id: string, guessed: number, real: number): void {
  const q = byId.get(id);
  if (!q) return; // from an earlier run with other sites
  taught.push([id, Math.round(guessed), Math.round(real)]);
  if (guessed > 0) lessons.push({ ...spot(q), volume: q.volume, ratio: Math.min(2, Math.max(0, real / guessed)) });
}
/** How much of an estimate to believe: 0.6 where nothing is known, else what dams like it nearby really did. */
function trust(q: { cell: number; volume: number }): number {
  const { x, y } = spot(q);
  let sum = 0.6 * 0.5, weight = 0.5;
  for (const l of lessons) { const w = Math.exp(-Math.hypot(l.x - x, l.y - y) / 200 - Math.abs(Math.log(q.volume / l.volume))); sum += w * l.ratio; weight += w; }
  return sum / weight;
}
type Quote = ReturnType<typeof price>[number];
type Priced = Quote & { raw: number };
/** Prices every site that does not touch the plan, with one backward run through the plan. */
function appraise(l: Pick[]): Quote[] {
  const free = all.filter((q) => !l.some((w) => overlaps(byId.get(w.id)!, q)));
  return price(s, free, back(l, free)).filter((p) => p.saves > 0);
}
/** The same list with the lessons applied: the best per dollar and the best outright, taken in turn. */
function ranked(l: Quote[]): Priced[] {
  const p = l.map((q) => ({ pond: q.pond, raw: q.saves, saves: q.saves * trust(q.pond) })), out = new Set<Priced>();
  const rate = [...p].sort((a, b) => b.saves / b.pond.cost - a.saves / a.pond.cost), net = [...p].sort((a, b) => b.saves - worth * b.pond.cost - a.saves + worth * a.pond.cost);
  rate.forEach((q, i) => { out.add(q); out.add(net[i]); });
  return [...out];
}
/** Takes from an ordered list whatever still fits the money and the ground. */
function fill(order: { id: string }[], money: number): string[] {
  const l: string[] = [];
  let left = money;
  for (const { id } of order) { const q = byId.get(id)!; if (q.cost <= left && !l.some((p) => overlaps(byId.get(p)!, q))) { l.push(id); left -= q.cost; } }
  return l;
}

// ---------------------------------------------------------------- one backward run on its own
const first = price(s, all, back([], all)), pipeOf = new Map(first.map((p) => [p.pond.id, p.pond.cda]));
const sized = (ids: string[]): Pick[] => ids.map((id) => ({ id, cda: pipeOf.get(id)! }));
const byPrice = [...first].filter((p) => p.saves > 0).sort((a, b) => b.saves / b.pond.cost - a.saves / a.pond.cost).map((p) => p.pond);
const byVolume = [...all].sort((a, b) => b.volume / b.cost - a.volume / a.cost);

// ---------------------------------------------------------------- build up
const from = arg('from', '');
if (from === 'cheapest') { now = sized(fill(byVolume, budget)); have = await run(now); tell('start from the cheapest storage'); }
else if (from) {
  const j = JSON.parse(readFileSync(from, 'utf8')) as { picks: Wish[]; tries?: string[]; backs?: number; taught?: [string, number, number][] };
  j.taught?.forEach((q) => learn(...q));
  j.tries?.forEach((n) => tries.add(n));
  backs += j.backs ?? 0;
  now = j.picks.filter((p) => { if (!byId.has(p.id)) console.log(`no such dam any more: ${p.id}`); return byId.has(p.id); }).map((p) => ({ id: p.id, cda: p.cda }));
  have = await run(now);
  tell('start');
}
if (from !== 'cheapest') for (let priced = appraise(now), idle = 0, asked = new Set<string>(); idle < 4 && performance.now() < end; ) {
  const field: { w: Pick; raw: number }[] = [];
  for (const p of ranked(priced)) {
    if (field.length === side * 2) break;
    if (asked.has(p.pond.id) || cost(now) + p.pond.cost > budget) continue;
    // Different valleys, or clearly different sizes.
    if (field.some((f) => { const a = byId.get(f.w.id)!; return a.cell === p.pond.cell ? Math.abs(a.volume / p.pond.volume - 1) < 0.4 : overlaps(a, p.pond) && Math.abs(a.volume / p.pond.volume - 1) < 0.25; })) continue;
    field.push({ w: { id: p.pond.id, cda: p.pond.cda }, raw: p.raw });
  }
  if (!field.length) break;
  const got = await Promise.all(field.map(async (f) => ({ ...f, o: await run([...now, f.w]) })));
  got.forEach((g) => { learn(g.w.id, g.raw, have.usd - g.o.usd); asked.add(g.w.id); });
  console.log(got.map((g) => `    ${g.w.id}: promised $${(g.raw / 1000).toFixed(0)}k, saves $${((have.usd - g.o.usd) / 1000).toFixed(0)}k for $${(byId.get(g.w.id)!.cost / M).toFixed(1)}M`).join('\n'));
  // A dam must pay back a set share of its cost in this one storm to be worth building.
  const rate = (g: (typeof got)[number]) => (have.usd - g.o.usd) / byId.get(g.w.id)!.cost, good = got.filter((g) => rate(g) > worth && g.o.worse < MAX_HARM);
  if (!good.length) { idle++; continue; }
  const best = good.reduce((a, b) => (rate(b) > rate(a) ? b : a));
  now = [...now, best.w];
  have = best.o;
  tell(`built ${best.w.id}`);
  file();
  priced = appraise(now);
  asked = new Set();
  idle = 0;
}

// ---------------------------------------------------------------- try to beat it
const score = (o: Outcome, l: Pick[]) => (cost(l) > budget || o.worse > MAX_HARM ? Infinity : o.usd + worth * cost(l));
const tried = new Set<string>([nameOf(now)]);
let seed = Number(arg('seed', '1')), dry = 0;
const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
let priced: Quote[] = [], fresh = false;
for (let round = 1; performance.now() < end && dry < 6; round++) {
  if (!fresh) { priced = appraise(now); fresh = true; }
  const top: Pick[] = [], order = ranked(priced), info = new Map(order.map((p) => [p.pond.id, p]));
  for (const p of order) { if (top.length >= 16) break; if (top.filter((u) => byId.get(u.id)!.cell === p.pond.cell).length < 2) top.push({ id: p.pond.id, cda: p.pond.cda }); }
  const moves: { name: string; l: Pick[]; guess: number; adds?: string }[] = [];
  const add = (name: string, l: Pick[], guess: number, adds?: string) => { if (cost(l) <= budget && !tried.has(nameOf(l))) moves.push({ name, l, guess, adds }); };
  for (const t of top) add(`add ${t.id}`, [...now, t], info.get(t.id)!.saves - worth * byId.get(t.id)!.cost, t.id);
  now.forEach((w, i) => {
    const rest = now.filter((_, j) => j !== i), q = byId.get(w.id)!;
    add(`drop ${w.id}`, rest, (worth - 0.1) * q.cost);
    for (const k of [0.5, 0.7, 1.4, 2]) add(`pipe ${w.id} x${k}`, now.map((v, j) => (j === i ? { ...v, cda: v.cda * k } : v)), 0.03 * M);
    for (const dh of [-1, 1]) {
      const v = byId.get(`${q.cell}:${q.height + dh}`);
      if (v && !rest.some((u) => overlaps(byId.get(u.id)!, v))) add(`${w.id} to ${v.height} m`, [...rest, { id: v.id, cda: w.cda * Math.sqrt(q.height / v.height) }], 0.05 * M);
    }
    // Sites that only fit once this dam is gone, and good ones that the budget has no room for yet.
    const near = all.filter((v) => v.cell !== q.cell && overlaps(q, v) && !rest.some((u) => overlaps(byId.get(u.id)!, v))).sort((a, b) => Math.abs(a.volume - q.volume) - Math.abs(b.volume - q.volume)).slice(0, 2);
    for (const v of near) add(`${w.id} becomes ${v.id}`, [...rest, { id: v.id, cda: w.cda }], 0.02 * M);
    for (const t of top.slice(0, 6)) if (cost(now) + byId.get(t.id)!.cost > budget) add(`${w.id} out, ${t.id} in`, [...rest, t], info.get(t.id)!.saves - 0.1 * q.cost);
  });
  if (!moves.length) { console.log('nothing left to try'); break; }
  moves.sort((a, b) => b.guess - a.guess);
  // Mostly the promising ones, some at random so that small improvements get their turn.
  const field = moves.splice(0, side + 1);
  while (field.length < side * 2 && moves.length) field.push(...moves.splice(Math.floor(rand() * moves.length), 1));
  field.forEach((m) => tried.add(nameOf(m.l)));
  const got = await Promise.all(field.map(async (m) => ({ m, o: await run(m.l) })));
  for (const g of got) if (g.m.adds) learn(g.m.adds, info.get(g.m.adds)!.raw, have.usd - g.o.usd);
  const was = score(have, now), better = got.filter((g) => score(g.o, g.m.l) < was - 5000).sort((a, b) => score(a.o, a.m.l) - score(b.o, b.m.l));
  console.log(got.map((g) => `    ${g.m.name}: $${(g.o.usd / M).toFixed(2)}M for $${(cost(g.m.l) / M).toFixed(1)}M${g.o.worse > MAX_HARM ? `, harms $${(g.o.worse / 1000).toFixed(0)}k` : ''}`).join('\n'));
  if (better.length) { now = better[0].m.l; have = better[0].o; dry = 0; fresh = false; tell(`${round}. ${better[0].m.name}`); file(); } else dry++;
}
tell('best found');

// ---------------------------------------------------------------- order
if (!process.argv.includes('--no-order')) {
  // Take away the dam that is missed least per dollar, again and again; the last one left is the first to build.
  let left = [...now], at = have.usd;
  const order: Pick[] = [];
  while (left.length > 1) {
    const tries = await Promise.all(left.map(async (w, i) => { const l = left.filter((_, j) => j !== i), o = await run(l); return { w, l, o, lost: (o.usd - at) / byId.get(w.id)!.cost }; }));
    const least = tries.reduce((a, b) => (b.lost < a.lost ? b : a));
    // Dams built later can take the work of an earlier one. If it no longer pays its share, it goes for good.
    if (!order.length && least.lost < worth && least.o.worse <= MAX_HARM) {
      now = left = least.l;
      have = least.o;
      at = have.usd;
      tell(`${least.w.id} no longer pays and is dropped`);
      continue;
    }
    order.unshift(least.w);
    left = least.l;
    at = least.o.usd;
  }
  now = [...left, ...order];
}
// ---------------------------------------------------------------- simpler rules, same money, same pipes
const money = cost(now), shuffled = () => all.map((q) => ({ q, v: rand() })).sort((a, b) => a.v - b.v).map((v) => v.q);
const rules = [
  { name: 'Backward run alone', note: 'The best prices from one backward run, with no trial floods.', picks: sized(fill(byPrice, money)) },
  { name: 'Cheapest storage first', note: 'Dams that hold the most water per dollar.', picks: sized(fill(byVolume, money)) },
  { name: 'Biggest streams first', note: 'Dams where the most land drains through.', picks: sized(fill([...all].sort((a, b) => b.hectares - a.hectares || b.volume - a.volume), money)) },
  { name: 'Deepest water first', note: 'Dams where the flood map is deepest.', picks: sized(fill([...all].sort((a, b) => clear.hMax[b.cell] - clear.hMax[a.cell] || b.volume - a.volume), money)) },
  ...[1, 2, 3].map((i) => ({ name: `Random ${i}`, note: '', picks: sized(fill(shuffled(), money)) })),
];
for (const q of rules) { const o = await run(q.picks); console.log(`  ${q.name.padEnd(24)} ${q.picks.length} dams $${(cost(q.picks) / M).toFixed(1)}M: damage $${(o.usd / M).toFixed(2)}M, new harm $${(o.worse / 1000).toFixed(0)}k`); }
file({ rules: rules.map((q) => ({ ...q, picks: q.picks.map((w) => wish(byId.get(w.id)!, w.cda, s, rows)) })) });
tell('written');
