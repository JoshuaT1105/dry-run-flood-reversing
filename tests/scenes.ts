import type { Damage, Storm, Terrain } from '../src/solver/reference.ts';

/** Small repeatable random numbers so every test run is identical. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A little town: a valley with a street, houses, a drain and a culvert under a road. */
export function town(nx = 40, ny = 28, dx = 8): { t: Terrain; storm: Storm; dmg: Damage } {
  const r = rng(7);
  const m = nx * ny;
  const z = new Float64Array(m), n = new Float64Array(m), f = new Float64Array(m);
  const outlet = new Uint8Array(m), weight = new Float64Array(m);
  const at = (i: number, j: number) => j * nx + i;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const k = at(i, j);
      const mid = ny / 2 + 3 * Math.sin(i / 7);
      z[k] = 0.02 * dx * (nx - i) + 0.05 * dx * Math.abs(j - mid) + 0.15 * r();
      n[k] = 0.03 + 0.05 * r();
      f[k] = (r() < 0.4 ? 2 : 12) / 3.6e6;
      if (i === nx - 1) outlet[k] = 1;
    }
  // a road embankment across the valley with a culvert
  for (let j = 0; j < ny; j++) z[at(18, j)] += 1.4;
  const cj = Math.round(ny / 2 + 3 * Math.sin(18 / 7));
  const links = [{ a: at(17, cj), b: at(19, cj), cda: 1.2, za: z[at(17, cj)], zb: z[at(19, cj)] }];
  // houses
  for (const [i, j] of [[24, 13], [27, 16], [30, 12], [33, 15], [22, 17]]) {
    for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) z[at(i + a, j + b)] += 5;
    for (let b = -1; b < 3; b++) for (let a = -1; a < 3; a++)
      if (a < 0 || b < 0 || a > 1 || b > 1) weight[at(i + a, j + b)] += 250000 / 12;
  }
  const storm: Storm = {
    dt: 0.8, steps: 900,
    rain: (i) => ((i < 700 ? 90 : 0) * (1 + 0.5 * Math.sin(i / 90))) / 3.6e6,
  };
  const dmg: Damage = {
    weight,
    frac: (h) => 1 - Math.exp(-0.9 * h * h),
    dfrac: (h) => 1.8 * h * Math.exp(-0.9 * h * h),
  };
  return { t: { nx, ny, dx, z, n, f, outlet, links }, storm, dmg };
}
