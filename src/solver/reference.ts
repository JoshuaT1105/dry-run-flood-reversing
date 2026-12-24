/**
 * Reference solver (double precision, CPU).
 *
 * This is the "ground truth" copy of the numerics. The GPU solver in gpu.ts must agree
 * with it, and the tests check that it does. It is written for clarity, not speed.
 *
 * FORWARD MODEL
 *   2D local inertial shallow water equations on a staggered grid
 *   (Bates et al. 2010; de Almeida et al. 2012; de Almeida & Bates 2013):
 *
 *     hf  = max(eta_L, eta_R) - max(z_L, z_R)                       depth that can flow
 *     q*  = [ theta q + (1-theta)/2 (q_- + q_+) - g dt hf dEta/dx ]    (flowing neighbours only)
 *           / [ 1 + g dt n^2 |q| / hf^(7/3) ]                       momentum + friction
 *     q'  = clamp(q*, +/- Fr hl sqrt(g hl)),  hl = min(hf, h_up)    Froude limiter
 *     h'  = max( h + dt (rain + links - div q') - f dt, 0 )         mass + infiltration
 *
 * ADJOINT MODEL
 *   The exact discrete adjoint of the lines above, differentiated by hand and run
 *   backwards in time. It answers "how much does the damage J change if one more cubic
 *   metre of water appears in this cell at this moment?" for every cell and every moment,
 *   at the cost of a few forward runs instead of one run per cell.
 *
 * Index convention: cell (i,j) -> k = j*nx + i. qx[k] is the flux through the face between
 * (i,j) and (i+1,j); qy[k] through the face between (i,j) and (i,j+1). Domain edges are walls;
 * water leaves through cells marked as outlets.
 */

export const G = 9.81;

export interface Numerics {
  /** flux smoothing weight, 1 = none (de Almeida et al. 2012) */
  theta: number;
  /** maximum Froude number allowed on a face */
  frMax: number;
  /** faces with less water than this do not flow (m) */
  hEps: number;
}

export const DEFAULT_NUMERICS: Numerics = { theta: 0.8, frMax: 1.0, hEps: 1e-4 };

/** A pipe, culvert or low-level dam outlet joining two cells. */
export interface Link {
  /** cell index of each end */
  a: number;
  b: number;
  /** effective opening Cd*A (m2) */
  cda: number;
  /** invert (bottom) elevation of the opening at each end (m) */
  za: number;
  zb: number;
}

export interface Terrain {
  nx: number;
  ny: number;
  dx: number;
  /** ground (or roof) elevation, m */
  z: Float64Array;
  /** Manning roughness */
  n: Float64Array;
  /** infiltration (or sink) capacity, m/s */
  f: Float64Array;
  /** 1 where water leaves the model */
  outlet: Uint8Array;
  links?: Link[];
}

export interface State {
  h: Float64Array;
  qx: Float64Array;
  qy: Float64Array;
}

export function zeroState(t: Terrain): State {
  const m = t.nx * t.ny;
  return { h: new Float64Array(m), qx: new Float64Array(m), qy: new Float64Array(m) };
}

const cloneState = (s: State): State => ({ h: s.h.slice(), qx: s.qx.slice(), qy: s.qy.slice() });

/** Softens the square root of the link equation near zero head so it stays differentiable. */
const LINK_SOFT = 0.02;

/** Flow through one face and, optionally, its partial derivatives. */
interface FacePartials {
  q: number;
  dhL: number;
  dhR: number;
  dq0: number;
  dqm: number;
  dqp: number;
  dc: number;
}

function face(
  hL: number, hR: number, zL: number, zR: number,
  q0: number, qm: number, qp: number, c: number,
  n: number, dt: number, dx: number, p: Numerics, out: FacePartials,
): void {
  out.q = out.dhL = out.dhR = out.dq0 = out.dqm = out.dqp = out.dc = 0;
  const dz = zR - zL; // differences, not levels: keeps the 32-bit GPU copy accurate
  const left = hL - hR - dz >= 0;
  const hf = left ? hL - Math.max(dz, 0) : hR - Math.max(-dz, 0);
  if (hf <= p.hEps) return;
  const dfL = left ? 1 : 0, dfR = left ? 0 : 1;
  const s = dz + hR - hL;
  const gdt = G * dt;
  // Smooth only with neighbours that are flowing. A dry or walled face (q exactly 0) would
  // otherwise act as a brake on every wet edge, an error that no grid refinement removes.
  const w = 0.5 * (1 - p.theta), wm = qm !== 0 ? w : 0, wp = qp !== 0 ? w : 0;
  const num = (1 - wm - wp) * q0 + wm * qm + wp * qp - (gdt / dx) * hf * s;
  const m = Math.sqrt(q0 * q0 + c * c + 1e-20);
  const hp = Math.pow(hf, -7 / 3);
  const k = gdt * n * n;
  const den = 1 + k * m * hp;
  const qs = num / den;

  const hUp = qs > 0 ? hL : hR;
  const useUp = hUp < hf;
  const hl = Math.max(useUp ? hUp : hf, 0);
  const cap = p.frMax * hl * Math.sqrt(G * hl);
  if (Math.abs(qs) > cap) {
    const sg = Math.sign(qs);
    const d = sg * 1.5 * p.frMax * Math.sqrt(G * hl);
    out.q = sg * cap;
    if (useUp) {
      if (qs > 0) out.dhL = d; else out.dhR = d;
    } else {
      out.dhL = d * dfL;
      out.dhR = d * dfR;
    }
    return;
  }
  const fr = (qs / den) * k * m * (7 / 3) * hp / hf; // d(-friction)/dhf
  out.q = qs;
  out.dhL = (-(gdt / dx) * (dfL * s - hf)) / den + fr * dfL;
  out.dhR = (-(gdt / dx) * (dfR * s + hf)) / den + fr * dfR;
  out.dq0 = (1 - wm - wp) / den - ((qs / den) * k * hp * q0) / m;
  out.dqm = wm / den;
  out.dqp = wp / den;
  out.dc = -((qs / den) * k * hp * c) / m;
}

/** Link discharge (m3/s, positive a -> b) and its partial derivatives. */
function linkFlow(l: Link, z: Float64Array, h: Float64Array, dt: number, dx: number) {
  const ea = z[l.a] + h[l.a], eb = z[l.b] + h[l.b];
  const forward = ea >= eb;
  const hi = forward ? ea : eb;
  const lo = forward ? eb : ea;
  const inv = forward ? l.za : l.zb;
  const hSrc = forward ? h[l.a] : h[l.b];
  const base = Math.max(lo, inv);
  const d = hi - base;
  if (d <= 0 || hSrc <= 0) return { q: 0, da: 0, db: 0 };
  const c = l.cda * Math.sqrt(2 * G);
  const r = Math.sqrt(d + LINK_SOFT);
  let q = (c * d) / r;
  let dHi = c * (1 / r - (0.5 * d) / (r * r * r));
  let dLo = lo > inv ? -dHi : 0;
  const lim = (0.25 * hSrc * dx * dx) / dt;
  if (q > lim) {
    q = lim;
    dHi = (0.25 * dx * dx) / dt;
    dLo = 0;
  }
  return forward ? { q, da: dHi, db: dLo } : { q: -q, da: -dLo, db: -dHi };
}

/** One forward step. rain in m/s, src an optional extra source per cell in m/s. */
export function step(
  t: Terrain, s: State, dt: number, rain: number, p: Numerics = DEFAULT_NUMERICS, src?: Float64Array,
): State {
  const { nx, ny, dx, z, n, f, outlet } = t;
  const m = nx * ny;
  const o = zeroState(t);
  const fp: FacePartials = { q: 0, dhL: 0, dhR: 0, dq0: 0, dqm: 0, dqp: 0, dc: 0 };
  forEachFace(t, s, (k, r, isX, q0, qm, qp, c) => {
    face(s.h[k], s.h[r], z[k], z[r], q0, qm, qp, c, 0.5 * (n[k] + n[r]), dt, dx, p, fp);
    (isX ? o.qx : o.qy)[k] = fp.q;
  });
  const dhLink = new Float64Array(m);
  for (const l of t.links ?? []) {
    const { q } = linkFlow(l, z, s.h, dt, dx);
    dhLink[l.a] -= (q * dt) / (dx * dx);
    dhLink[l.b] += (q * dt) / (dx * dx);
  }
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (outlet[k]) continue; // h' = 0: water has left the model
      const div = o.qx[k] - (i > 0 ? o.qx[k - 1] : 0) + o.qy[k] - (j > 0 ? o.qy[k - nx] : 0);
      const hs = s.h[k] + dt * (rain + (src ? src[k] : 0)) - (dt / dx) * div + dhLink[k];
      o.h[k] = Math.max(hs - f[k] * dt, 0);
    }
  return o;
}

type FaceFn = (
  k: number, r: number, isX: boolean, q0: number, qm: number, qp: number, c: number,
) => void;

/** Visits every interior face with its along-flow neighbours and mean cross flux. */
function forEachFace(t: Terrain, s: State, fn: FaceFn): void {
  const { nx, ny } = t;
  const { qx, qy } = s;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (i < nx - 1) {
        const c = 0.25 * (qy[k] + qy[k + 1] + (j > 0 ? qy[k - nx] + qy[k - nx + 1] : 0));
        fn(k, k + 1, true, qx[k], i > 0 ? qx[k - 1] : 0, qx[k + 1], c);
      }
      if (j < ny - 1) {
        const c = 0.25 * (qx[k] + qx[k + nx] + (i > 0 ? qx[k - 1] + qx[k + nx - 1] : 0));
        fn(k, k + nx, false, qy[k], j > 0 ? qy[k - nx] : 0, qy[k + nx], c);
      }
    }
}

/** One step of the discrete adjoint: maps sensitivities after the step to before it. */
export function adjointStep(
  t: Terrain, s: State, after: State, adj: State, dt: number,
  p: Numerics = DEFAULT_NUMERICS,
): { before: State; dSource: Float64Array; dInfil: Float64Array } {
  const { nx, ny, dx, z, n, outlet } = t;
  const m = nx * ny;
  const b = zeroState(t);
  // Reverse of the mass update. a = sensitivity of J to the pre-infiltration depth.
  const a = new Float64Array(m);
  for (let k = 0; k < m; k++) a[k] = !outlet[k] && after.h[k] > 0 ? adj.h[k] : 0;
  b.h.set(a);
  for (const l of t.links ?? []) {
    const { da, db } = linkFlow(l, z, s.h, dt, dx);
    const w = ((a[l.b] - a[l.a]) * dt) / (dx * dx);
    b.h[l.a] += w * da;
    b.h[l.b] += w * db;
  }
  // Reverse of the momentum update.
  const fp: FacePartials = { q: 0, dhL: 0, dhR: 0, dq0: 0, dqm: 0, dqp: 0, dc: 0 };
  forEachFace(t, s, (k, r, isX, q0, qm, qp, c) => {
    const mu = (isX ? adj.qx : adj.qy)[k] + (dt / dx) * (a[r] - a[k]);
    if (mu === 0) return;
    face(s.h[k], s.h[r], z[k], z[r], q0, qm, qp, c, 0.5 * (n[k] + n[r]), dt, dx, p, fp);
    b.h[k] += mu * fp.dhL;
    b.h[r] += mu * fp.dhR;
    const along = isX ? b.qx : b.qy, cross = isX ? b.qy : b.qx;
    const st = isX ? 1 : nx, sc = isX ? nx : 1;
    const first = isX ? k % nx === 0 : k < nx;
    const firstCross = isX ? k < nx : k % nx === 0;
    along[k] += mu * fp.dq0;
    if (!first) along[k - st] += mu * fp.dqm;
    along[k + st] += mu * fp.dqp;
    const w = 0.25 * mu * fp.dc;
    cross[k] += w;
    cross[k + st] += w;
    if (!firstCross) {
      cross[k - sc] += w;
      cross[k - sc + st] += w;
    }
  });
  const dSource = a.map((v) => v * dt);
  const dInfil = a.map((v) => -v * dt);
  return { before: b, dSource, dInfil };
}

export interface Storm {
  dt: number;
  /** optional time step per step, when it varies */
  dts?: number[];
  steps: number;
  /** rain rate (m/s) for step i */
  rain: (i: number) => number;
}

export interface Damage {
  /** dollars at stake in each cell */
  weight: Float64Array;
  /** fraction of value lost at peak depth h, and its slope */
  frac: (h: number) => number;
  dfrac: (h: number) => number;
}

export interface RunResult {
  states?: State[];
  final: State;
  hMax: Float64Array;
  tMax: Int32Array;
  J: number;
}

export function run(
  t: Terrain, storm: Storm, dmg?: Damage, keep = false, p: Numerics = DEFAULT_NUMERICS,
  init?: State, src?: Float64Array,
): RunResult {
  const m = t.nx * t.ny;
  let s = init ? cloneState(init) : zeroState(t);
  const states: State[] | undefined = keep ? [cloneState(s)] : undefined;
  const hMax = s.h.slice();
  const tMax = new Int32Array(m).fill(0);
  for (let i = 0; i < storm.steps; i++) {
    s = step(t, s, storm.dts?.[i] ?? storm.dt, storm.rain(i), p, src);
    for (let k = 0; k < m; k++)
      if (s.h[k] > hMax[k]) {
        hMax[k] = s.h[k];
        tMax[k] = i + 1;
      }
    states?.push(s);
  }
  let J = 0;
  if (dmg) for (let k = 0; k < m; k++) if (dmg.weight[k]) J += dmg.weight[k] * dmg.frac(hMax[k]);
  return { states, final: s, hMax, tMax, J };
}

export interface Gradient {
  /** dJ / d(uniform rate, m/s, of extra source in the cell for the whole storm) */
  source: Float64Array;
  /** dJ / d(extra rain, weighted by the storm's own shape), i.e. rain attribution */
  rain: Float64Array;
  /** dJ / d(infiltration capacity) */
  infil: Float64Array;
}

/** Full reverse sweep. Stores every state, so only for small grids and tests. */
export function gradient(
  t: Terrain, storm: Storm, dmg: Damage, p: Numerics = DEFAULT_NUMERICS, init?: State, src?: Float64Array,
): { J: number; grad: Gradient; run: RunResult } {
  const m = t.nx * t.ny;
  const r = run(t, storm, dmg, true, p, init, src);
  const st = r.states!;
  const seed = new Float64Array(m);
  for (let k = 0; k < m; k++) if (dmg.weight[k]) seed[k] = dmg.weight[k] * dmg.dfrac(r.hMax[k]);
  let adj = zeroState(t);
  const grad: Gradient = {
    source: new Float64Array(m), rain: new Float64Array(m), infil: new Float64Array(m),
  };
  for (let i = storm.steps - 1; i >= 0; i--) {
    // Damage depends on the peak depth, so its sensitivity enters at the moment of the peak.
    for (let k = 0; k < m; k++) if (seed[k] && r.tMax[k] === i + 1) adj.h[k] += seed[k];
    const rate = storm.rain(i);
    const a = adjointStep(t, st[i], st[i + 1], adj, storm.dts?.[i] ?? storm.dt, p);
    for (let k = 0; k < m; k++) {
      grad.source[k] += a.dSource[k];
      grad.rain[k] += a.dSource[k] * rate;
      grad.infil[k] += a.dInfil[k];
    }
    adj = a.before;
  }
  return { J: r.J, grad, run: r };
}
