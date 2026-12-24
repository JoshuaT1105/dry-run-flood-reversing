/**
 * Improves a plan by trying to beat it.
 *   node tools/refine.ts --from plan.json --budget 20 --minutes 120 --out better.json [--also cheapest]
 * Moves: add a dam, drop one, swap one for another, make one taller or shorter, change a pipe. The
 * backward run through the current plan says which moves look promising; each one tried is then
 * built and the whole storm re-run, and it is kept only if the re-run is better. Two runs go at a time.
 *
 * What is made as small as possible: damage + worth * cost, with the cost held under the budget and
 * no more than $50,000 of new damage anywhere. `worth` is what the last dollar of the starting plan saved.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build, findSites, pipeFor, type Pond, type Site } from '../src/plan/ponds.ts';
import { damage } from '../src/town/damage.ts';
import { readStorms } from '../src/town/storms.ts';
import { json } from './load.ts';
import { brief, harmed, overlaps, town } from './plan.ts';
import { price, record, roadsOf } from './sites.ts';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf('--' + k);
  return i < 0 ? d : process.argv[i + 1];
};
const ME = fileURLToPath(import.meta.url), CACHE = fileURLToPath(new URL('../.cache/', import.meta.url));
mkdirSync(CACHE, { recursive: true });

const storm = readStorms(json('storms.json'))['2016'], res = 8 as const;
const { s, rows } = town(res, storm);
interface Wish { id: string; cda: number }
interface Outcome { usd: number; worse: number }

const all = findSites(s, roadsOf(s), s.drain), byId = new Map(all.map((q) => [q.id, q]));
const pond = (w: Wish): Pond => ({ ...byId.get(w.id)!, cda: w.cda });
const keyOf = (l: Wish[]) => createHash('sha1').update(JSON.stringify(['r8', [...l].map((w) => [w.id, +w.cda.toFixed(3)]).sort()])).digest('hex').slice(0, 14);

if (arg('one', '')) {
  // Child: one full run of the storm with the given dams, result to a file.
  const l = JSON.parse(readFileSync(arg('one', ''), 'utf8')) as Wish[];
  const r = record(s, storm, build(s, s.grid, l.map(pond)), [], false), b = readFileSync(CACHE + 'base8.max');
  const base = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  writeFileSync(CACHE + keyOf(l) + '.r8', JSON.stringify({ usd: damage(s, r.hMax).usd, worse: harmed(s, base, r.hMax) } satisfies Outcome));
  process.exit(0);
}

const THREADS = arg('threads', '2'), SIDE = Number(arg('side', '2'));
const run = (l: Wish[]) => new Promise<Outcome>((ok, no) => {
  const key = keyOf(l), file = CACHE + key + '.r8';
  if (existsSync(file)) return ok(JSON.parse(readFileSync(file, 'utf8')) as Outcome);
  writeFileSync(CACHE + key + '.ask', JSON.stringify(l));
  const p = spawn(process.execPath, [ME, '--one', CACHE + key + '.ask'], { env: { ...process.env, OMP_NUM_THREADS: THREADS, OMP_WAIT_POLICY: 'passive' }, stdio: ['ignore', 'ignore', 'inherit'] });
  p.on('exit', (c) => (c === 0 && existsSync(file) ? ok(JSON.parse(readFileSync(file, 'utf8')) as Outcome) : no(new Error(`run failed (${c})`))));
});

const M = 1e6, cost = (l: Wish[]) => l.reduce((a, w) => a + byId.get(w.id)!.cost, 0);
const budget = Number(arg('budget', '20')) * M, end = performance.now() + Number(arg('minutes', '60')) * 60000, out = arg('out', '');

/** Dams from a plan file: the site found at the same place with the same height. */
function read(file: string): Wish[] {
  const j = JSON.parse(readFileSync(file, 'utf8')) as { picks: { x: number; y: number; height: number; cda: number }[] };
  return j.picks.flatMap((p) => {
    const q = all.find((v) => { const b = brief({ ...v, cda: 0 }, s, rows); return Math.abs(b.x - p.x) < 1 && Math.abs(b.y - p.y) < 1 && v.height === p.height; });
    if (!q) console.log(`not found: ${p.x},${p.y} ${p.height} m`);
    return q ? [{ id: q.id, cda: p.cda }] : [];
  });
}
/** Dams that hold the most water per dollar, with the pipe rule used for the comparison. */
function cheapest(): Wish[] {
  const l: Site[] = [];
  let left = budget;
  for (const q of [...all].sort((a, b) => b.volume / b.cost - a.volume / a.cost)) if (q.cost <= left && !l.some((p) => overlaps(p, q))) { l.push(q); left -= q.cost; }
  return l.map((q) => ({ id: q.id, cda: pipeFor(q, 0.2 * q.hectares * 0.42) }));
}

process.env.OMP_NUM_THREADS = String(Number(THREADS) * SIDE);
process.env.OMP_WAIT_POLICY = 'passive';
const first = record(s, storm, s.grid, [], false);
writeFileSync(CACHE + 'base8.max', Buffer.from(first.hMax.buffer, first.hMax.byteOffset, first.hMax.byteLength));
const bare = damage(s, first.hMax).usd;

let now = arg('from', 'cheapest') === 'cheapest' ? cheapest() : read(arg('from', ''));
while (cost(now) > budget) now.pop();
let have = await run(now);
const worth = Number(arg('worth', '0.1'));
const score = (o: Outcome, l: Wish[]) => (cost(l) > budget || o.worse > 50000 ? Infinity : o.usd + worth * cost(l));
const tell = (what: string) => console.log(`${what}: ${now.length} dams, $${(cost(now) / M).toFixed(1)}M, damage $${(have.usd / M).toFixed(2)}M of ${(bare / M).toFixed(2)}, new harm $${(have.worse / 1000).toFixed(0)}k`);
const save = () => { if (out) writeFileSync(out, JSON.stringify({ storm: '2016', res, start: bare, damage: have.usd, picks: now.map((w) => ({ id: w.id, ...brief(pond(w), s, rows) })) }, null, 1)); };
tell('start');
save();

const tried = new Set<string>();
for (let round = 1; performance.now() < end; round++) {
  // The backward run through the present plan prices every site that does not touch it.
  const free = all.filter((q) => !now.some((w) => overlaps(byId.get(w.id)!, q)));
  const r = record(s, storm, build(s, s.grid, now.map(pond)), free, true);
  const priced = price(s, free, r).filter((p) => p.saves > 0).sort((a, b) => b.saves / b.pond.cost - a.saves / a.pond.cost);
  const top: Wish[] = [];
  for (const p of priced) {
    if (top.length >= 14) break;
    if (!top.some((t) => byId.get(t.id)!.cell === p.pond.cell && top.filter((u) => byId.get(u.id)!.cell === p.pond.cell).length > 1)) top.push({ id: p.pond.id, cda: p.pond.cda });
  }
  const moves: { name: string; l: Wish[]; guess: number }[] = [], saves = new Map(priced.map((p) => [p.pond.id, p.saves]));
  const add = (name: string, l: Wish[], guess: number) => { if (cost(l) <= budget && !tried.has(keyOf(l))) moves.push({ name, l, guess }); };
  for (const t of top) add(`add ${t.id}`, [...now, t], 0.5 * saves.get(t.id)! - worth * byId.get(t.id)!.cost);
  now.forEach((w, i) => {
    const rest = now.filter((_, j) => j !== i), q = byId.get(w.id)!;
    add(`drop ${w.id}`, rest, worth * q.cost - 0.12 * q.cost);
    for (const k of [0.5, 0.7, 1.4, 2]) add(`pipe ${w.id} x${k}`, now.map((v, j) => (j === i ? { ...v, cda: v.cda * k } : v)), 0.03 * M);
    for (const dh of [-1, 1]) {
      const v = byId.get(`${q.cell}:${q.height + dh}`);
      if (v && !rest.some((u) => overlaps(byId.get(u.id)!, v))) add(`${w.id} to ${v.height} m`, [...rest, { id: v.id, cda: w.cda * Math.sqrt(q.height / v.height) }], 0.05 * M);
    }
    // Sites that only fit once this dam is gone, and good sites that the budget has no room for yet.
    const near = all.filter((v) => v.cell !== q.cell && overlaps(q, v) && !rest.some((u) => overlaps(byId.get(u.id)!, v))).sort((a, b) => Math.abs(a.volume - q.volume) - Math.abs(b.volume - q.volume)).slice(0, 2);
    for (const v of near) add(`${w.id} becomes ${v.id}`, [...rest, { id: v.id, cda: w.cda }], 0.02 * M);
    for (const t of top.slice(0, 5)) if (cost(now) + byId.get(t.id)!.cost > budget) add(`${w.id} out, ${t.id} in`, [...rest, t], 0.5 * saves.get(t.id)! - 0.15 * q.cost);
  });
  if (!moves.length) { console.log('nothing left to try'); break; }
  moves.sort((a, b) => b.guess - a.guess);
  // Mostly the promising ones, some at random so that small improvements get their turn.
  const field = moves.slice(0, 5);
  for (let i = 0; i < 3 && field.length < moves.length; i++) { const m = moves[5 + Math.floor(Math.random() * (moves.length - 5))]; if (m && !field.includes(m)) field.push(m); }
  const got: { m: (typeof moves)[number]; o: Outcome }[] = [];
  for (let i = 0; i < field.length; i += SIDE)
    got.push(...await Promise.all(field.slice(i, i + SIDE).map(async (m) => { tried.add(keyOf(m.l)); return { m, o: await run(m.l) }; })));
  const was = score(have, now), better = got.filter((g) => score(g.o, g.m.l) < was - 5000).sort((a, b) => score(a.o, a.m.l) - score(b.o, b.m.l));
  for (const g of got) console.log(`    ${g.m.name}: $${(g.o.usd / M).toFixed(2)}M for $${(cost(g.m.l) / M).toFixed(1)}M${g.o.worse > 50000 ? `, harms $${(g.o.worse / 1000).toFixed(0)}k` : ''}`);
  if (better.length) { now = better[0].m.l; have = better[0].o; tell(`${round}. ${better[0].m.name}`); save(); }
}
tell('best found');
save();
