import { describe, expect, it } from 'vitest';
import { run, step, zeroState } from '../src/solver/reference.ts';
import { damBreak, dryWave, rainOnPlane, uniformFlow } from '../src/validation/benchmarks.ts';
import { rng, town } from './scenes.ts';

describe('problems with exact answers', () => {
  it('still water stays still over rough ground', () => {
    const { t } = town();
    const r = rng(5), dry = { ...t, f: t.f.map(() => 0), outlet: new Uint8Array(t.outlet.length), links: [] };
    let s = zeroState(dry);
    for (let k = 0; k < s.h.length; k++) s.h[k] = Math.max(6 + 0 * r() - t.z[k], 0);
    for (let i = 0; i < 500; i++) s = step(dry, s, 0.3, 0);
    expect(Math.max(...s.qx.map(Math.abs), ...s.qy.map(Math.abs))).toBeLessThan(1e-9);
  });

  it('conserves water to rounding error', () => {
    const { t, storm } = town();
    const closed = { ...t, f: t.f.map(() => 0), outlet: new Uint8Array(t.outlet.length) };
    const res = run(closed, storm);
    let rain = 0;
    for (let i = 0; i < storm.steps; i++) rain += storm.rain(i) * storm.dt;
    const total = res.final.h.reduce((a, b) => a + b, 0);
    expect(Math.abs(total / (rain * t.nx * t.ny) - 1)).toBeLessThan(1e-10);
  });

  it('rain on a slope follows the kinematic wave', () => {
    const b = rainOnPlane();
    console.log('plane NRMSE', b.nrmse.toFixed(4));
    expect(b.nrmse).toBeLessThan(0.03);
  });

  it('settles at the Manning depth', () => {
    for (const S of [0.005, 0.01]) {
      const u = uniformFlow(S);
      console.log(`slope ${S} Froude ${u.froude.toFixed(2)} exact ${u.exact.toFixed(3)} model ${u.model.toFixed(3)}`);
      expect(Math.abs(u.model / u.exact - 1)).toBeLessThan(0.02);
    }
  });

  it('flood wave over dry ground: exact behind the front, and the front converges', () => {
    const [b, fine] = [dryWave(undefined, 10), dryWave(undefined, 5)];
    const body = Math.max(...b.x.map((x, i) => (x < 1200 ? Math.abs(b.model[i] - b.exact[i]) : 0)));
    console.log('dry wave NRMSE', b.nrmse.toFixed(4), 'half the cell size', fine.nrmse.toFixed(4), 'worst error behind the front (m)', body.toFixed(4));
    expect(body).toBeLessThan(0.002);
    expect(b.nrmse).toBeLessThan(0.02);
    expect(fine.nrmse).toBeLessThan(0.75 * b.nrmse);
  });

  it('dam break: right wave, known small error', () => {
    const b = damBreak();
    console.log('dam break NRMSE', b.nrmse.toFixed(4));
    expect(b.nrmse).toBeLessThan(0.04);
  });
});
