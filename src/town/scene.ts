/**
 * Turns the map layers made by data-pipeline/ into the arrays the flood solver needs:
 * ground (with buildings as solid blocks), roughness, infiltration, outlets and dollars at stake.
 */
import { CURVE_N } from '../solver/glsl.ts';
import type { Curves, GridInput } from '../solver/gpu.ts';
import { drainage, type Drainage } from './drainage.ts';
import type { StormMaps } from './storms.ts';

export interface Layers {
  rows: number;
  cols: number;
  res: number;
  z: Float32Array;
  /** 0 = none, else 1-based index into the building list */
  building: Uint16Array;
  surface: Uint8Array;
  passage: Uint8Array;
  /** 1 river, 2 pond, 3 channel draining at least 20 hectares */
  water: Uint8Array;
  watershed: Uint8Array;
}

export interface Building {
  /** corner pairs in decimetres from the domain's south-west corner */
  ring: number[];
  h: number;
  z: number;
  cls?: string;
  name?: string;
}

export interface SurfaceClass {
  name: string;
  n_deep: number;
  n_sheet: number;
  infiltration_mm_h: number;
  impervious: number;
}

/**
 * Set on the 2016 flood alone, like the lower stream's width and the valley-floor rule below (docs/METHODS.md):
 * open ground soaks up three times the constant rate in the soil table. It stands in for the larger early losses of
 * dry July soil.
 */
export const INFILTRATION = 3;

export interface SceneOptions {
  /** multiplies infiltration on open ground */
  infiltration?: number;
  /** multiplies Manning's n away from paved ground */
  roughness?: number;
  /** share of the way from the deep-flow n (0) to the thin-sheet n (1) on slopes */
  sheet?: number;
  /** width of the stream below the meeting of the two branches, m */
  lowerWidth?: number;
}

export interface Scene {
  nx: number;
  ny: number;
  dx: number;
  /** offset of the cropped window in the full map */
  col0: number;
  row0: number;
  grid: GridInput;
  /** bare ground, without the building blocks */
  ground: Float32Array;
  /** 1 carved open, 2 carved with a building above */
  passage: Uint8Array;
  /** 1 where the model is live */
  active: Uint8Array;
  /** height above the nearest stream within VALLEY_REACH, m; Infinity further away */
  above: Float32Array;
  /** 1 on stream channels draining at least 20 hectares */
  channel: Uint8Array;
  /** building id per cell (0 none), and value of each building in dollars (by id - 1) */
  building: Uint16Array;
  value: Float32Array;
  business: Uint8Array;
  surface: Uint8Array;
  drain: Drainage;
}

/**
 * Openings under roads and buildings are carved one cell wide. Below the meeting of the Hudson and
 * Tiber branches (more than 5 km2 upstream) the stream is widened to LOWER_WIDTH metres. This was
 * set on the 2016 flood: with a 4 m slot the model left 2.5 m of water at shops that recorded 0.15
 * to 0.6 m. The 8 m grid needs two cells, because one-cell channels lose too much speed at corners.
 */
const LOWER_AREA = 5e6, LOWER_WIDTH: Record<number, number> = { 2: 8, 4: 8, 8: 16 };

/**
 * Only buildings on a valley floor count as damage: within 120 m of a stream and less than 4 m
 * above it. The model has no storm drains, so puddles against uphill houses mean nothing.
 */
const VALLEY_REACH = 120, VALLEY_RISE = 4;

/** Height added to building cells: more than any flood here, so water goes around them. */
const BLOCK = 6;

// ---------------------------------------------------------------- dollars

/** 2022 replacement cost (Hazus 6.1, Tables 6-2 and 6-3) carried to 2026 with the ENR index. */
const USD_M2 = { home: 1430 * 1.1, shop: 1438 * 1.1 };
/** Sheds, garages and the like do not count. */
const NO_VALUE = new Set(['garage', 'garages', 'shed', 'roof', 'outbuilding', 'silo', 'shelter', 'parking', 'farm_auxiliary', 'barn']);
const HOMES = new Set(['house', 'terrace', 'apartments', 'residential', 'detached', 'bungalow']);
const SHOPS = new Set(['retail', 'commercial', 'office', 'entertainment', 'industrial', 'service', 'medical', 'post_office', 'civic', 'public']);

const area = (r: number[]) => {
  let a = 0;
  for (let i = 0, n = r.length; i < n; i += 2) a += r[i] * r[(i + 3) % n] - r[(i + 2) % n] * r[i + 1];
  return Math.abs(a) / 200; // dm2 -> m2
};

export function valueOf(b: Building, nearMainStreet: boolean): { usd: number; business: boolean } {
  const m2 = area(b.ring);
  if (NO_VALUE.has(b.cls ?? '') || m2 < 30) return { usd: 0, business: false };
  const business = SHOPS.has(b.cls ?? '') || (!HOMES.has(b.cls ?? '') && nearMainStreet);
  // Shops: ground floor only (structure). Homes: all floors, up to three.
  const floors = Math.min(Math.max(Math.round(b.h / 3.2), 1), 3);
  return { usd: business ? m2 * USD_M2.shop : m2 * floors * USD_M2.home, business };
}

const FT = 0.3048;
/** USACE EGM 01-03, two or more storeys, no basement: structure + contents, % of structure value, from -1 ft. */
const HOME = [4.0, 14.3, 23.9, 33.1, 41.8, 49.9, 57.5, 64.6, 71.2, 77.2, 82.7, 87.7, 92.1, 96.1, 99.4, 102.3, 104.6, 106.4];
/** USACE Galveston average retail (COM1): structure % + contents % (contents worth 100% of structure), from 0 ft. */
const SHOP = [3, 35, 56, 72, 86, 98, 106, 111, 117, 122, 127, 132, 138, 143, 147, 150, 154, 157];

const interp = (y: number[], x: number) => {
  if (x <= 0) return y[0];
  const i = Math.min(Math.floor(x), y.length - 2);
  return y[i] + (y[i + 1] - y[i]) * Math.min(x - i, 1);
};

/**
 * Share of value lost against depth above the ground outside. Homes: first floor 0.3 m up.
 * Shops: floor at street level. Below 0.15 m nothing is counted: that is runoff, not a flood.
 */
export const CURVES: Curves = (() => {
  const step = 0.15;
  const table = (f: (d: number) => number) => Array.from({ length: CURVE_N }, (_, i) => (i <= 1 ? 0 : f(i * step) / 100));
  return { step, home: table((d) => interp(HOME, (d - 0.3) / FT + 1)), business: table((d) => interp(SHOP, d / FT)) };
})();

// ---------------------------------------------------------------- scene

/** Height of each cell above the nearest stream cell, searching outwards ring by ring. */
function heightAboveStream(z: Float32Array, channel: Uint8Array, nx: number, ny: number, reach: number): Float32Array {
  const near = new Int32Array(z.length).fill(-1), dist = new Float32Array(z.length).fill(Infinity);
  let front: number[] = [];
  channel.forEach((c, k) => { if (c) { near[k] = k; dist[k] = 0; front.push(k); } });
  while (front.length) {
    const next: number[] = [];
    for (const k of front) {
      const s = near[k], sx = s % nx, sy = Math.floor(s / nx), x = k % nx, y = Math.floor(k / nx);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = x + dx, b = y + dy, q = b * nx + a;
        if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
        const d = Math.hypot(a - sx, b - sy);
        if (d <= reach && d < dist[q] - 1e-6) { dist[q] = d; near[q] = s; next.push(q); }
      }
    }
    front = next;
  }
  return Float32Array.from(z, (v, k) => (near[k] < 0 ? Infinity : v - z[near[k]]));
}

export function buildScene(
  L: Layers, buildings: Building[], surfaces: Record<string, SurfaceClass>, mainStreet: [number, number][], opt: SceneOptions = {},
): Scene {
  const { infiltration = INFILTRATION, roughness = 1, sheet = 0, lowerWidth = LOWER_WIDTH[L.res] ?? 8 } = opt;
  // Window: the watershed plus a margin.
  let r0 = L.rows, r1 = 0, c0 = L.cols, c1 = 0;
  for (let r = 0; r < L.rows; r++)
    for (let c = 0; c < L.cols; c++)
      if (L.watershed[r * L.cols + c]) { r0 = Math.min(r0, r); r1 = Math.max(r1, r); c0 = Math.min(c0, c); c1 = Math.max(c1, c); }
  const pad = Math.ceil(24 / L.res);
  r0 = Math.max(r0 - pad, 0); c0 = Math.max(c0 - pad, 0);
  r1 = Math.min(r1 + pad, L.rows - 1); c1 = Math.min(c1 + pad, L.cols - 1);
  const nx = c1 - c0 + 1, ny = r1 - r0 + 1, m = nx * ny;
  const crop = <T extends Float32Array | Uint16Array | Uint8Array>(a: T): T => {
    const o = new (a.constructor as new (n: number) => T)(m);
    for (let r = 0; r < ny; r++) o.set(a.subarray((r + r0) * L.cols + c0, (r + r0) * L.cols + c0 + nx), r * nx);
    return o;
  };
  const ground = crop(L.z), building = crop(L.building), surface = crop(L.surface), passage = crop(L.passage), shed = crop(L.watershed);
  const channel = crop(L.water).map((w) => (w === 3 ? 1 : 0));
  const shut = shed.map((w) => 1 - w);
  const drain = drainage(ground, shut, nx, ny);
  const wide = Math.max(1, Math.round(lowerWidth / L.res));
  for (const k of drain.order) {
    if (drain.area[k] * L.res * L.res < LOWER_AREA || (!channel[k] && !passage[k])) continue;
    for (let j = 0; j < wide; j++)
      for (let i = 0; i < wide; i++) {
        const q = k + j * nx + i;
        if ((i || j) && q < m && ground[q] > ground[k]) { ground[q] = ground[k]; passage[q] = building[q] ? 2 : 1; }
      }
  }
  const above = heightAboveStream(ground, channel, nx, ny, Math.ceil(VALLEY_REACH / L.res));

  // Live cells: the watershed grown by two cells, and further at the mouth so that water can
  // spread over the whole foot of Main Street before it leaves into the river.
  const active = shed.slice();
  for (let g = 0; g < 2; g++) {
    const a = active.slice();
    for (let r = 1; r < ny - 1; r++)
      for (let c = 1; c < nx - 1; c++) {
        const k = r * nx + c;
        if (a[k - 1] || a[k + 1] || a[k - nx] || a[k + nx]) active[k] = 1;
      }
  }

  const z = ground.slice(), n = new Float32Array(m), f = new Float32Array(m), outlet = new Uint8Array(m);
  for (let k = 0; k < m; k++) {
    const s = surfaces[surface[k]];
    if (!active[k]) outlet[k] = 1;
    if (building[k] && passage[k] !== 2) z[k] += BLOCK;
    const paved = s.impervious === 1;
    n[k] = paved ? s.n_deep : (s.n_deep + sheet * (s.n_sheet - s.n_deep)) * roughness;
    f[k] = (s.infiltration_mm_h * infiltration) / 3.6e6;
    if (building[k] && passage[k] === 2) { n[k] = 0.045; f[k] = 0; }
  }

  // Dollars: each building's value is shared equally by the open cells along its walls.

  const value = new Float32Array(buildings.length), business = new Uint8Array(buildings.length);
  const wall = new Map<number, Set<number>>();
  for (let r = 1; r < ny - 1; r++)
    for (let c = 1; c < nx - 1; c++) {
      const k = r * nx + c, id = building[k];
      if (!id) continue;
      for (const q of [k - 1, k + 1, k - nx, k + nx])
        if (!building[q] && !passage[q] && active[q] && surface[q] !== 13 && surface[q] !== 1 && above[q] < VALLEY_RISE) {
          if (!wall.has(id)) wall.set(id, new Set());
          wall.get(id)!.add(q);
        }
    }
  const weight = new Float32Array(2 * m);
  buildings.forEach((b, i) => {
    let x = 0, y = 0;
    for (let q = 0; q < b.ring.length; q += 2) { x += b.ring[q]; y += b.ring[q + 1]; }
    x = (2 * x) / b.ring.length / 10; y = (2 * y) / b.ring.length / 10;
    const near = mainStreet.some(([mx, my]) => (mx - x) ** 2 + (my - y) ** 2 < 30 ** 2);
    const v = valueOf(b, near);
    value[i] = v.usd;
    business[i] = v.business ? 1 : 0;
    const cells = wall.get(i + 1);
    if (!cells || !v.usd) return;
    for (const q of cells) weight[2 * q + (v.business ? 1 : 0)] += v.usd / cells.size;
  });

  return { nx, ny, dx: L.res, col0: c0, row0: r0, grid: { z, n, f, outlet, weight }, ground, passage, active, above, channel, building, value, business, surface, drain };
}

/** Spreads a storm's two coarse rain maps over the scene, bilinearly. */
export function setRain(s: Scene, rows: number, maps: StormMaps): void {
  if (!maps.x.length) { // the same rain everywhere
    s.grid.rainMap = new Float32Array(s.nx * s.ny).fill(1);
    s.grid.rainMapB = new Float32Array(s.nx * s.ny);
    return;
  }
  const { x: xs, y: ys } = maps, step = xs[1] - xs[0], w = xs.length;
  const spread = (a: number[]) => {
    const o = new Float32Array(s.nx * s.ny);
    for (let r = 0; r < s.ny; r++) {
      const v = Math.min(Math.max(((rows - (r + s.row0) - 0.5) * s.dx - ys[0]) / step, 0), ys.length - 1.001), j = Math.floor(v), fv = v - j;
      for (let c = 0; c < s.nx; c++) {
        const u = Math.min(Math.max(((c + s.col0 + 0.5) * s.dx - xs[0]) / step, 0), w - 1.001), i = Math.floor(u), fu = u - i;
        o[r * s.nx + c] = (1 - fv) * ((1 - fu) * a[j * w + i] + fu * a[j * w + i + 1]) + fv * ((1 - fu) * a[(j + 1) * w + i] + fu * a[(j + 1) * w + i + 1]);
      }
    }
    return o;
  };
  s.grid.rainMap = spread(maps.A);
  s.grid.rainMapB = spread(maps.B);
}

/** Cell index in the cropped scene for a map position in metres from the domain's south-west corner. */
export function cellAt(s: Scene, rows: number, x: number, y: number): number {
  const c = Math.floor(x / s.dx) - s.col0, r = Math.floor((rows * s.dx - y) / s.dx) - s.row0;
  return c < 0 || r < 0 || c >= s.nx || r >= s.ny ? -1 : r * s.nx + c;
}
