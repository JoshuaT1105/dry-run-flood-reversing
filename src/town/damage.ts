/** Dollars of damage from the deepest water at each wall. */
import { CURVES, type Scene } from './scene.ts';

/** Reads a depth-damage curve: share of the building's value lost at a depth in metres. */
export function loss(curve: ArrayLike<number>, depth: number): number {
  const x = Math.min(depth / CURVES.step, curve.length - 1.001), i = Math.floor(x);
  return curve[i] + (curve[i + 1] - curve[i]) * (x - i);
}

/** Dollars of damage in every cell. */
export function damageMap(s: Scene, peak: ArrayLike<number>): Float32Array {
  const w = s.grid.weight!, o = new Float32Array(s.nx * s.ny);
  for (let k = 0; k < o.length; k++) if (w[2 * k] || w[2 * k + 1]) o[k] = w[2 * k] * loss(CURVES.home, peak[k]) + w[2 * k + 1] * loss(CURVES.business, peak[k]);
  return o;
}

/** Total dollars, and the largest share of its value each building loses at any wall. */
export function damage(s: Scene, peak: ArrayLike<number>): { usd: number; share: Float32Array } {
  const w = s.grid.weight!, n = s.nx, share = new Float32Array(s.value.length);
  let usd = 0;
  for (let k = 0; k < peak.length; k++) {
    if (!w[2 * k] && !w[2 * k + 1]) continue;
    const home = loss(CURVES.home, peak[k]), shop = loss(CURVES.business, peak[k]);
    usd += w[2 * k] * home + w[2 * k + 1] * shop;
    for (const q of [k - 1, k + 1, k - n, k + n]) {
      const id = s.building[q];
      if (id) share[id - 1] = Math.max(share[id - 1], s.business[id - 1] ? shop : home);
    }
  }
  return { usd, share };
}
