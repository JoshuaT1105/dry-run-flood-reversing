/**
 * The flood model, running on the visitor's own graphics card, off the main thread.
 * Messages in: init, sites, probe, run, stop. Messages out: ready, progress, frame, done, failed.
 */
import { build, drainage, findSites, pipeFor, siteAt, type Pond, type Site } from '../../plan/ponds.ts';
import { FloodGpu, type GridInput } from '../../solver/gpu.ts';
import { damage } from '../../town/damage.ts';
import { buildScene, CURVES, setRain, type Building, type Layers, type Scene } from '../../town/scene.ts';
import { rainOf, readStorms, type StormRecord } from '../../town/storms.ts';
import { getBuildings, getBytes, type TownFile } from '../data.ts';
import { FULL_DEPTH, HARM_HI, HARM_LO } from '../scales.ts';
import type { FromWorker, PondBrief, ToWorker } from './protocol.ts';

let scene: Scene, storms: Record<string, StormRecord>, roads: Uint8Array, gpu: FloodGpu | null = null, gl: WebGL2RenderingContext | null = null;
let rowsTotal = 0, run = 0;
const ponds = new Map<string, Pond>();

const post = (m: FromWorker, move: Transferable[] = []) => (self as unknown as Worker).postMessage(m, move);
const pause = () => new Promise<void>((r) => setTimeout(r, 0));

const depthByte = (d: number) => (d < 0.03 ? 0 : Math.min(255, 1 + (255 * Math.sqrt(d / FULL_DEPTH)) | 0));

const brief = (p: Pond): PondBrief => {
  const x = (k: number) => ((k % scene.nx) + scene.col0 + 0.5) * scene.dx, y = (k: number) => (rowsTotal - Math.floor(k / scene.nx) - scene.row0 - 0.5) * scene.dx;
  // the dam's two ends are the cells furthest apart
  let a = p.dam[0], b = p.dam[0], far = -1;
  for (const i of p.dam) for (const j of p.dam) { const d = Math.hypot(x(i) - x(j), y(i) - y(j)); if (d > far) { far = d; a = i; b = j; } }
  return {
    id: p.id, x: x(p.cell), y: y(p.cell), height: p.height, crest: p.crest, volume: p.volume, cost: p.cost, hectares: p.hectares,
    line: [[x(a), y(a)], [x(b), y(b)]], area: p.pool.length * scene.dx * scene.dx,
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
  rowsTotal = S.rows;
  scene = buildScene(layers, buildings, file.surfaces, file.mainStreet);
  storms = readStorms(file.storms);
  roads = Uint8Array.from(scene.surface, (v) => (v === 3 ? 1 : 0));

  const canvas = new OffscreenCanvas(4, 4);
  gl = canvas.getContext('webgl2', { powerPreference: 'high-performance' }) as WebGL2RenderingContext | null;
  let problem = gl ? FloodGpu.support(gl) : 'This browser does not offer WebGL 2 to background threads, which the live model needs.';
  let speed = 0;
  if (gl && !problem) {
    try {
      gpu = new FloodGpu(gl, scene.nx, scene.ny, scene.dx, { alpha: 0.7 });
      setRain(scene, rowsTotal, storms['2016']);
      gpu.setGrid(scene.grid);
      // Time a few hundred steps of the storm to tell the visitor how long a run will take.
      gpu.start(rainOf(storms['2016']), 1e6);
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
    ground: scene.ground.slice(),
  });
}

function peakFlowGuess(site: Site): number {
  // Rational estimate for sizing the pipe of a hand-placed pond: 2016 burst on this much land.
  return site.hectares * 0.42;
}

/** The tallest workable dam up to the wanted height at the stream nearest to a point. */
function probe(x: number, y: number, height: number): PondBrief | null {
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
    if (site && site.volume > 400) {
      const p: Pond = { ...site, cda: pipeFor(site, 0.25 * peakFlowGuess(site)) };
      ponds.set(p.id, p);
      return brief(p);
    }
  }
  return null;
}

/** Every site the terrain allows, for drawing. */
function sites(): PondBrief[] {
  return findSites(scene, roads, drainage(scene.ground, scene.grid.outlet, scene.nx, scene.ny)).map((s) => {
    const p: Pond = { ...s, cda: pipeFor(s, 0.25 * peakFlowGuess(s)) };
    ponds.set(p.id, p);
    return brief(p);
  });
}

async function simulate(m: Extract<ToWorker, { kind: 'run' }>): Promise<void> {
  const me = ++run, storm = storms[m.storm];
  if (!gpu) { post({ kind: 'failed', run: m.run, why: 'The live model is not available on this device.' }); return; }
  setRain(scene, rowsTotal, storm);
  const chosen: Pond[] = [];
  for (const w of m.ponds) {
    let p = ponds.get(w.id);
    if (!p) { const s = siteAt(scene, scene.drain, w.cell, w.height, roads); if (s) p = { ...s, cda: 0 }; }
    if (p) chosen.push({ ...p, cda: w.cda ?? p.cda });
  }
  const grid: GridInput = build(scene, scene.grid, chosen), tEnd = Math.min(storm.minutes, m.storm === '2016' ? 145 : 200) * 60;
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
  post({ kind: 'done', run: m.run, usd: d.usd, share: d.share, peak: bytes, seconds: (performance.now() - started) / 1000 }, [d.share.buffer, bytes.buffer]);
  if (!m.backwards) return;

  // Backwards.
  started = performance.now();
  const g = gpu.gradient(CURVES);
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
      gpu.releaseSweep();
      post({ kind: 'bucket', run: m.run, map, seconds: (performance.now() - started) / 1000 }, [map.buffer]);
      return;
    }
    if (performance.now() - shown > 120) {
      post({ kind: 'progress', run: m.run, share: s.value });
      shown = performance.now();
      await pause();
      if (me !== run) { gpu.releaseSweep(); return; }
    }
  }
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  const fail = (err: unknown) => post({ kind: 'failed', run: 'run' in m ? m.run : 0, why: err instanceof Error ? err.message : String(err) });
  try {
    if (m.kind === 'init') init(m.file).catch(fail);
    if (m.kind === 'probe') post({ kind: 'probed', ask: m.ask, pond: probe(m.x, m.y, m.height) });
    if (m.kind === 'sites') post({ kind: 'sites', list: sites() });
    if (m.kind === 'run') simulate(m).catch(fail);
    if (m.kind === 'stop') run++;
  } catch (err) {
    fail(err);
  }
};
