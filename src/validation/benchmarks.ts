/**
 * Problems with exact answers. Each returns the exact curve, the model's curve and the error,
 * for the tests, the report and the in-app "Proof" panel.
 */
import { DEFAULT_NUMERICS, G, step, zeroState, type Numerics, type State, type Terrain } from '../solver/reference.ts';

export interface Benchmark {
  id: string;
  title: string;
  xLabel: string;
  yLabel: string;
  x: number[];
  exact: number[];
  model: number[];
  /** root-mean-square error divided by the largest exact value */
  nrmse: number;
}

function channel(nx: number, dx: number, z: (i: number) => number, n: number, openEnd = true): Terrain {
  const t: Terrain = {
    nx, ny: 1, dx, z: Float64Array.from({ length: nx }, (_, i) => z(i)), n: new Float64Array(nx).fill(n),
    f: new Float64Array(nx), outlet: new Uint8Array(nx),
  };
  if (openEnd) t.outlet[nx - 1] = 1;
  return t;
}

const finish = (b: Omit<Benchmark, 'nrmse'>): Benchmark => {
  const top = Math.max(...b.exact.map(Math.abs));
  const ms = b.exact.reduce((s, v, i) => s + (v - b.model[i]) ** 2, 0) / b.exact.length;
  return { ...b, nrmse: Math.sqrt(ms) / top };
};

const cfl = (t: Terrain, s: State, a = 0.5) => {
  let c = 0.5;
  for (let k = 0; k < s.h.length; k++) c = Math.max(c, Math.sqrt(G * s.h[k]) + Math.abs(s.ux[k]));
  return (a * t.dx) / c;
};

/** Rain on a plane (kinematic wave): the outlet hydrograph rises as t^(5/3), then equals rain x length. */
export function rainOnPlane(p: Numerics = DEFAULT_NUMERICS): Benchmark {
  const L = 200, dx = 4, S = 0.05, n = 0.05, r = 100 / 3.6e6, nx = L / dx + 1;
  const t = channel(nx, dx, (i) => (nx - i) * dx * S, n);
  let s = zeroState(t), time = 0, next = 0;
  const x: number[] = [], exact: number[] = [], model: number[] = [];
  const alpha = Math.sqrt(S) / n;
  while (time < 1500) {
    if (time >= next) {
      x.push(time / 60);
      exact.push(3.6e6 * Math.min(alpha * Math.pow(r * time, 5 / 3), r * L) / L);
      model.push((3.6e6 * s.qx[nx - 2]) / L);
      next += 30;
    }
    const dt = Math.min(cfl(t, s), 1);
    s = step(t, s, dt, r, p);
    time += dt;
  }
  return finish({ id: 'plane', title: 'Rain on a slope', xLabel: 'minutes since rain began', yLabel: 'runoff (mm/h)', x, exact, model });
}

/**
 * Steady uniform flow: Manning's equation gives the depth for a known discharge and slope.
 * The channel is long enough that drawdown at the free outlet does not reach the gauge.
 */
export function uniformFlow(slope: number, p: Numerics = DEFAULT_NUMERICS): { exact: number; model: number; froude: number } {
  const q = 1.5, n = 0.035, dx = 5;
  const exact = Math.pow((q * n) / Math.sqrt(slope), 3 / 5);
  const nx = Math.ceil((8 * exact) / slope / dx) + 40;
  const t = channel(nx, dx, (i) => (nx - i) * dx * slope, n);
  let s = zeroState(t);
  const src = new Float64Array(nx);
  src[0] = q / dx;
  const dt = (0.4 * dx) / (Math.sqrt(G * exact * 1.3) + (1.3 * q) / exact);
  const steps = Math.ceil((6 * nx * dx) / (q / exact) / dt);
  for (let i = 0; i < steps; i++) s = step(t, s, dt, 0, p, src);
  return { exact, model: s.h[20], froude: q / (exact * Math.sqrt(G * exact)) };
}

/** Flood wave advancing over dry flat ground (Hunter et al. 2005, exact for constant front speed). */
export function dryWave(p: Numerics = DEFAULT_NUMERICS, dx = 10): Benchmark {
  const u = 0.4, n = 0.03, nx = 2000 / dx, T = 3600;
  const h = (x: number, t: number) => Math.pow(Math.max((7 / 3) * n * n * u * u * (u * t - x), 0), 3 / 7);
  const t = channel(nx, dx, () => 0, n, false);
  let s = zeroState(t), time = 0;
  while (time < T) {
    const dt = Math.min(cfl(t, s), T - time);
    s = step(t, s, dt, 0, p);
    time += dt;
    // The exact solution is prescribed over the first few cells, already moving.
    for (let i = 0; i < 4; i++) {
      s.h[i] = h((i + 0.5) * dx, time);
      s.ux[i] = u;
      s.qx[i] = u * h((i + 1) * dx, time);
    }
  }
  const x = Array.from({ length: nx }, (_, i) => (i + 0.5) * dx);
  return finish({ id: 'dry', title: 'Flood wave over dry flat ground', xLabel: 'distance (m)', yLabel: 'depth (m)', x, exact: x.map((v) => h(v, T)), model: [...s.h] });
}

/** Dam break onto shallow water (Stoker 1957). Tests the shock and the rarefaction wave. */
export function damBreak(p: Numerics = DEFAULT_NUMERICS, dx = 1): Benchmark {
  const hl = 2, hr = 1, nx = 400 / dx, T = 25, x0 = 200;
  const cl = Math.sqrt(G * hl), cr = Math.sqrt(G * hr);
  // Solve for the middle depth by bisection on the Riemann problem.
  const phi = (h: number, k: number, c: number) =>
    h > k ? (h - k) * Math.sqrt(0.5 * G * (1 / h + 1 / k)) : 2 * (Math.sqrt(G * h) - c);
  let a = hr, b = hl;
  for (let i = 0; i < 60; i++) {
    const m = 0.5 * (a + b);
    if (phi(m, hl, cl) + phi(m, hr, cr) > 0) b = m; else a = m;
  }
  const hm = 0.5 * (a + b), um = 2 * (cl - Math.sqrt(G * hm)), shock = (hm * um) / (hm - hr);
  const exactAt = (x: number) => {
    const xi = (x - x0) / T;
    if (xi < -cl) return hl;
    if (xi < um - Math.sqrt(G * hm)) return (2 * cl - xi) ** 2 / (9 * G);
    return xi < shock ? hm : hr;
  };
  const t = channel(nx, dx, () => 0, 0, false);
  let s = zeroState(t), time = 0;
  for (let i = 0; i < nx; i++) s.h[i] = (i + 0.5) * dx < x0 ? hl : hr;
  while (time < T) {
    const dt = Math.min(cfl(t, s, 0.4), T - time);
    s = step(t, s, dt, 0, p);
    time += dt;
  }
  const x = Array.from({ length: nx }, (_, i) => (i + 0.5) * dx);
  return finish({ id: 'dam', title: 'Dam break', xLabel: 'distance (m)', yLabel: 'depth (m)', x, exact: x.map(exactAt), model: [...s.h] });
}
