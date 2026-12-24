/**
 * Writes the files the web app loads into public/data.
 *   node tools/export.ts town                       terrain, model outline, pictures, storms
 *   node tools/export.ts flood 2016 --res 4         a flood as a film of depths
 *   node tools/export.ts back 2016 --res 4          the backward run as a film, and the bucket map
 * Films are frames of one byte per cell, each gzipped by itself so the app can fetch and unpack
 * them in order. Depth is stored as 255 sqrt(d / 8 m), harm on a log scale.
 */
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { FULL_DEPTH, HARM_HI, HARM_LO } from '../src/app/scales.ts';
import { HUDSON_GAUGE } from '../src/town/records.ts';
import { build, type Pond } from '../src/plan/ponds.ts';
import { SOAK_COST, SOAK_FASTEST, soakLots, soakRate } from '../src/plan/soak.ts';
import { damage } from '../src/town/damage.ts';
import { cellAt, CURVES } from '../src/town/scene.ts';
import { readStorms } from '../src/town/storms.ts';
import { json } from './load.ts';
import { runNative } from './native.ts';
import { town } from './plan.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url)), DATA = ROOT + 'public/data/';
const arg = (k: string, d: string) => {
  const i = process.argv.indexOf('--' + k);
  return i < 0 ? d : process.argv[i + 1];
};
const pack = (b: Uint8Array) => gzipSync(Buffer.from(b.buffer, b.byteOffset, b.byteLength), { level: 9 });
const save = (name: string, b: Buffer | string) => {
  mkdirSync(DATA, { recursive: true });
  writeFileSync(DATA + name, b);
  console.log(`  ${name}  ${(b.length / 1000).toFixed(0)} kB`);
};

export const depthByte = (d: number) => (d < 0.03 ? 0 : Math.min(255, Math.max(1, Math.round(255 * Math.sqrt(d / FULL_DEPTH)))));
const harmByte = (v: number) => (v < HARM_LO ? 0 : Math.min(255, 1 + Math.round((254 * Math.log(v / HARM_LO)) / Math.log(HARM_HI / HARM_LO))));

/** One file: length of a JSON header (4 bytes), the header, then the gzipped frames back to back. */
function film(name: string, head: object, frames: Uint8Array[]): void {
  const parts = frames.map((f) => pack(f)), text = Buffer.from(JSON.stringify({ ...head, sizes: parts.map((p) => p.length) })), n = Buffer.alloc(4);
  n.writeUInt32LE(text.length);
  save(name, Buffer.concat([n, text, ...parts]));
}

/** Differences between neighbours, low bytes then high bytes: compresses terrain far better than heights. */
function delta(a: Uint16Array, cols: number): Uint8Array {
  const b = new Uint8Array(2 * a.length);
  for (let k = 0; k < a.length; k++) {
    const d = (a[k] - (k % cols ? a[k - 1] : k ? a[k - cols] : 0)) & 65535;
    b[k] = d & 255;
    b[a.length + k] = d >> 8;
  }
  return b;
}

function exportTown(): void {
  const shape = json('web/shape.json'), storm = readStorms(json('storms.json'))['2016'];
  mkdirSync(DATA, { recursive: true });
  for (const f of ['base.webp', 'detail.webp']) copyFileSync(ROOT + 'data-pipeline/out/web/' + f, DATA + f);
  // Terrain at 4 m over the frame of the base picture. Ground only: buildings are drawn as solids.
  const { x0, y0, x1, y1 } = shape.base, { s, t } = town(4, storm), L = t.layers;
  const cols = (x1 - x0) / 4, rows = (y1 - y0) / 4, z = new Uint16Array(cols * rows);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const C = c + x0 / 4, R = r + (6144 - y1) / 4, i = C - s.col0, j = R - s.row0;
      const v = i >= 0 && j >= 0 && i < s.nx && j < s.ny ? s.ground[j * s.nx + i] : L.z[R * L.cols + C];
      z[r * cols + c] = Math.round((v - 28) / 0.0025);
    }
  save('terrain.gzb', pack(delta(z, cols)));
  // Layers the live model needs, at 8 m.
  const m = t.manifest, g = m.grids[8].layers, files: Record<string, string> = {};
  for (const k of ['z16', 'building', 'surface', 'passage', 'water', 'watershed']) {
    files[k] = `sim-${k}.gzb`;
    copyFileSync(ROOT + 'data-pipeline/out/' + g[k].file, DATA + files[k]);
  }
  // Buildings: outline in decimetres, height, foot, class, name.
  const b = json('buildings.json');
  save('buildings.json', JSON.stringify(b.buildings.slice(0, b.in_grid).map((q: any) => [q.ring, q.h, q.z, q.cls ?? '', q.name ?? ''])));
  save('town.json', JSON.stringify({
    shape, terrain: { cols, rows, res: 4, x0, y0, scale: 0.0025, offset: 28 },
    sim: { cols: m.grids[8].cols, rows: m.grids[8].rows, res: 8, files, scale: g.z16.decode.scale, offset: g.z16.decode.offset },
    surfaces: m.surfaces, mainStreet: t.mainStreet.map((p) => p.map((v) => Math.round(v * 10) / 10)), storms: json('storms.json'),
  }));
}

/** Runs a flood, with any dams built, and writes it as a film. */
export function filmOf(id: string, res: 4 | 8, ponds: Pond[] = [], name = '', back = false): void {
  const storm = readStorms(json('storms.json'))[id], every = Number(arg('every', '2'));
  const { s, rows } = town(res, storm), minutes = Math.min(storm.minutes, Number(arg('minutes', id === '2016' ? '145' : '200')));
  const snaps = Array.from({ length: Math.floor(minutes / every) + 1 }, (_, i) => i * every * 60).slice(back ? 0 : 1);
  // Water at two places: the street in the middle of lower Main Street, and the Hudson gauge.
  const street = cellAt(s, rows, 3228, 3290), g0 = cellAt(s, rows, HUDSON_GAUGE.x, HUDSON_GAUGE.y);
  let bed = g0;
  for (let j = -2; j <= 2; j++)
    for (let i = -2; i <= 2; i++) if (s.grid.z[g0 + j * s.nx + i] < s.grid.z[bed]) bed = g0 + j * s.nx + i;
  const rate = (a: number[]) => a.map((v) => v / 3.6e6);
  const r = runNative({
    nx: s.nx, ny: s.ny, dx: res, grid: build(s, s.grid, ponds), rain: rate(storm.a), rainB: rate(storm.b), rainStep: 60, tEnd: minutes * 60,
    curves: CURVES, gradient: back, snaps, probes: [street, bed], alpha: 0.5,
  });
  // Damage so far at every frame: dollars, and the share of its value each building has lost.
  const top = new Float32Array(s.nx * s.ny), cost: number[] = [], hurt: Record<number, number[]> = {};
  r.snaps.forEach((h, i) => {
    const last = i === r.snaps.length - 1;
    for (let k = 0; k < top.length; k++) top[k] = last ? r.hMax[k] : Math.max(top[k], h[k]);
    const d = damage(s, top);
    cost.push(Math.round(d.usd));
    d.share.forEach((v, b) => { if (v > 0.01) (hurt[b] ??= new Array(r.snaps.length).fill(0))[i] = Math.round(100 * v); });
  });
  const head = {
    cost, hurt,
    storm: id, title: storm.title, startMinute: storm.startMinute, every, first: snaps[0] / 60, cols: s.nx, rows: s.ny, res, damage: r.J,
    x0: s.col0 * res, y1: 6144 - s.row0 * res,
    levels: r.series.filter((_, i) => i % Math.ceil(r.series.length / 400) === 0).map((e) => [Math.round(e[0]), +e[1].toFixed(2), +e[2].toFixed(2)]),
  };
  console.log(`damage $${(r.J / 1e6).toFixed(1)}M`);
  if (!back) {
    film(name || `flood-${id}.film`, head, r.snaps.map((h) => Uint8Array.from(h, depthByte)));
    if (!ponds.length) save(`peak-${id}.gzb`, pack(Uint8Array.from(r.hMax, depthByte)));
    return;
  }
  // $ per m3 of rain that landed on the cell
  const total = (a: number[]) => a.slice(0, minutes).reduce((q, v) => q + v / 60, 0), mmA = total(storm.a), mmB = total(storm.b);
  const vol = Float32Array.from(s.ground, (_, k) => ((mmA * s.grid.rainMap![k] + mmB * s.grid.rainMapB![k]) / 1000) * res * res);
  const rained = Uint8Array.from(vol, (v, k) => (s.active[k] && v > 0 ? 1 : 0)), perRain = (a: Float32Array) => a.map((v, k) => (rained[k] ? v / vol[k] : 0));
  const price = perRain(r.maps.rain);
  // The moving pictures of the backward run are kept on 8 m cells to save download; the final map is not.
  const half = res === 4, nx = half ? Math.ceil(s.nx / 2) : s.nx, ny = half ? Math.ceil(s.ny / 2) : s.ny;
  const small = (a: Float32Array, on: (k: number) => boolean) => {
    if (!half) return Uint8Array.from(a, (v, k) => (on(k) ? harmByte(v) : 0));
    const o = new Uint8Array(nx * ny);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        let sum = 0, n = 0;
        for (let q = 0; q < 4; q++) { const c = 2 * i + (q & 1), d = 2 * j + (q >> 1), k = d * s.nx + c; if (c < s.nx && d < s.ny && on(k)) { sum += Math.max(a[k], 0); n++; } }
        if (n) o[j * nx + i] = harmByte(sum / n);
      }
    return o;
  };
  const coarse = { ...head, cols: nx, rows: ny, res: 8 };
  film(`back-${id}.film`, coarse, r.stain.map((a) => small(perRain(a), (k) => rained[k] > 0)));
  film(`wave-${id}.film`, coarse, r.wave.map((a, i) => small(a.map((v) => v / (res * res)), (k) => r.snaps[i][k] > 0.03)));
  save(`bucket-${id}.gzb`, pack(Uint8Array.from(price, harmByte)));
  // The same backward run prices soaking capacity. Rebuild the best million dollars of car park and run the storm again.
  // A real bed takes the first 212 mm as fast as it comes and is then full. The model has no memory of that, so it runs
  // twice: with the bed filling evenly over the storm, and taking in water as fast as it comes with no limit.
  const lots = soakLots(s, r.maps.drain, 1e6);
  const soaked = (speed: number) => {
    const f = s.grid.f.slice();
    for (const k of lots) f[k] = Math.max(f[k], speed);
    return r.J - runNative({ nx: s.nx, ny: s.ny, dx: res, grid: { ...s.grid, f }, rain: rate(storm.a), rainB: rate(storm.b), rainStep: 60, tEnd: minutes * 60, curves: CURVES, alpha: 0.5 }).J;
  };
  const soak = { area: lots.length * res * res, cost: lots.length * res * res * SOAK_COST, saved: soaked(soakRate(minutes * 60)), most: soaked(SOAK_FASTEST) };
  console.log(`permeable car parks: ${(soak.area / 1e4).toFixed(2)} ha for $${(soak.cost / 1e6).toFixed(2)}M save $${(soak.saved / 1e3).toFixed(0)}k to $${(soak.most / 1e3).toFixed(0)}k`);
  // For the text: how unequal is it?
  const order = [...price.keys()].filter((k) => rained[k]).sort((a, b) => price[b] - price[a]);
  let harm = 0, all = 0, volume = 0;
  for (const k of order) { all += price[k] * vol[k]; volume += vol[k]; }
  const share: number[] = [];
  order.forEach((k, i) => {
    harm += price[k] * vol[k];
    if (i % Math.ceil(order.length / 100) === 0) share.push(+(harm / all).toFixed(4));
  });
  save(`bucket-${id}.json`, JSON.stringify({ cols: s.nx, rows: s.ny, res, x0: s.col0 * res, y1: 6144 - s.row0 * res, damage: r.J, total: all, volume, cells: order.length, steps: r.dts.length * 64, soak, shareOfHarmByShareOfLand: share }));
}

if (process.argv[1].endsWith('export.ts')) {
  const what = process.argv[2], res = Number(arg('res', '4')) as 4 | 8;
  if (what === 'town') exportTown();
  if (what === 'flood') filmOf(process.argv[3], res);
  if (what === 'back') filmOf(process.argv[3], res, [], '', true);
}
