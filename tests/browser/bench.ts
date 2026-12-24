import { FloodGpu, type GridInput } from '../../src/solver/gpu.ts';
import { CURVE_N } from '../../src/solver/glsl.ts';
import { gradient, type Damage, type Storm } from '../../src/solver/reference.ts';
import { town } from '../scenes.ts';

const makeGl = () => {
  const gl = document.createElement('canvas').getContext('webgl2')!;
  return gl;
};

/** Runs the same town through both solvers and reports how far apart they are. */
function compare() {
  const { t } = town(48, 32);
  const step = 0.15;
  const home = Array.from({ length: CURVE_N }, (_, i) => 1 - Math.exp(-0.9 * (i * step) ** 2));
  const dmg: Damage = {
    weight: town(48, 32).dmg.weight,
    frac: (h) => { const x = Math.min(h / step, CURVE_N - 1.0001), i = Math.floor(x); return home[i] + (home[i + 1] - home[i]) * (x - i); },
    dfrac: (h) => { const x = Math.min(h / step, CURVE_N - 1.0001), i = Math.floor(x); return (home[i + 1] - home[i]) / step; },
  };
  const gl = makeGl();
  const m = t.nx * t.ny;
  const gpu = new FloodGpu(gl, t.nx, t.ny, t.dx, { alpha: 0.4 });
  const weight = new Float32Array(2 * m);
  dmg.weight.forEach((w, k) => (weight[2 * k] = w));
  const grid: GridInput = { z: Float32Array.from(t.z), n: Float32Array.from(t.n), f: Float32Array.from(t.f), outlet: t.outlet, links: t.links, weight,
    rainMap: Float32Array.from({ length: m }, (_, k) => 0.7 + (0.6 * (k % t.nx)) / t.nx), rainMapB: Float32Array.from({ length: m }, (_, k) => 1.2 - (0.5 * k) / m) };
  gpu.setGrid(grid);
  const rain = (time: number) => (time < 560 ? 90 * (1 + 0.5 * Math.sin(time / 72)) : 0) / 3.6e6;
  const rainB = (time: number) => (time < 660 ? (30 * time) / 660 : 0) / 3.6e6;
  gpu.start((s) => [rain(s), rainB(s)], 720, true);
  while (gpu.chunk());
  const st = gpu.readState();
  const back = (exact: boolean) => {
    const it = gpu.gradient({ home, business: home, step }, exact);
    let r = it.next();
    while (!r.done) r = it.next();
    return r.value;
  };
  const maps = back(true), kept = back(false);

  // the reference uses the same float32 inputs and the same time steps
  const datum = Math.min(...grid.z);
  const T = { ...t, z: Float64Array.from(grid.z, (v) => Math.fround(v - datum)), n: Float64Array.from(grid.n), f: Float64Array.from(grid.f),
    rainMap: Float64Array.from(grid.rainMap!), rainMapB: Float64Array.from(grid.rainMapB!),
    links: t.links!.map((l) => ({ ...l, za: l.za - datum, zb: l.zb - datum })) };
  const dts = gpu.dts.flatMap((d) => Array(64).fill(d) as number[]);
  let acc = 0;
  const starts = dts.map((d) => { const a = acc; acc += d; return a; });
  const storm: Storm = { dt: dts[0], steps: dts.length, rain: (i) => rain(starts[i] + 0.5 * dts[i]), rainB: (i) => rainB(starts[i] + 0.5 * dts[i]), dts };
  const ref = gradient(T, storm, dmg), held = gradient(T, storm, dmg, undefined, undefined, undefined, true);
  const err = (a: ArrayLike<number>, stride: number, off: number, b: ArrayLike<number>) => {
    let num = 0, den = 0, mx = 0;
    for (let k = 0; k < b.length; k++) { const d = a[stride * k + off] - b[k]; num += d * d; den += b[k] * b[k]; mx = Math.max(mx, Math.abs(d)); }
    return { rel: Math.sqrt(num / den), max: mx };
  };
  return {
    steps: gpu.steps, dtMin: Math.min(...dts), dtMax: Math.max(...dts), J: ref.J, glError: gl.getError(),
    depth: err(st, 4, 0, ref.run.final.h), peak: err(st, 4, 1, ref.run.hMax),
    source: err(maps.source, 1, 0, ref.grad.source), rain: err(maps.rain, 1, 0, ref.grad.rain),
    limited: err(kept.rain, 1, 0, held.grad.rain), moved: err(held.grad.rain, 1, 0, ref.grad.rain),
  };
}

/** Speed on a given grid size. */
function speed(n: number, chunks = 4) {
  const gl = makeGl();
  const gpu = new FloodGpu(gl, n, n, 4);
  const m = n * n;
  const z = new Float32Array(m).map((_, k) => 0.01 * (n - (k % n)) + 0.3 * Math.sin(k * 0.37) * Math.sin(Math.floor(k / n) * 0.21));
  gpu.setGrid({ z, n: new Float32Array(m).fill(0.05), f: new Float32Array(m), outlet: new Uint8Array(m) });
  gpu.start(() => 60 / 3.6e6, 1e9);
  gpu.chunk();
  const t0 = performance.now();
  for (let i = 0; i < chunks; i++) gpu.chunk();
  const ms = (performance.now() - t0) / (chunks * 64);
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return { n, msPerStep: ms, renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '?' };
}
Object.assign(window, { bench: { compare, speed }, ready: true });
