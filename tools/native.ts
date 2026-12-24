/** Runs the native solver from Node. Same inputs and outputs as the GPU solver. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Curves, GridInput, GradientMaps } from '../src/solver/gpu.ts';

export interface NativeJob {
  nx: number; ny: number; dx: number;
  grid: GridInput;
  /** rain rate (m/s) per interval of rainStep seconds */
  rain: ArrayLike<number>;
  rainStep: number;
  tEnd: number;
  curves: Curves;
  gradient?: boolean;
  probes?: number[];
  snaps?: number[];
  alpha?: number; theta?: number; frMax?: number; hEps?: number; dtMax?: number; adv?: number;
}
export interface NativeResult {
  J: number;
  h: Float32Array; hMax: Float32Array; tMax: Float32Array; qMax: Float32Array;
  maps: GradientMaps;
  dts: Float32Array;
  /** rows of [time, depth at probe 0, depth at probe 1, ...], one per chunk */
  series: number[][];
  snaps: Float32Array[];
}
const EXE = fileURLToPath(new URL('./native/flood', import.meta.url));

export function runNative(j: NativeJob): NativeResult {
  const m = j.nx * j.ny, links = j.grid.links ?? [], probes = j.probes ?? [], snaps = j.snaps ?? [];
  const head = new ArrayBuffer(72), dv = new DataView(head);
  [0x444c4644, j.nx, j.ny, links.length, j.rain.length, j.gradient ? 1 : 0, probes.length, snaps.length]
    .forEach((v, i) => dv.setInt32(4 * i, v, true));
  [j.dx, j.tEnd, j.theta ?? 1, j.frMax ?? 2, j.hEps ?? 1e-4, j.alpha ?? 0.5, j.dtMax ?? 5, j.curves.step, j.rainStep, j.adv ?? 5]
    .forEach((v, i) => dv.setFloat32(32 + 4 * i, v, true));
  const f32 = (a: ArrayLike<number>) => Buffer.from(Float32Array.from(a).buffer);
  const raw = (a: Float32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
  const wr = new Float32Array(m), wb = new Float32Array(m);
  if (j.grid.weight) for (let k = 0; k < m; k++) { wr[k] = j.grid.weight[2 * k]; wb[k] = j.grid.weight[2 * k + 1]; }
  const lb = new ArrayBuffer(20 * links.length), lv = new DataView(lb);
  links.forEach((l, i) => {
    lv.setInt32(20 * i, l.a, true); lv.setInt32(20 * i + 4, l.b, true);
    lv.setFloat32(20 * i + 8, l.cda, true); lv.setFloat32(20 * i + 12, l.za, true); lv.setFloat32(20 * i + 16, l.zb, true);
  });
  const dir = mkdtempSync(join(tmpdir(), 'dryrun-'));
  try {
    writeFileSync(join(dir, 'in'), Buffer.concat([
      Buffer.from(head), f32(j.curves.home), f32(j.curves.business), raw(j.grid.z), raw(j.grid.n), raw(j.grid.f), raw(wr), raw(wb),
      raw(j.grid.rainMap ?? new Float32Array(m).fill(1)),
      Buffer.from(j.grid.outlet), Buffer.from(lb), f32(j.rain), Buffer.from(Int32Array.from(probes).buffer), f32(snaps),
    ]));
    execFileSync(EXE, [join(dir, 'in'), join(dir, 'out')], { stdio: ['ignore', 'inherit', 'inherit'] });
    const b = readFileSync(join(dir, 'out'));
    const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    const hd = new Int32Array(ab, 0, 4), nc = hd[2], np = hd[3];
    let o = 24;
    const take = (n: number) => { const a = new Float32Array(ab, o, n); o += 4 * n; return a; };
    const h = take(m), hMax = take(m), tMax = take(m), qMax = take(m);
    const maps = { source: take(m), rain: take(m), drain: take(m), peak: take(m) };
    const dts = take(nc), ps = take(nc * (np + 1));
    const series = Array.from({ length: nc }, (_, i) => [...ps.subarray(i * (np + 1), (i + 1) * (np + 1))]);
    return { J: new DataView(ab).getFloat64(16, true), h, hMax, tMax, qMax, maps, dts, series, snaps: snaps.map(() => take(m)) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
