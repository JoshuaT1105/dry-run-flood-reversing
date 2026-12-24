/**
 * Runs a piece of the 2016 storm in the C version and compares it with a dump from the live model in a browser.
 *   node tools/livecheck.ts dump.json minutes from
 */
import { readFileSync } from 'node:fs';
import { HARM_HI, HARM_LO } from '../src/app/scales.ts';
import { damage } from '../src/town/damage.ts';
import { CURVES } from '../src/town/scene.ts';
import { readStorms } from '../src/town/storms.ts';
import { depthByte } from './export.ts';
import { json } from './load.ts';
import { runNative } from './native.ts';
import { town } from './plan.ts';

const [, , file, mins, from] = process.argv;
const whole = readStorms(json('storms.json'))['2016'], n = Number(mins), f = Number(from);
const storm = { ...whole, a: whole.a.slice(f, f + n), b: whole.b.slice(f, f + n), minutes: n };
const { s } = town(8, storm), rate = (a: number[]) => a.map((v) => v / 3.6e6);
const r = runNative({ nx: s.nx, ny: s.ny, dx: 8, grid: s.grid, rain: rate(storm.a), rainB: rate(storm.b), rainStep: 60, tEnd: n * 60, curves: CURVES, gradient: true, alpha: 0.5 });
const d = damage(s, r.hMax), live = JSON.parse(readFileSync(file, 'utf8'));
console.log(`grid ${s.nx} x ${s.ny}, live ${live.grid.cols} x ${live.grid.rows}`);
console.log(`damage: C $${d.usd.toFixed(0)}, live $${live.done.usd.toFixed(0)} (${(100 * (live.done.usd / d.usd - 1)).toFixed(3)}%)`);

let worst = 0, off = 0, wet = 0;
r.hMax.forEach((h, k) => {
  const a = depthByte(h), b = live.done.peak[k];
  if (!a && !b) return;
  wet++;
  if (Math.abs(a - b) > 1) off++;
  worst = Math.max(worst, Math.abs(a - b));
});
console.log(`deepest water: ${wet} wet cells, ${off} differ by more than 1 step in 255, worst ${worst}`);

const sum = (a: number[]) => a.reduce((q, v) => q + v / 60, 0) / 1000, A = sum(storm.a), B = sum(storm.b);
const harm = (v: number) => {
  if (v < HARM_LO) return 0;
  return Math.min(255, 1 + Math.round((254 * Math.log(v / HARM_LO)) / Math.log(HARM_HI / HARM_LO)));
};
let priced = 0, bad = 0, top = 0;
const odd: { k: number; c: number; a: number; b: number; h: number }[] = [];
r.maps.rain.forEach((v, k) => {
  const vol = (A * s.grid.rainMap![k] + B * s.grid.rainMapB![k]) * 64; // m3
  if (!s.active[k] || vol <= 0) return;
  const a = harm(v / vol), b = live.map[k];
  if (a <= 20 && b <= 20) return;
  priced++;
  if (Math.abs(a - b) > 3) { bad++; odd.push({ k, c: v / vol, a, b, h: r.hMax[k] }); }
  top = Math.max(top, Math.abs(a - b));
});
console.log(`price map: ${priced} priced cells, ${bad} differ by more than 3 steps in 255, worst ${top}`);
odd.sort((p, q) => Math.abs(q.a - q.b) - Math.abs(p.a - p.b));
const total = r.maps.rain.reduce((q, v) => q + Math.abs(v), 0), part = odd.reduce((q, o) => q + Math.abs(r.maps.rain[o.k]), 0);
console.log(`those cells hold ${(100 * part / total).toFixed(3)}% of the total price`);
for (const o of odd.slice(0, 8)) console.log(`  cell ${o.k % s.nx},${Math.floor(o.k / s.nx)}: C ${o.c.toFixed(4)} $/m3 (step ${o.a}), live step ${o.b}, deepest water ${o.h.toFixed(2)} m, culvert ${s.passage?.[o.k] ?? '?'}, beside a building ${[1, -1, s.nx, -s.nx].some((d) => !s.active[o.k + d])}`);
