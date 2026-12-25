/** What the dam search and the final check share: the town, how dams are compared, and stored flood runs. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { siteAt, type Pond, type Site } from '../src/plan/ponds.ts';
import { damageMap } from '../src/town/damage.ts';
import { buildScene, setRain, type Scene } from '../src/town/scene.ts';
import type { StormRecord } from '../src/town/storms.ts';
import { loadTown } from './load.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const CACHE = ROOT + '.cache/';
mkdirSync(CACHE, { recursive: true });

/** Changes whenever the model, the maps, the storms or the rules for dams change, so no old run is ever mixed in. */
export const FINGERPRINT = (() => {
  const h = createHash('sha1'), out = ROOT + 'data-pipeline/out/';
  for (const f of ['tools/native/flood.c', 'tools/native/flood', 'src/town/scene.ts', 'src/town/damage.ts', 'src/town/drainage.ts', 'src/town/storms.ts', 'src/plan/ponds.ts', 'src/solver/glsl.ts', 'tools/plan.ts', 'tools/native.ts', 'tools/sites.ts', 'tools/load.ts']) h.update(readFileSync(ROOT + f));
  const m = JSON.parse(readFileSync(out + 'manifest.json', 'utf8').replaceAll('NaN', 'null'));
  for (const r of [4, 8]) for (const k of ['z16', 'building', 'surface', 'passage', 'watershed', 'water']) h.update(readFileSync(out + m.grids[r].layers[k].file));
  for (const f of ['manifest.json', 'storms.json', 'buildings.json', 'roads.json']) h.update(readFileSync(out + f));
  return h.digest('hex');
})();
export const keyOf = (what: unknown) => createHash('sha1').update(FINGERPRINT + JSON.stringify(what)).digest('hex').slice(0, 14);

/** A short name for a plan, written into every file made from it, so that the results of two plans are never shown together. */
export const planKey = (l: { id: string; cda: number }[]) => createHash('sha1').update(JSON.stringify(l.map((w) => [w.id, +w.cda.toFixed(4)]))).digest('hex').slice(0, 10);

/** Dollars of new damage: added up wherever water ends up more than 5 cm deeper than without the dams. */
export function harmed(s: Scene, before: ArrayLike<number>, after: ArrayLike<number>): number {
  const a = damageMap(s, before), b = damageMap(s, after);
  let sum = 0;
  for (let k = 0; k < a.length; k++) if (b[k] > a[k] && after[k] - before[k] > 0.05) sum += b[k] - a[k];
  return sum;
}
/** A plan may not cause more new damage than this anywhere in the town, all added up. */
export const MAX_HARM = 50000;

export const overlaps = (a: Pick<Pond, 'pool' | 'dam'>, b: Pick<Pond, 'pool' | 'dam'>) => {
  const seen = new Set([...a.pool, ...a.dam]);
  return b.dam.some((k) => seen.has(k)) || b.pool.some((k) => seen.has(k));
};

export interface Wish { id: string; x: number; y: number; height: number; volume: number; cost: number; cda: number }
export const wish = (q: Site, cda: number, s: Scene, rows: number): Wish => {
  const c = q.cell % s.nx, r = Math.floor(q.cell / s.nx);
  return { id: q.id, x: (c + s.col0 + 0.5) * s.dx, y: (rows - r - s.row0 - 0.5) * s.dx, height: q.height, volume: q.volume, cost: q.cost, cda };
};

export function town(res: 8 | 4, storm: StormRecord) {
  const t = loadTown(res), s = buildScene(t.layers, t.buildings, t.surfaces, t.mainStreet);
  setRain(s, t.layers.rows, storm);
  return { t, s, rows: t.layers.rows };
}

/** How long to run each storm: until every building has seen its deepest water. */
export const minutesOf = (storm: StormRecord) => Math.min(storm.minutes, storm.id === '2016' ? 145 : 200);

/**
 * The same dam on another grid: on the biggest stream within 20 m of where it was found, clear of the
 * dams already placed. Null if the finer ground does not allow one that holds about as much.
 */
export function place(w: Pick<Wish, 'x' | 'y' | 'height' | 'volume' | 'cda'>, s: Scene, rows: number, roads: Uint8Array, placed: Pond[] = []): Pond | null {
  const c = Math.floor(w.x / s.dx) - s.col0, r = rows - 1 - Math.floor(w.y / s.dx) - s.row0, R = Math.round(20 / s.dx);
  const near: { k: number; a: number; d: number }[] = [];
  for (let j = -R; j <= R; j++)
    for (let i = -R; i <= R; i++) {
      const k = (r + j) * s.nx + c + i;
      if (s.active[k]) near.push({ k, a: s.drain.area[k], d: Math.hypot(i, j) });
    }
  const most = Math.max(...near.map((q) => q.a));
  let best: { p: Pond; miss: number } | null = null;
  for (const q of near.filter((v) => v.a > 0.6 * most))
    for (const dh of [0, 0.5, -0.5, 1, -1]) {
      const site = siteAt(s, s.drain, q.k, w.height + dh, roads);
      if (!site || placed.some((p) => overlaps(p, site))) continue;
      const off = Math.abs(Math.log(site.volume / w.volume)), miss = off + q.d * s.dx * 0.004 + Math.abs(dh) * 0.05;
      if (off < 0.35 && (!best || miss < best.miss)) best = { p: { ...site, cda: w.cda }, miss };
    }
  return best?.p ?? null;
}

/** Runs a script as `side` children at a time, each writing one file; finished files are not made again. */
export function runner(script: string, side: number, threads: number) {
  let busy = 0, made = 0;
  const line: (() => void)[] = [];
  const next = () => { if (busy < side) line.shift()?.(); };
  return {
    get made() { return made; },
    run<T>(what: unknown, file: string): Promise<T> {
      const read = () => JSON.parse(readFileSync(file, 'utf8')) as T;
      if (existsSync(file)) return Promise.resolve(read());
      return new Promise<T>((ok, no) => {
        line.push(() => {
          busy++;
          writeFileSync(file + '.ask', JSON.stringify(what));
          const p = spawn(process.execPath, [script, '--one', file], { env: { ...process.env, OMP_NUM_THREADS: String(threads), OMP_WAIT_POLICY: 'passive' }, stdio: ['ignore', 'ignore', 'inherit'] });
          p.on('exit', (code) => { busy--; made++; next(); code === 0 && existsSync(file) ? ok(read()) : no(new Error(`run failed (${code}) for ${file}`)); });
        });
        next();
      });
    },
  };
}
