/**
 * Reference solver (double precision, CPU).
 *
 * This is the "ground truth" copy of the numerics. The GPU solver in gpu.ts must agree
 * with it, and the tests check that it does. It is written for clarity, not speed.
 *
 * FORWARD MODEL: the 2D shallow water equations on a staggered grid. Depth h lives in cells,
 * unit discharge q and velocity u on faces. The pressure, friction and depth terms follow the
 * local inertial scheme (Bates et al. 2010; de Almeida et al. 2012); the advection term is a
 * momentum-conserving upwind form (Stelling & Duinmeijer 2003), as in SFINCS (Leijnse et al.
 * 2021). For an x face between cells L and R:
 *
 *     hf  = max(eta_L, eta_R) - max(z_L, z_R)                       depth that can flow
 *     A   = -[ d(qx ux)/dx + d(qy ux)/dy ], upwind, |A| <= a hf     advection
 *     q*  = [ q + dt A - g dt hf dEta/dx ]
 *           / [ 1 + g dt n^2 |q| / hf^(7/3) ]                       pressure + friction
 *     q'  = clamp(q*, +/- Fr hl sqrt(g hl)),  hl = min(hf, h_up)    Froude limiter
 *     u'  = q' / hf
 *     h'  = max( h + dt (rain + links - div q') - f dt, 0 )         mass + infiltration
 *
 * ADJOINT MODEL: the exact discrete adjoint of the lines above, differentiated by hand and run
 * backwards in time. It answers "how much does the damage J change if one more cubic metre of
 * water appears in this cell at this moment?" for every cell and every moment, at the cost of
 * a few forward runs instead of one run per cell.
 *
 * On steep real ground fast shallow water is itself unstable: ripples grow, then stop growing. The
 * exact adjoint sees them grow and never sees them stop, so its prices can run away. For maps of
 * real towns it therefore has a limiter: see limitPrices().
 *
 * Index convention: cell (i,j) -> k = j*nx + i. qx[k] is the flux through the face between
 * (i,j) and (i+1,j); qy[k] through the face between (i,j) and (i,j+1). Domain edges are walls;
 * water leaves through cells marked as outlets.
 */

export const G = 9.81;

export interface Numerics {
  /** weight on a face's own discharge; the rest is shared with flowing neighbours (1 = none) */
  theta: number;
  /** maximum Froude number allowed on a face */
  frMax: number;
  /** faces with less water than this do not flow (m) */
  hEps: number;
  /** cap on the advection term, m/s2 (0 turns advection off: the local inertial model) */
  adv: number;
}

export const DEFAULT_NUMERICS: Numerics = { theta: 1, frMax: 2, hEps: 1e-4, adv: 5 };

/** Advection fades in between these depths: thin films on slopes are ruled by friction. */
const ADV_H0 = 0.01, ADV_H1 = 0.05;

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
  /** rain falls as rate a(t) x map A + rate b(t) x map B (default: A = 1, B = 0) */
  rainMap?: Float64Array;
  rainMapB?: Float64Array;
  /** 1 where water leaves the model */
  outlet: Uint8Array;
  links?: Link[];
}

export interface State {
  h: Float64Array;
  qx: Float64Array;
  qy: Float64Array;
  ux: Float64Array;
  uy: Float64Array;
}

export function zeroState(t: Terrain): State {
  const m = t.nx * t.ny;
  const a = () => new Float64Array(m);
  return { h: a(), qx: a(), qy: a(), ux: a(), uy: a() };
}

const cloneState = (s: State): State => ({
  h: s.h.slice(), qx: s.qx.slice(), qy: s.qy.slice(), ux: s.ux.slice(), uy: s.uy.slice(),
});

/** Softens the square root of the link equation near zero head so it stays differentiable. */
const LINK_SOFT = 0.02;

/** Everything one face needs to know. "m"/"p": previous/next face along the flow direction. */
interface FaceIn {
  hL: number; hR: number; dz: number; n: number;
  q0: number; qm: number; qp: number;
  u0: number; um: number; up: number;
  /** mean cross discharge through the two faces on the high side and on the low side */
  vT: number; vB: number;
  /** velocity (same component) on the faces alongside, high side and low side */
  uT: number; uB: number;
}

/** New discharge and velocity, and the partial derivatives of the discharge. */
interface FaceOut {
  q: number; u: number; hf: number;
  dhL: number; dhR: number; dfL: number; dfR: number;
  dq0: number; dqm: number; dqp: number;
  du0: number; dum: number; dup: number;
  dvT: number; dvB: number; duT: number; duB: number;
}
const newOut = (): FaceOut => ({
  q: 0, u: 0, hf: 0, dhL: 0, dhR: 0, dfL: 0, dfR: 0, dq0: 0, dqm: 0, dqp: 0,
  du0: 0, dum: 0, dup: 0, dvT: 0, dvB: 0, duT: 0, duB: 0,
});

function face(f: FaceIn, dt: number, dx: number, p: Numerics, o: FaceOut): void {
  for (const k in o) o[k as keyof FaceOut] = 0;
  const { hL, hR, dz, q0, qm, qp, u0, um, up, vT, vB, uT, uB } = f;
  // Differences, not levels: keeps the 32-bit GPU copy accurate.
  const left = hL - hR - dz >= 0;
  const hf = left ? hL - Math.max(dz, 0) : hR - Math.max(-dz, 0);
  if (hf <= p.hEps) return;
  o.hf = hf;
  o.dfL = left ? 1 : 0;
  o.dfR = left ? 0 : 1;
  const s = dz + hR - hL, gdt = G * dt;

  // Advection: momentum carried in through the four sides of the face's control volume.
  const Fw = 0.5 * (qm + q0), Fe = 0.5 * (q0 + qp);
  const uw = Fw > 0 ? um : u0, ue = Fe > 0 ? u0 : up;
  const ub = vB > 0 ? uB : u0, ut = vT > 0 ? u0 : uT;
  const raw = (Fw * uw - Fe * ue + vB * ub - vT * ut) / dx;
  const ramp = Math.min(Math.max((hf - ADV_H0) / (ADV_H1 - ADV_H0), 0), 1);
  const dRamp = hf > ADV_H0 && hf < ADV_H1 ? 1 / (ADV_H1 - ADV_H0) : 0;
  const lim = p.adv * hf;
  const capped = Math.abs(raw) > lim;
  const val = capped ? Math.sign(raw) * lim : raw;
  const adv = val * ramp;
  const dAdv = val * dRamp + (capped ? Math.sign(raw) * p.adv * ramp : 0);
  const r = capped ? 0 : ramp / dx;

  // Smooth only with neighbours that are flowing. A dry or walled face (q exactly 0) would
  // otherwise act as a brake on every wet edge, an error that no grid refinement removes.
  const w = 0.5 * (1 - p.theta), wm = qm !== 0 ? w : 0, wp = qp !== 0 ? w : 0;
  const num = (1 - wm - wp) * q0 + wm * qm + wp * qp - (gdt / dx) * hf * s + dt * adv;
  const c = 0.5 * (vT + vB);
  const m = Math.sqrt(q0 * q0 + c * c + 1e-20);
  const hp = Math.pow(hf, -7 / 3);
  const k = gdt * f.n * f.n;
  const den = 1 + k * m * hp;
  const qs = num / den;

  const hUp = qs > 0 ? hL : hR;
  const useUp = hUp < hf;
  const hl = Math.max(useUp ? hUp : hf, 0);
  const cap = p.frMax * hl * Math.sqrt(G * hl);
  if (Math.abs(qs) > cap) {
    const sg = Math.sign(qs);
    const d = sg * 1.5 * p.frMax * Math.sqrt(G * hl);
    o.q = sg * cap;
    o.u = o.q / hf;
    o.dhL = useUp ? (qs > 0 ? d : 0) : d * o.dfL;
    o.dhR = useUp ? (qs > 0 ? 0 : d) : d * o.dfR;
    return;
  }
  o.q = qs;
  o.u = qs / hf;
  const dhf = (qs / den) * k * m * (7 / 3) * hp / hf + (dt * dAdv) / den; // friction + advection
  o.dhL = (-(gdt / dx) * (o.dfL * s - hf)) / den + dhf * o.dfL;
  o.dhR = (-(gdt / dx) * (o.dfR * s + hf)) / den + dhf * o.dfR;
  const g = (dt * r) / den;
  const fr = ((qs / den) * k * hp) / m;
  o.dq0 = (1 - wm - wp) / den - fr * q0 + 0.5 * g * (uw - ue);
  o.dqm = wm / den + 0.5 * g * uw;
  o.dqp = wp / den - 0.5 * g * ue;
  o.du0 = g * (Math.min(Fw, 0) - Math.max(Fe, 0) + Math.min(vB, 0) - Math.max(vT, 0));
  o.dum = g * Math.max(Fw, 0);
  o.dup = -g * Math.min(Fe, 0);
  o.duB = g * Math.max(vB, 0);
  o.duT = -g * Math.min(vT, 0);
  o.dvB = g * ub - 0.5 * fr * c;
  o.dvT = -g * ut - 0.5 * fr * c;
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

/** Rain on cell k in m/s, from the storm's two rates. */
const rainOn = (t: Terrain, k: number, a: number, b: number) => a * (t.rainMap ? t.rainMap[k] : 1) + (t.rainMapB ? b * t.rainMapB[k] : 0);

/** One forward step. rain and rainB in m/s, src an optional extra source per cell in m/s. */
export function step(
  t: Terrain, s: State, dt: number, rain: number, p: Numerics = DEFAULT_NUMERICS, src?: Float64Array, rainB = 0,
): State {
  const { nx, ny, dx, z, f, outlet } = t;
  const m = nx * ny;
  const o = zeroState(t), fo = newOut();
  forEachFace(t, s, (k, _r, isX, fi) => {
    face(fi, dt, dx, p, fo);
    (isX ? o.qx : o.qy)[k] = fo.q;
    (isX ? o.ux : o.uy)[k] = fo.u;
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
      const fall = rainOn(t, k, rain, rainB) + (src ? src[k] : 0);
      const hs = s.h[k] + dt * fall - (dt / dx) * div + dhLink[k];
      o.h[k] = Math.max(hs - f[k] * dt, 0);
    }
  return o;
}

type FaceFn = (k: number, r: number, isX: boolean, f: FaceIn) => void;

/** Visits every interior face with the values around it. k and r are the cells it joins. */
function forEachFace(t: Terrain, s: State, fn: FaceFn): void {
  const { nx, ny, z, n } = t;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      for (const isX of [true, false]) {
        if (isX ? i === nx - 1 : j === ny - 1) continue;
        const a = isX ? 1 : nx, b = isX ? nx : 1; // steps along and across the flow
        const q = isX ? s.qx : s.qy, u = isX ? s.ux : s.uy, v = isX ? s.qy : s.qx;
        const low = isX ? i > 0 : j > 0; // is there a previous face along the flow?
        const under = isX ? j > 0 : i > 0; // is there a face alongside, low side?
        const over = isX ? j < ny - 1 : i < nx - 1;
        fn(k, k + a, isX, {
          hL: s.h[k], hR: s.h[k + a], dz: z[k + a] - z[k], n: 0.5 * (n[k] + n[k + a]),
          q0: q[k], qm: low ? q[k - a] : 0, qp: q[k + a],
          u0: u[k], um: low ? u[k - a] : 0, up: u[k + a],
          vT: 0.5 * (v[k] + v[k + a]), vB: under ? 0.5 * (v[k - b] + v[k - b + a]) : 0,
          uT: over ? u[k + b] : 0, uB: under ? u[k - b] : 0,
        });
      }
    }
}

/**
 * Limiter for the backward run. Water moves less than one cell in a step, so its price should be some mix
 * of the prices around it one step later. Where the exact step gives a price far outside the lowest and the
 * highest found within two cells, it is blended with a plain mix that cannot leave them (the price where
 * the water flows to), just enough to come back. The prices of momentum on the faces of that cell are
 * scaled down by the same share. SLACK is how far outside is too far, as a share of the range: waves do
 * carry prices a little past it, and stopping that costs more accuracy than it gains.
 */
const SLACK = 0.1;
export function limitPrices(before: State, later: Float64Array, s: State, nx: number, ny: number, dtdx: number): void {
  const keep = new Float64Array(nx * ny).fill(1), kin = (5 / 3) * dtdx; // a flood wave runs at 5/3 of the water's speed
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i, a = later[k];
      let lo = a, hi = a;
      for (let r = Math.max(j - 2, 0); r <= Math.min(j + 2, ny - 1); r++)
        for (let c = Math.max(i - 2, 0); c <= Math.min(i + 2, nx - 1); c++) {
          lo = Math.min(lo, later[r * nx + c]);
          hi = Math.max(hi, later[r * nx + c]);
        }
      const slack = SLACK * (hi - lo);
      lo -= slack;
      hi += slack;
      const out = [ // [cell the water flows to, share that gets there]
        [k + 1, i < nx - 1 ? s.ux[k] : 0], [k - 1, i > 0 ? -s.ux[k - 1] : 0],
        [k + nx, j < ny - 1 ? s.uy[k] : 0], [k - nx, j > 0 ? -s.uy[k - nx] : 0],
      ].filter(([, u]) => u > 0).map(([q, u]) => [q, u * kin]);
      const all = Math.max(out.reduce((q, [, w]) => q + w, 0), 1);
      const mix = out.reduce((q, [c, w]) => q + (w / all) * (later[c] - a), a);
      const d = before.h[k] - mix, room = d > 0 ? hi - mix : mix - lo;
      if (Math.abs(d) > room) keep[k] = Math.max(room, 0) / Math.abs(d);
      before.h[k] = mix + keep[k] * d;
    }
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i, x = i < nx - 1 ? Math.min(keep[k], keep[k + 1]) : keep[k], y = j < ny - 1 ? Math.min(keep[k], keep[k + nx]) : keep[k];
      before.qx[k] *= x;
      before.ux[k] *= x;
      before.qy[k] *= y;
      before.uy[k] *= y;
    }
}

/** One step of the discrete adjoint: maps sensitivities after the step to before it. */
export function adjointStep(
  t: Terrain, s: State, after: State, adj: State, dt: number, p: Numerics = DEFAULT_NUMERICS, limited = false,
): { before: State; dSource: Float64Array; dInfil: Float64Array } {
  const { nx, ny, dx, z, outlet } = t;
  const m = nx * ny;
  const b = zeroState(t);
  // Reverse of the mass update. a = sensitivity of J to the pre-infiltration depth.
  const a = new Float64Array(m);
  for (let k = 0; k < m; k++) a[k] = !outlet[k] && after.h[k] > 0 ? adj.h[k] : 0;
  b.h.set(a);
  // Reverse of the momentum update.
  const o = newOut();
  forEachFace(t, s, (k, r, isX, fi) => {
    const lu = (isX ? adj.ux : adj.uy)[k];
    const lq = (isX ? adj.qx : adj.qy)[k] + (dt / dx) * (a[r] - a[k]);
    if (lq === 0 && lu === 0) return;
    face(fi, dt, dx, p, o);
    if (o.hf === 0) return;
    const mu = lq + lu / o.hf; // u' = q'/hf passes its sensitivity on to q' and to hf
    const e = (-lu * o.u) / o.hf;
    b.h[k] += mu * o.dhL + e * o.dfL;
    b.h[r] += mu * o.dhR + e * o.dfR;
    const i = k % nx, j = Math.floor(k / nx);
    const st = isX ? 1 : nx, sc = isX ? nx : 1;
    const low = isX ? i > 0 : j > 0, under = isX ? j > 0 : i > 0, over = isX ? j < ny - 1 : i < nx - 1;
    const Q = isX ? b.qx : b.qy, U = isX ? b.ux : b.uy, V = isX ? b.qy : b.qx;
    Q[k] += mu * o.dq0;
    U[k] += mu * o.du0;
    Q[k + st] += mu * o.dqp;
    U[k + st] += mu * o.dup;
    if (low) {
      Q[k - st] += mu * o.dqm;
      U[k - st] += mu * o.dum;
    }
    V[k] += 0.5 * mu * o.dvT;
    V[k + st] += 0.5 * mu * o.dvT;
    if (under) {
      V[k - sc] += 0.5 * mu * o.dvB;
      V[k - sc + st] += 0.5 * mu * o.dvB;
      U[k - sc] += mu * o.duB;
    }
    if (over) U[k + sc] += mu * o.duT;
  });
  if (limited) limitPrices(b, a, s, nx, ny, dt / dx);
  for (const l of t.links ?? []) {
    const { da, db } = linkFlow(l, z, s.h, dt, dx);
    const w = ((a[l.b] - a[l.a]) * dt) / (dx * dx);
    b.h[l.a] += w * da;
    b.h[l.b] += w * db;
  }
  return { before: b, dSource: a.map((v) => v * dt), dInfil: a.map((v) => -v * dt) };
}

export interface Storm {
  dt: number;
  /** optional time step per step, when it varies */
  dts?: number[];
  steps: number;
  /** rain rate (m/s) for step i, and the rate of the second rain map */
  rain: (i: number) => number;
  rainB?: (i: number) => number;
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
    s = step(t, s, storm.dts?.[i] ?? storm.dt, storm.rain(i), p, src, storm.rainB?.(i));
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

/** Full reverse sweep, exact unless `limited`. Stores every state, so only for small grids and tests. */
export function gradient(
  t: Terrain, storm: Storm, dmg: Damage, p: Numerics = DEFAULT_NUMERICS, init?: State, src?: Float64Array, limited = false,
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
    const ra = storm.rain(i), rb = storm.rainB?.(i) ?? 0;
    const a = adjointStep(t, st[i], st[i + 1], adj, storm.dts?.[i] ?? storm.dt, p, limited);
    for (let k = 0; k < m; k++) {
      grad.source[k] += a.dSource[k];
      grad.rain[k] += a.dSource[k] * rainOn(t, k, ra, rb);
      grad.infil[k] += a.dInfil[k];
    }
    adj = a.before;
  }
  return { J: r.J, grad, run: r };
}
