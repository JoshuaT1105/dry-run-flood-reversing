import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import { CURVE_N } from '../src/solver/glsl.ts';
import { gradient, type Damage } from '../src/solver/reference.ts';
import { runNative } from '../tools/native.ts';
import { town } from './scenes.ts';

const rel = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let n = 0, d = 0;
  for (let k = 0; k < b.length; k++) { n += (a[k] - b[k]) ** 2; d += b[k] ** 2; }
  return Math.sqrt(n / d);
};

/** Built by hand with gcc: see "Checking it" in README.md. */
const built = existsSync(new URL('../tools/native/flood', import.meta.url));
if (!built) console.warn('tools/native/flood is not built, so the C version is not tested.');

it.skipIf(!built)('native solver and its reverse sweep match the double-precision reference', () => {
  const { t, dmg } = town(48, 32);
  const m = t.nx * t.ny, step = 0.15;
  const home = Array.from({ length: CURVE_N }, (_, i) => 1 - Math.exp(-0.9 * (i * step) ** 2));
  const weight = new Float32Array(2 * m);
  dmg.weight.forEach((w, k) => (weight[2 * k] = w));
  const rainMap = Float32Array.from({ length: m }, (_, k) => 0.7 + (0.6 * (k % 48)) / 48), rainMapB = Float32Array.from({ length: m }, (_, k) => 1.2 - (0.5 * k) / m);
  const rainB = Array.from({ length: 12 }, (_, i) => (i < 11 ? 5 * i : 0) / 3.6e6);
  const rain = Array.from({ length: 12 }, (_, i) => (i < 9 ? 90 + 30 * Math.sin(i) : 0) / 3.6e6);
  const go = (gradient: true | 'exact') => runNative({
    nx: t.nx, ny: t.ny, dx: t.dx, rain, rainB, rainStep: 60, tEnd: 720, gradient, alpha: 0.4, curves: { home, business: home, step },
    grid: { z: Float32Array.from(t.z), n: Float32Array.from(t.n), f: Float32Array.from(t.f), outlet: t.outlet, links: t.links, weight, rainMap, rainMapB },
  });
  const r = go('exact');
  const datum = Math.min(...Float32Array.from(t.z));
  const F = (a: Float64Array, o = 0) => Float64Array.from(a, (v) => Math.fround(Math.fround(v) - o));
  const T = { ...t, z: F(t.z, datum), n: F(t.n), f: F(t.f), rainMap: Float64Array.from(rainMap), rainMapB: Float64Array.from(rainMapB), links: t.links!.map((l) => ({ ...l, za: l.za - datum, zb: l.zb - datum })) };
  const dts = [...r.dts].flatMap((d) => Array(64).fill(d) as number[]);
  let c = 0;
  const mid = dts.map((d) => { const v = c + d / 2; c += d; return v; });
  const at = (h: number) => { const x = Math.min(h / step, CURVE_N - 1.0001), i = Math.floor(x); return [i, x - i]; };
  const D: Damage = {
    weight: dmg.weight,
    frac: (h) => { const [i, f] = at(h); return home[i] + (home[i + 1] - home[i]) * f; },
    dfrac: (h) => { const [i] = at(h); return (home[i + 1] - home[i]) / step; },
  };
  const storm = { dt: dts[0], dts, steps: dts.length, rain: (i: number) => rain[Math.floor(mid[i] / 60)] ?? 0, rainB: (i: number) => rainB[Math.floor(mid[i] / 60)] ?? 0 };
  const ref = gradient(T, storm, D);
  expect(Math.abs(r.J / ref.J - 1)).toBeLessThan(1e-4);
  expect(rel(r.hMax, ref.run.hMax)).toBeLessThan(1e-4);
  expect(rel(r.maps.source, ref.grad.source)).toBeLessThan(1e-3);
  expect(rel(r.maps.rain, ref.grad.rain)).toBeLessThan(1e-3);
  // and once more with the limiter, as the maps of real towns are made
  const kept = go(true), held = gradient(T, storm, D, undefined, undefined, undefined, true);
  console.log('limited: C against reference', rel(kept.maps.rain, held.grad.rain).toExponential(1), ' limited against exact', rel(held.grad.rain, ref.grad.rain).toExponential(1));
  expect(rel(kept.maps.source, held.grad.source)).toBeLessThan(1e-3);
  expect(rel(kept.maps.rain, held.grad.rain)).toBeLessThan(1e-3);
});
