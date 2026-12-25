/**
 * Replays a recorded storm and prints the model beside what was measured.
 *   node tools/validate.ts --storm 2016 --res 8 [--infil 1 --rough 1 --sheet 0 --scale 1]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { DEPTHS_2016, FLOWS, HUDSON_GAUGE } from '../src/town/records.ts';
import { buildScene, cellAt, CURVES, INFILTRATION, setRain } from '../src/town/scene.ts';
import { readStorms } from '../src/town/storms.ts';
import { json, loadTown } from './load.ts';
import { lineSection, runNative } from './native.ts';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf('--' + k);
  return i < 0 ? d : process.argv[i + 1];
};
const num = (k: string, d: number) => Number(arg(k, String(d)));

const storm = readStorms(json('storms.json'))[arg('storm', '2016')], res = num('res', 8) as 2 | 4 | 8;
const t = loadTown(res);
const s = buildScene(t.layers, t.buildings, t.surfaces, t.mainStreet, {
  infiltration: num('infil', INFILTRATION), roughness: num('rough', 1), sheet: num('sheet', 0), lowerWidth: arg('lower', '') ? num('lower', 8) : undefined,
});
const rows = t.layers.rows;
setRain(s, rows, storm);
const row = (y: number) => Math.floor((rows * res - y) / res) - s.row0;
const col = (x: number) => Math.floor(x / res) - s.col0;

const sections = FLOWS.map((f) => (f.axis === 'x'
  ? lineSection(s.nx, 'x', col(f.at), row(f.to), row(f.from))
  : lineSection(s.nx, 'y', row(f.at), col(f.from), col(f.to))));
sections.push(lineSection(s.nx, 'x', col(3290), row(3345), row(3255))); // foot of Main Street

// The stage gauge reads the stream: take the lowest cell nearby.
const gauge = cellAt(s, rows, HUDSON_GAUGE.x, HUDSON_GAUGE.y);
let bed = gauge;
for (let j = -2; j <= 2; j++)
  for (let i = -2; i <= 2; i++) {
    const q = gauge + j * s.nx + i;
    if (s.grid.z[q] < s.grid.z[bed]) bed = q;
  }

const scale = num('scale', 1) / 3.6e6, t0 = performance.now();
const minutes = Math.min(num('minutes', 1e9), storm.minutes);
const r = runNative({
  nx: s.nx, ny: s.ny, dx: res, grid: s.grid, rain: storm.a.map((v) => v * scale), rainB: storm.b.map((v) => v * scale), rainStep: 60, tEnd: minutes * 60, curves: CURVES,
  sections, probes: [bed], alpha: num('alpha', 0.5), adv: num('adv', 5), frMax: num('fr', 2),
});
const clock = (sec: number) => {
  const m = storm.startMinute + sec / 60;
  return `${Math.floor(m / 60)}:${String(Math.floor(m % 60)).padStart(2, '0')}`;
};
const took = ((performance.now() - t0) / 1000).toFixed(0);
console.log(`storm ${storm.id}  grid ${res} m  ${s.nx}x${s.ny}  ${r.dts.length * 64} steps  ${took} s  damage $${(r.J / 1e6).toFixed(1)}M`);

const out: Record<string, unknown> & { flows: object[]; depths: object[] } = { storm: storm.id, res, J: r.J, flows: [], depths: [] };
const seen = (f: (typeof FLOWS)[number]) => (storm.id === '2016' ? f.y2016 : f.y2018);
[...FLOWS.map((f) => ({ name: f.name as string, seen: seen(f) })), { name: 'Foot of Main Street', seen: NaN }].forEach((f, i) => {
  let q = 0, at = 0, v = 0, prev = 0;
  for (const e of r.series) {
    const x = Math.abs(e[2 + i]);
    v += x * (e[0] - prev);
    prev = e[0];
    if (x > q) { q = x; at = e[0]; }
  }
  const off = Number.isFinite(f.seen) ? `measured ${f.seen} (${(100 * (q / f.seen - 1)).toFixed(0)}%)` : '';
  console.log(`  ${f.name.padEnd(20)} peak ${q.toFixed(1)} m3/s at ${clock(at)}  ${off}  volume ${(v / 1000).toFixed(0)} thousand m3`);
  out.flows.push({ name: f.name, model: q, seen: f.seen, at });
});

const top = r.series.reduce((a, e) => (e[1] > a[1] ? e : a));
const feet = (d: number) => (s.grid.z[bed] + d) / 0.3048;
const over = r.series.find((e) => feet(e[1]) > HUDSON_GAUGE.bankFt);
const stage = storm.id === '2016' ? HUDSON_GAUGE.peakFt2016 : HUDSON_GAUGE.peakFt2018;
console.log(`  Hudson gauge level   peak ${feet(top[1]).toFixed(1)} ft at ${clock(top[0])}, over the bank (258 ft) at ${over ? clock(over[0]) : 'never'}; measured ${stage} ft`);

// Depths were recorded inside shops, above floors at about street level: read the water standing on
// the street in front, on the centreline of Main Street.
if (storm.id === '2016')
  for (const d of DEPTHS_2016) {
    let best = -1, near = Infinity;
    for (let i = 0; i + 1 < t.mainStreet.length; i++)
      for (let u = 0; u <= 1; u += 0.1) {
        const x = t.mainStreet[i][0] * (1 - u) + t.mainStreet[i + 1][0] * u, y = t.mainStreet[i][1] * (1 - u) + t.mainStreet[i + 1][1] * u;
        const k = cellAt(s, rows, x, y), far = Math.hypot(x - d.x, y - d.y);
        if (k >= 0 && !s.building[k] && !s.passage[k] && s.surface[k] !== 13 && far < near) { near = far; best = k; }
      }
    const deep = r.hMax[best];
    console.log(`  ${d.place.padEnd(14)} on the street ${deep.toFixed(2)} m (${near.toFixed(0)} m away)   recorded ${d.depth.toFixed(2)} m  (${d.note})`);
    out.depths.push({ place: d.place, model: deep, seen: d.depth, note: d.note });
  }

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0) * 60 * scale;
const mmA = sum(storm.a), mmB = sum(storm.b);
let left = 0, fell = 0;
for (let k = 0; k < s.nx * s.ny; k++)
  if (!s.grid.outlet[k]) {
    left += r.h[k] * res * res;
    fell += (mmA * s.grid.rainMap![k] + mmB * s.grid.rainMapB![k]) * res * res;
  }
console.log(`  rain on the live area ${(fell / 1000).toFixed(0)} thousand m3; still on the ground at the end ${(left / 1000).toFixed(0)}`);

const dump = arg('dump', '');
out.gauge = { ft: feet(top[1]), at: top[0], over: over ? over[0] : null };
if (dump) {
  mkdirSync(dump, { recursive: true });
  writeFileSync(`${dump}/meta.json`, JSON.stringify({ nx: s.nx, ny: s.ny, dx: res, ...out }));
  const maps = { hMax: r.hMax, qMax: r.qMax, tMax: r.tMax, z: s.grid.z, ground: s.ground };
  for (const [name, a] of Object.entries(maps)) writeFileSync(`${dump}/${name}.f32`, Buffer.from(a.buffer, a.byteOffset, a.byteLength));
  writeFileSync(`${dump}/building.u16`, Buffer.from(s.building.buffer));
}
