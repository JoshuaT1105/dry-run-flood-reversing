import { describe, expect, it } from 'vitest';
import { gradient, run } from '../src/solver/reference.ts';
import { rng, town } from './scenes.ts';

/**
 * Taylor test. If the gradient g is exact, then
 *   | J(x + e d) - J(x) |            shrinks like e
 *   | J(x + e d) - J(x) - e g.d |    shrinks like e^2
 * An almost-right gradient fails the second line.
 */
function taylor(J: (e: number) => number, J0: number, gd: number, eps: number[]) {
  const r1 = eps.map((e) => Math.abs(J(e) - J0 - e * gd));
  const rates = r1.slice(1).map((v, i) => Math.log(r1[i] / v) / Math.log(eps[i] / eps[i + 1]));
  return { r1, rates };
}

describe('discrete adjoint', () => {
  const { t, storm, dmg } = town();
  const g = gradient(t, storm, dmg);
  const m = t.nx * t.ny;

  it('the test town actually floods', () => {
    expect(g.J).toBeGreaterThan(1000);
    expect(Math.max(...g.run.hMax)).toBeGreaterThan(0.3);
  });

  it('matches finite differences for extra water in single cells', () => {
    const r = rng(3);
    let checked = 0;
    for (let c = 0; c < 200 && checked < 12; c++) {
      const k = Math.floor(r() * m);
      if (Math.abs(g.grad.source[k]) < 1e6) continue;
      const e = 1e-9;
      const f = (s: number) => {
        const src = new Float64Array(m);
        src[k] = s;
        return run(t, storm, dmg, false, undefined, undefined, src).J;
      };
      const fd = (f(e) - f(-e)) / (2 * e);
      expect(Math.abs(fd / g.grad.source[k] - 1)).toBeLessThan(2e-3);
      checked++;
    }
    expect(checked).toBe(12);
  });

  it('passes the Taylor test (second order) for a random source direction', () => {
    const r = rng(11);
    const d = Float64Array.from({ length: m }, () => r() / 3.6e6);
    const gd = d.reduce((s, v, k) => s + v * g.grad.source[k], 0);
    const J = (e: number) => run(t, storm, dmg, false, undefined, undefined, d.map((v) => v * e)).J;
    const { r1, rates } = taylor(J, g.J, gd, [1e-1, 5e-2, 2.5e-2, 1.25e-2, 6.25e-3]);
    console.log('source  remainder', r1.map((v) => v.toExponential(2)).join(' '), 'rates', rates.map((v) => v.toFixed(2)).join(' '));
    expect(rates.at(-1)!).toBeGreaterThan(1.8);
  });

  it('passes the Taylor test for infiltration capacity', () => {
    const r = rng(12);
    const d = Float64Array.from({ length: m }, () => r() / 3.6e6);
    const gd = d.reduce((s, v, k) => s + v * g.grad.infil[k], 0);
    const J = (e: number) => run({ ...t, f: t.f.map((v, k) => v + e * d[k]) }, storm, dmg).J;
    const { r1, rates } = taylor(J, g.J, gd, [1e-1, 5e-2, 2.5e-2, 1.25e-2, 6.25e-3]);
    console.log('infil   remainder', r1.map((v) => v.toExponential(2)).join(' '), 'rates', rates.map((v) => v.toFixed(2)).join(' '));
    expect(rates.at(-1)!).toBeGreaterThan(1.8);
  });
});
