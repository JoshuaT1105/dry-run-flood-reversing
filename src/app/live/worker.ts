/**
 * The flood model, running on the visitor's own graphics card, off the main thread.
 * Messages in: init, sites, put, probe, run, stop. Messages out: ready, progress, frame, done, failed.
 */
import { build, drainage, findSites, pipeFor, siteAt, type Pond, type Site } from '../../plan/ponds.ts';
import { FloodGpu, type GridInput } from '../../solver/gpu.ts';
import { damage } from '../../town/damage.ts';
import { buildScene, CURVES, setRain, type Building, type Layers, type Scene } from '../../town/scene.ts';
import { evenStorm, rainOf, readStorms, type StormRecord } from '../../town/storms.ts';
import { getBuildings, getBytes, type TownFile } from '../data.ts';
import type { Spot } from '../link.ts';
import { FULL_DEPTH, HARM_HI, HARM_LO } from '../scales.ts';
import type { FromWorker, PondBrief, ToWorker } from './protocol.ts';

let scene: Scene, storms: Record<string, StormRecord>, roads: Uint8Array, gpu: FloodGpu | null = null, gl: WebGL2RenderingContext | null = null;
let rowsTotal = 0, run = 0;
/** ends the backward sweep that is under way and gives its graphics memory back */
let quit = () => {};
const ponds = new Map<string, Pond>();

const post = (m: FromWorker, move: Transferable[] = []) => (self as unknown as Worker).postMessage(m, move);
const pause = () => new Promise<void>((r) => setTimeout(r, 0));

const depthByte = (d: number) => (d < 0.03 ? 0 : Math.min(255, 1 + (255 * Math.sqrt(d / FULL_DEPTH)) | 0));

const brief = (p: Pond): PondBrief => {
  const x = (k: number) => ((k % scene.nx) + scene.col0 + 0.5) * scene.dx, y = (k: number) => (rowsTotal - Math.floor(k / scene.nx) - scene.row0 - 0.5) * scene.dx;
  // the dam's two ends are the cells furthest apart
  let a = p.dam[0], b = p.dam[0], far = -1;
  for (const i of p.dam) for (const j of p.dam) { const d = Math.hypot(x(i) - x(j), y(i) - y(j)); if (d > far) { far = d; a = i; b = j; } }
  // The bank runs to the outer edge of those cells. A dam of one cell stands between the two higher neighbours.
  const n = scene.nx, z = scene.ground, up = far > 0 || Math.min(z[a - 1], z[a + 1]) >= Math.min(z[a - n], z[a + n]);
  const ux = far > 0 ? (x(b) - x(a)) / far : up ? 1 : 0, uy = far > 0 ? (y(b) - y(a)) / far : up ? 0 : 1, half = scene.dx / 2 / Math.max(Math.abs(ux), Math.abs(uy));
  return {
    id: p.id, x: x(p.cell), y: y(p.cell), height: p.height, crest: p.crest, volume: p.volume, cost: p.cost, hectares: p.hectares, cda: p.cda,
    line: [[x(a) - ux * half, y(a) - uy * half], [x(b) + ux * half, y(b) + uy * half]], area: p.pool.length * scene.dx * scene.dx,
  };
};

async function init(file: TownFile): Promise<void> {
  const S = file.sim, names = ['z16', 'building', 'surface', 'passage', 'water', 'watershed'];
  const [z, building, surface, passage, water, watershed] = await Promise.all(names.map((n) => getBytes(S.files[n])));
  const buildings: Building[] = await getBuildings();
  const wide = (b: Uint8Array<ArrayBuffer>) => new Uint16Array(b.buffer, b.byteOffset, b.length / 2);
  const layers: Layers = {
    rows: S.rows, cols: S.cols, res: S.res, z: Float32Array.from(wide(z), (v) => S.offset + S.scale * v),
    building: wide(building), surface, passage, water, watershed,
  };
  storms = readStorms(file.storms);
  open(buildScene(layers, buildings, file.surfaces, file.mainStreet), S.rows, storms['2016']);
}

/** Share of the longest stable time step. At 0.5 peak depths agree with much shorter steps to a fraction of a millimetre. */
const ALPHA = 0.5;

function connect(): string | null {
  gl = new OffscreenCanvas(4, 4).getContext('webgl2', { powerPreference: 'high-performance' }) as WebGL2RenderingContext | null;
  return gl ? FloodGpu.support(gl) : 'This browser does not offer WebGL 2 to background threads, which the live model needs.';
}

/** Starts the solver on a scene, checks that it runs here, and times it. */
function open(made: Scene, rows: number, trial: StormRecord): void {
  scene = made;
  rowsTotal = rows;
  roads = Uint8Array.from(scene.surface, (v) => (v === 3 ? 1 : 0));

  let problem = connect(), speed = 0;
  if (gl && !problem) {
    try {
      gpu = new FloodGpu(gl, scene.nx, scene.ny, scene.dx, { alpha: ALPHA });
      setRain(scene, rowsTotal, trial);
      gpu.setGrid(scene.grid);
      // Time a few hundred steps of the storm to tell the visitor how long a run will take.
      gpu.start(rainOf(trial), 1e6);
      gpu.chunk();
      const t = performance.now();
      let n = 0;
      while (n < 3 || (performance.now() - t < 250 && n < 40)) { gpu.chunk(); n++; }
      speed = (performance.now() - t) / n;
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
      gpu = null;
    }
  }
  post({
    kind: 'ready', problem, msPerChunk: speed,
    grid: { cols: scene.nx, rows: scene.ny, res: scene.dx, x0: scene.col0 * scene.dx, y1: (rowsTotal - scene.row0) * scene.dx },
    ground: scene.ground.slice(), streams: scene.channel.slice(),
  });
}

function peakFlowGuess(site: Site): number {
  // Rational estimate for sizing the pipe of a hand-placed pond: 2016 burst on this much land.
  return site.hectares * 0.42;
}

/** Two dams whose water, walls or pipes would share ground cannot both be built. */
type Ground = Pick<Pond, 'pool' | 'dam' | 'up' | 'below'>;
function clash(a: Ground, b: Ground): boolean {
  const mine = new Set([...a.pool, ...a.dam, a.up, a.below]);
  return [...b.pool, ...b.dam, b.up, b.below].some((k) => mine.has(k));
}

/** The tallest workable dam up to the wanted height at the stream nearest to a point. */
function probe(x: number, y: number, height: number, have: string[]): PondBrief | null {
  const set = have.map((id) => ponds.get(id)).filter((p): p is Pond => p !== undefined);
  const c = Math.floor(x / scene.dx) - scene.col0, r = rowsTotal - 1 - Math.floor(y / scene.dx) - scene.row0;
  let best = -1, score = -Infinity;
  const R = Math.ceil(56 / scene.dx), min = 1.5e5 / (scene.dx * scene.dx);
  for (let j = -R; j <= R; j++)
    for (let i = -R; i <= R; i++) {
      const cc = c + i, rr = r + j;
      if (cc < 1 || rr < 1 || cc >= scene.nx - 1 || rr >= scene.ny - 1) continue;
      const k = rr * scene.nx + cc, a = scene.drain.area[k], d = Math.hypot(i, j);
      if (a < min || d > R || !scene.active[k]) continue;
      const v = Math.log(a) - (d * scene.dx) / 40;
      if (v > score) { score = v; best = k; }
    }
  if (best < 0) return null;
  for (let h = height; h >= 2; h -= 0.5) {
    const site = siteAt(scene, scene.drain, best, h, roads);
    if (site && site.volume > 400 && !set.some((p) => clash(p, site))) {
      const p: Pond = { ...site, cda: pipeFor(site, 0.25 * peakFlowGuess(site)) };
      ponds.set(p.id, p);
      return brief(p);
    }
  }
  return null;
}

/** Dams from a link or from the finished plan, each at its own cell. Those that do not fit are left out. */
function put(list: Spot[]): PondBrief[] {
  const out: Pond[] = [];
  for (const [x, y, height, cda] of list) {
    const c = Math.floor(x / scene.dx) - scene.col0, r = rowsTotal - 1 - Math.floor(y / scene.dx) - scene.row0, k = r * scene.nx + c;
    if (c < 1 || r < 1 || c >= scene.nx - 1 || r >= scene.ny - 1 || !scene.active[k]) continue;
    const s = siteAt(scene, scene.drain, k, height, roads);
    if (!s || out.some((p) => clash(p, s))) continue;
    const p: Pond = { ...s, cda: cda > 0 ? cda : pipeFor(s, 0.25 * peakFlowGuess(s)) };
    ponds.set(p.id, p);
    out.push(p);
  }
  return out.map(brief);
}

/** Every site the terrain allows, for drawing. */
function sites(): PondBrief[] {
  return findSites(scene, roads, drainage(scene.ground, scene.grid.outlet, scene.nx, scene.ny)).map((s) => {
    const p: Pond = { ...s, cda: pipeFor(s, 0.25 * peakFlowGuess(s)) };
    ponds.set(p.id, p);
    return brief(p);
  });
}

/** Harm of a cubic metre of rain on each cell, $, from the last backward run. */
let price: Float32Array | null = null;

/**
 * Quick choice of dams from the bucket map alone: water that passes a stream cell costs about what
 * rain landing in that cell costs, so a dam there is worth its storage times that price. Dams that
 * share a valley are counted against the same runoff.
 */
function suggest(budget: number, have: string[]): PondBrief[] {
  if (!price) return [];
  const all = findSites(scene, roads, scene.drain, 10, 40), taken = new Set<number>(), out: Pond[] = [];
  const m2 = scene.dx * scene.dx, runoff = 0.06, caught = new Float32Array(price.length);
  const down = scene.drain.down, build = (p: Pond) => {
    for (const k of [...p.pool, ...p.dam, p.up, p.below]) taken.add(k);
    for (let k = p.cell; k >= 0; k = down[k]) caught[k] += p.volume;
  };
  for (const id of have) { const p = ponds.get(id); if (p) build(p); }
  /** Runoff at a cell that no dam above it, and none further down the same stream, holds already. */
  const comes = (cell: number) => {
    let v = Infinity;
    for (let k = cell; k >= 0; k = down[k]) v = Math.min(v, scene.drain.area[k] * m2 * runoff - caught[k]);
    return Math.max(0, v);
  };
  let left = budget;
  for (;;) {
    let best: Site | null = null, score = 0;
    for (const q of all) {
      if (q.cost > left || !(price[q.cell] > 0) || [...q.dam, ...q.pool, q.up, q.below].some((k) => taken.has(k))) continue;
      const v = (Math.min(q.volume, comes(q.cell)) * price[q.cell]) / q.cost;
      if (v > score) { score = v; best = q; }
    }
    if (!best || score < 0.02) break;
    const p: Pond = { ...best, cda: pipeFor(best, 0.25 * peakFlowGuess(best)) };
    ponds.set(p.id, p);
    out.push(p);
    left -= p.cost;
    build(p);
    if (out.length >= 12) break;
  }
  return out.map(brief);
}

async function simulate(m: Extract<ToWorker, { kind: 'run' }>): Promise<void> {
  const me = ++run, storm = typeof m.storm === 'string' ? storms[m.storm] : m.storm;
  quit();
  if (gpu && gl!.isContextLost()) { // the graphics card was reset since the last run
    const why = connect();
    if (why) throw new Error(why);
    gpu = new FloodGpu(gl!, scene.nx, scene.ny, scene.dx, { alpha: ALPHA });
  }
  if (!gpu) { post({ kind: 'failed', run: m.run, why: 'The live model is not available on this device.' }); return; }
  setRain(scene, rowsTotal, storm);
  const chosen: Pond[] = [];
  for (const w of m.ponds) {
    let p = ponds.get(w.id);
    if (!p) { const s = siteAt(scene, scene.drain, w.cell, w.height, roads); if (s) p = { ...s, cda: 0 }; }
    if (p) chosen.push({ ...p, cda: w.cda ?? p.cda });
  }
  const grid: GridInput = build(scene, scene.grid, chosen), tEnd = Math.min(storm.minutes, storm.id === '2016' ? 145 : storm.id === '2018' ? 200 : 1e4) * 60;
  gpu.setGrid(grid);
  gpu.start(rainOf(storm, m.scale), tEnd, m.backwards);
  const bed = scene.ground.slice();
  for (const p of chosen) for (const k of p.dam) bed[k] = Math.max(bed[k], p.crest);
  post({ kind: 'bed', run: m.run, bed }, [bed.buffer]);
  let shown = performance.now(), started = shown;
  while (!gpu.done) {
    gpu.chunk();
    const now = performance.now();
    if (now - shown > 90 || gpu.done) {
      const h = gpu.readState(), a = new Uint8Array(h.length / 4);
      for (let k = 0; k < a.length; k++) a[k] = depthByte(h[4 * k]);
      post({ kind: 'frame', run: m.run, minute: gpu.time / 60, share: gpu.time / tEnd, depth: a, seconds: (now - started) / 1000 }, [a.buffer]);
      shown = performance.now();
      await pause();
      if (me !== run) return;
    }
  }
  const h = gpu.readState(), peak = new Float32Array(h.length / 4);
  for (let k = 0; k < peak.length; k++) peak[k] = h[4 * k + 1];
  const d = damage(scene, peak), bytes = Uint8Array.from(peak, depthByte);
  post({ kind: 'done', run: m.run, usd: d.usd, buildings: d.share.reduce((q, v) => q + (v > 0.01 ? 1 : 0), 0), share: d.share, peak: bytes, seconds: (performance.now() - started) / 1000 }, [d.share.buffer, bytes.buffer]);
  if (!m.backwards) return;

  // Backwards.
  started = performance.now();
  const card = gpu, g = card.gradient(CURVES);
  quit = () => { quit = () => {}; g.return(undefined as never); card.releaseSweep(); };
  for (;;) {
    const s = g.next();
    if (s.done) {
      let a = 0, b = 0;
      for (let i = 0; i < tEnd / 60; i++) { a += storm.a[i] ?? 0; b += storm.b[i] ?? 0; }
      const mm = m.scale / 60, map = new Uint8Array(peak.length), cell = scene.dx * scene.dx;
      for (let k = 0; k < map.length; k++) {
        const vol = ((a * scene.grid.rainMap![k] + b * scene.grid.rainMapB![k]) * mm * cell) / 1000, v = s.value.rain[k] / vol;
        map[k] = !scene.active[k] || !(v >= HARM_LO) ? 0 : Math.min(255, 1 + Math.round((254 * Math.log(v / HARM_LO)) / Math.log(HARM_HI / HARM_LO)));
      }
      quit();
      price = Float32Array.from(s.value.rain, (v, k) => v / (((a * scene.grid.rainMap![k] + b * scene.grid.rainMapB![k]) * mm * cell) / 1000));
      post({ kind: 'bucket', run: m.run, map, seconds: (performance.now() - started) / 1000 }, [map.buffer]);
      return;
    }
    if (performance.now() - shown > 120) {
      post({ kind: 'progress', run: m.run, share: s.value });
      shown = performance.now();
      await pause();
      if (me !== run) return; // whoever ended this run has tidied up
    }
  }
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  const fail = (err: unknown) => post({ kind: 'failed', run: 'run' in m ? m.run : 0, why: err instanceof Error ? err.message : String(err) });
  try {
    if (m.kind === 'init') init(m.file).catch(fail);
    if (m.kind === 'initMade') {
      storms = {};
      open(buildScene(m.town.layers, m.town.buildings, m.town.surfaces, [], { infiltration: 1, lowerWidth: m.town.layers.res }), m.town.layers.rows, evenStorm(100, 120));
    }
    if (m.kind === 'suggest') post({ kind: 'suggested', list: suggest(m.budget, m.have) });
    if (m.kind === 'probe') post({ kind: 'probed', ask: m.ask, pond: probe(m.x, m.y, m.height, m.have) });
    if (m.kind === 'put') post({ kind: 'put', list: put(m.list) });
    if (m.kind === 'sites') post({ kind: 'sites', list: sites() });
    if (m.kind === 'run') simulate(m).catch(fail);
    if (m.kind === 'stop') { run++; quit(); }
  } catch (err) {
    fail(err);
  }
};
