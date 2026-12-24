/**
 * Dry ponds: an earth dam across a valley with a pipe at the bottom. Small floods pass through the
 * pipe; big ones back up behind the dam and drain away afterwards; anything beyond that flows over
 * the crest. This file finds every place the terrain allows one, prices it, and estimates what it
 * would save from a single backward run of the flood model.
 */
import type { GridInput, GpuLink } from '../solver/gpu.ts';
import { drainage, type Drainage } from '../town/drainage.ts';
import type { Scene } from '../town/scene.ts';

export interface Pond {
  id: string;
  /** stream cell the dam stands on */
  cell: number;
  /** cells raised to the crest */
  dam: number[];
  /** length along the crest, m */
  length: number;
  crest: number;
  height: number;
  /** cells that can hold water */
  pool: number[];
  volume: number;
  /** stream cells just above and below the dam, joined by the pipe */
  up: number;
  below: number;
  /** pipe opening, m2 (with discharge coefficient) */
  cda: number;
  /** upstream area, hectares */
  hectares: number;
  cost: number;
}

/** Everything about a site that does not depend on the pipe. */
export type Site = Omit<Pond, 'cda'> & { faces: [number, number][]; stage: { z: number[]; v: number[] } };

export const G2 = 2 * 9.81;
const MAX_LINE = 200, MAX_POOL_M2 = 60000;

/**
 * Cost in 2026 dollars. Storage at $330/m3, in line with Ellicott City's finished ponds ($284 to
 * $339/m3), plus the earth in the dam at $75/m3 (Maryland contract prices for fill).
 */
export const STORAGE_USD = 330, FILL_USD = 75;

export function pondCost(volume: number, dam: number[], z: ArrayLike<number>, crest: number, length: number): number {
  let fill = 0;
  for (const k of dam) {
    const h = Math.max(crest - z[k], 0);
    fill += (length / dam.length) * h * (4 + 2.5 * h); // 4 m wide top, sides 1 in 2.5
  }
  return volume * STORAGE_USD + fill * FILL_USD;
}

const DIRS: [number, number][] = [[1, 0], [0, 1], [1, 1], [1, -1]];

/** Water this deep against a building (m) at full pool rules a site out. */
const AT_WALL = 0.15;

/**
 * Tries to build a dam of the given height at stream cell k; null if the ground does not allow it.
 * A dam has to stand between natural slopes: not in a culvert, not against a road bank (which is no
 * dam and must not be used as one), not on or beside a building.
 */
export function siteAt(s: Scene, d: Drainage, k: number, height: number, roads: Uint8Array): Site | null {
  const { nx, ny, dx, ground: z, building, active, passage, value } = s;
  if (passage[k]) return null;
  const made = (q: number) => roads[q] || passage[q] || building[q];
  const around = (q: number) => [q - 1, q + 1, q - nx, q + nx];
  // Direction of flow over a few cells either side.
  let b = k, a = k;
  for (let i = 0; i < 4 && d.down[b] >= 0; i++) b = d.down[b];
  const upstreamOf = (c: number) => {
    let best = -1;
    for (const q of [c - 1, c + 1, c - nx, c + nx]) if (d.down[q] === c && (best < 0 || d.area[q] > d.area[best])) best = q;
    return best;
  };
  for (let i = 0; i < 4; i++) { const u = upstreamOf(a); if (u < 0) return null; a = u; }
  const fx = (b % nx) - (a % nx), fy = Math.floor(b / nx) - Math.floor(a / nx), fl = Math.hypot(fx, fy) || 1;
  const crest = z[k] + height;
  let dam: number[] | null = null, length = Infinity;
  for (const [ex, ey] of DIRS) {
    const el = Math.hypot(ex, ey);
    if (Math.abs((ex * fx + ey * fy) / (el * fl)) > 0.72) continue;
    const line = [k];
    let ok = true;
    for (const sgn of [1, -1]) {
      for (let i = 1; ; i++) {
        const x = (k % nx) + sgn * i * ex, y = Math.floor(k / nx) + sgn * i * ey;
        if (x < 1 || y < 1 || x >= nx - 1 || y >= ny - 1 || !active[y * nx + x] || i * el * dx > MAX_LINE) { ok = false; break; }
        const q = y * nx + x;
        if (z[q] >= crest) {
          // The slope the dam ties into, two cells deep.
          if (made(q) || made(q + sgn * (ey * nx + ex))) ok = false;
          break;
        }
        line.push(q);
      }
      if (!ok) break;
    }
    const long = line.length * el * dx;
    if (ok && long <= MAX_LINE && long < length) { dam = line; length = long; }
  }
  if (!dam) return null;
  const inDam = new Set(dam);
  if (dam.some((c) => made(c) || around(c).some((q) => building[q]))) return null;
  // The pool: everything below the crest that connects to the stream above the dam.
  let up = upstreamOf(k);
  while (up >= 0 && inDam.has(up)) up = upstreamOf(up);
  let below = d.down[k];
  while (below >= 0 && inDam.has(below)) below = d.down[below];
  if (up < 0 || below < 0) return null;
  const pool = [up], seen = new Set([up]);
  let roadCells = 0;
  for (let i = 0; i < pool.length; i++) {
    const c = pool[i];
    if (c === below || !active[c] || building[c] || pool.length * dx * dx > MAX_POOL_M2) return null;
    if (roads[c] && ++roadCells > 3) return null;
    if (crest - z[c] > AT_WALL && around(c).some((q) => building[q] && value[building[q] - 1] > 0)) return null;
    for (const q of around(c)) if (!seen.has(q) && !inDam.has(q) && z[q] < crest) { seen.add(q); pool.push(q); }
  }
  const zs = pool.map((c) => z[c]).sort((p, q) => p - q);
  const stage = { z: [] as number[], v: [] as number[] };
  for (let i = 0; i <= 24; i++) {
    const level = z[k] + (height * i) / 24;
    let v = 0;
    for (const g of zs) { if (g >= level) break; v += level - g; }
    stage.z.push(level);
    stage.v.push(v * dx * dx);
  }
  const volume = stage.v[24];
  const faces: [number, number][] = [];
  for (const c of dam) for (const q of [c - 1, c + 1, c - nx, c + nx]) if (seen.has(q)) faces.push([q, c]);
  return {
    id: `${k}:${height}`, cell: k, dam, length, crest, height, pool, volume, up, below, faces, stage,
    hectares: (d.area[k] * dx * dx) / 1e4, cost: pondCost(volume, dam, z, crest, length),
  };
}

/** Every workable dam site on streams draining at least `minHa`, sampled along the channel. */
export function findSites(s: Scene, roads: Uint8Array, d: Drainage, minHa = 15, spacing = 40, heights = [3, 4, 5, 6, 7]): Site[] {
  const found: Site[] = [], gap = Math.max(1, Math.round(spacing / s.dx)), min = (minHa * 1e4) / (s.dx * s.dx);
  const step = new Int32Array(s.nx * s.ny); // cells from the outlet, for even spacing
  for (const k of d.order) {
    if (d.down[k] >= 0) step[k] = step[d.down[k]] + 1;
    if (!s.active[k] || d.area[k] < min || step[k] % gap) continue;
    for (const h of heights) {
      const site = siteAt(s, d, k, h, roads);
      if (site && site.volume >= 1500) found.push(site);
    }
  }
  return found;
}

/** Height of water above the stream bed for a stored volume; above the crest the pool keeps widening. */
function depthOf(st: Site['stage'], v: number): number {
  const n = st.v.length - 1, top = (st.v[n] - st.v[n - 1]) / (st.z[n] - st.z[n - 1]);
  if (v >= st.v[n]) return st.z[n] - st.z[0] + (v - st.v[n]) / Math.max(top, 1);
  let i = 0;
  while (st.v[i + 1] <= v) i++;
  return st.z[i] - st.z[0] + ((st.z[i + 1] - st.z[i]) * (v - st.v[i])) / Math.max(st.v[i + 1] - st.v[i], 1e-9);
}

/** Volume standing on the pond site when the water is d metres deep at the dam. */
function volumeOf(st: Site['stage'], d: number): number {
  const n = st.v.length - 1, x = (Math.max(d, 0) / (st.z[n] - st.z[0])) * n, i = Math.min(Math.floor(x), n - 1);
  return st.v[i] + (st.v[i + 1] - st.v[i]) * (x - i);
}

/** Broad-crested weir, m3/s per metre of dam at 1 m head. */
const WEIR = 1.7;

/**
 * Works out what a pond would do to the flow recorded at its site without it: `flow` past the dam
 * line and water `depth` there. Returns the flow held back (+) or given back (-) in each interval,
 * m3/s. The valley floor already holds water during a flood, so only storage beyond that counts.
 */
export function route(site: Site, cda: number, flow: ArrayLike<number>, depth: ArrayLike<number>, dts: ArrayLike<number>): Float64Array {
  const cut = new Float64Array(flow.length), length = site.length;
  let v = 0, before = 0;
  for (let i = 0; i < flow.length; i++) {
    const natural = volumeOf(site.stage, depth[i]), inflow = flow[i] + (natural - before) / dts[i];
    before = natural;
    const n = Math.max(1, Math.ceil(dts[i] / 2)), dt = dts[i] / n;
    let out = 0;
    for (let j = 0; j < n; j++) {
      const d = depthOf(site.stage, v), over = d - site.height;
      let q = cda * Math.sqrt(G2 * Math.max(d, 0)) + (over > 0 ? WEIR * length * over * Math.sqrt(over) : 0);
      q = Math.min(q, Math.max(v / dt + inflow, 0));
      v = Math.max(v + (inflow - q) * dt, 0);
      out += q / n;
    }
    cut[i] = flow[i] - out;
  }
  return cut;
}

/** First-order saving in dollars: harm of each cubic metre at the site x flow taken out, summed over the storm. */
export function estimate(cut: ArrayLike<number>, harmPerM3: ArrayLike<number>, dts: ArrayLike<number>): number {
  let b = 0;
  for (let i = 0; i < cut.length; i++) b += cut[i] * harmPerM3[i] * dts[i];
  return b;
}

/** Pipe sizes tried at each site, as shares of the peak inflow passed when the pond is full. */
export const PIPE_SHARES = [0.1, 0.2, 0.3, 0.45, 0.6, 0.75];

export const pipeFor = (site: Site, passes: number) => passes / Math.sqrt(G2 * site.height);

/** The ground, roughness and links with the ponds built. */
export function build(s: Scene, base: GridInput, ponds: Pond[]): GridInput {
  const z = base.z.slice(), f = base.f.slice(), links: GpuLink[] = [...(base.links ?? [])];
  for (const p of ponds) {
    for (const k of p.dam) { z[k] = Math.max(z[k], p.crest); f[k] = 0; }
    links.push({ a: p.up, b: p.below, cda: p.cda, za: s.ground[p.up], zb: s.ground[p.below] });
  }
  return { ...base, z, f, links };
}

export { drainage };
