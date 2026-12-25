/**
 * Works out once, before the first picture, how sun and sky reach every place on the model. The answer is one picture of the
 * town that every material looks up, which costs far less than shadow maps and also works for walls, roofs and tree crowns:
 *   red    how high the shadow reaches above the ground here
 *   green  how high the surroundings stand above the ground here, for the dimmer light in narrow places
 *   blue   slope of the ground to the east, alpha  slope to the north
 */
import type { Building } from '../../town/scene.ts';

export interface Land { cols: number; rows: number; res: number; x0: number; y1: number; z: Float32Array }
export interface LightMap { cols: number; rows: number; res: number; x0: number; y1: number; data: Uint8Array }

/** Heights that the full byte stands for, m; both are stored as square roots. */
export const SHADOW_TOP = 64, AROUND_TOP = 32, SLOPE_TOP = 2;

/**
 * @param trees  x, y, ground, crown radius, height, seed of every tree (see trees.ts)
 * @param sun    direction to the sun on the stretched model: east, north, up
 * @param tall   drawn height of a building for each metre of its real height, before the stretch
 */
export function lightMap(T: Land, buildings: Building[], trees: Float32Array, sun: [number, number, number], stretch: number, tall: number): LightMap {
  const k = Math.max(1, Math.round(T.res / 2.2)), res = T.res / k, W = T.cols * k, H = T.rows * k;
  const ground = new Float32Array(W * H);
  const edge = (i: number, n: number) => {
    const u = Math.min(Math.max((i + 0.5) / k - 0.5, 0), n - 1.001), a = Math.floor(u);
    return [a, u - a];
  };
  const across = Array.from({ length: W }, (_, c) => edge(c, T.cols)), ci = Int32Array.from(across, (v) => v[0]), cf = Float32Array.from(across, (v) => v[1]);
  for (let r = 0; r < H; r++) {
    const [j, g] = edge(r, T.rows), a = j * T.cols, b = a + T.cols;
    for (let c = 0; c < W; c++) {
      const i = ci[c], f = cf[c];
      ground[r * W + c] = (T.z[a + i] * (1 - f) + T.z[a + i + 1] * f) * (1 - g) + (T.z[b + i] * (1 - f) + T.z[b + i + 1] * f) * g;
    }
  }

  const top = ground.slice();
  for (const b of buildings) fill(b.ring, W, H, res, T.x0, T.y1, (n) => { top[n] = Math.max(top[n], b.z + b.h * tall); });
  for (let i = 0; i < trees.length; i += 6) {
    const u = (trees[i] - T.x0) / res - 0.5, v = (T.y1 - trees[i + 1]) / res - 0.5, R = trees[i + 3] / res, z = trees[i + 2], h = trees[i + 4];
    for (let r = Math.max(0, Math.ceil(v - R)); r <= Math.min(H - 1, v + R); r++)
      for (let c = Math.max(0, Math.ceil(u - R)); c <= Math.min(W - 1, u + R); c++) {
        const q = ((c - u) ** 2 + (r - v) ** 2) / (R * R);
        if (q < 1) top[r * W + c] = Math.max(top[r * W + c], z + h * (0.55 + 0.42 * Math.sqrt(1 - q)));
      }
  }

  // The shadow's upper edge sinks with every step away from the sun. Mixing two neighbours at each step softens it with distance.
  const data = new Uint8Array(4 * W * H), flat = Math.hypot(sun[0], sun[1]) || 1e-6, sx = sun[0] / flat, sy = sun[1] / flat;
  const byRow = Math.abs(sy) >= Math.abs(sx), main = byRow ? sy : sx, side = (byRow ? sx : sy) / Math.abs(main);
  const drop = (res / Math.abs(main)) * (sun[2] / flat) / stretch;
  // Step to the neighbour nearer the sun: rows run south, columns run east.
  const n1 = byRow ? H : W, n2 = byRow ? W : H, step1 = byRow ? W : 1, step2 = byRow ? 1 : W;
  const toSun = byRow ? (sy > 0 ? -1 : 1) : sx > 0 ? 1 : -1, sideways = byRow ? side : -side;
  const base = Math.floor(sideways), f = sideways - base;
  let last = new Float32Array(n2).fill(-1e3), now = new Float32Array(n2);
  for (let q = 0; q < n1; q++) {
    const i = toSun < 0 ? q : n1 - 1 - q;
    for (let j = 0; j < n2; j++) {
      const a = Math.min(Math.max(j + base, 0), n2 - 1), b = Math.min(Math.max(j + base + 1, 0), n2 - 1), n = i * step1 + j * step2;
      const reach = last[a] * (1 - f) + last[b] * f - drop, up = reach - ground[n];
      data[4 * n] = up <= 0 ? 0 : Math.min(255, 255 * Math.sqrt(up / SHADOW_TOP));
      now[j] = Math.max(top[n], reach);
    }
    [last, now] = [now, last];
  }

  const mean = blur(top, W, H, Math.max(1, Math.round(5 / res)));
  const root = (v: number) => Math.round(127.5 + 127.5 * Math.sign(v) * Math.sqrt(Math.min(1, Math.abs(v) / SLOPE_TOP)));
  for (let r = 0; r < H; r++) {
    const up = Math.max(r - k, 0) * W, down = Math.min(r + k, H - 1) * W;
    for (let c = 0; c < W; c++) {
      const n = r * W + c, w = Math.max(c - k, 0), e = Math.min(c + k, W - 1);
      data[4 * n + 1] = 255 * Math.sqrt(Math.min(1, Math.max(0, mean[n] - ground[n]) / AROUND_TOP));
      data[4 * n + 2] = root((ground[r * W + e] - ground[r * W + w]) / (2 * k * res));
      data[4 * n + 3] = root((ground[up + c] - ground[down + c]) / (2 * k * res));
    }
  }
  return { cols: W, rows: H, res, x0: T.x0, y1: T.y1, data };
}

/** Visits every cell whose centre lies in a ring of corner pairs in decimetres. */
function fill(ring: number[], W: number, H: number, res: number, x0: number, y1: number, set: (n: number) => void): void {
  const n = ring.length / 2;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { const v = (y1 - ring[2 * i + 1] / 10) / res - 0.5; lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const cut: number[] = [];
  for (let r = Math.max(0, Math.ceil(lo)); r <= Math.min(H - 1, hi); r++) {
    cut.length = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = (y1 - ring[2 * i + 1] / 10) / res - 0.5, b = (y1 - ring[2 * j + 1] / 10) / res - 0.5;
      if (a <= r !== b <= r) {
        const xa = (ring[2 * i] / 10 - x0) / res - 0.5, xb = (ring[2 * j] / 10 - x0) / res - 0.5;
        cut.push(xa + ((r - a) / (b - a)) * (xb - xa));
      }
    }
    cut.sort((a, b) => a - b);
    for (let i = 0; i + 1 < cut.length; i += 2)
      for (let c = Math.max(0, Math.ceil(cut[i])); c <= Math.min(W - 1, cut[i + 1]); c++) set(r * W + c);
  }
}

/** Two running means each way, which is close to a soft round blur. */
function blur(a: Float32Array, W: number, H: number, R: number): Float32Array {
  let src = a;
  const dst = new Float32Array(a.length), out = new Float32Array(a.length), full = 2 * R + 1;
  for (let pass = 0; pass < 2; pass++) {
    for (let r = 0; r < H; r++) {
      const o = r * W;
      let sum = src[o] * (R + 1);
      for (let i = 1; i <= R; i++) sum += src[o + Math.min(i, W - 1)];
      for (let c = 0; c < W; c++) {
        dst[o + c] = sum / full;
        sum += src[o + Math.min(c + R + 1, W - 1)] - src[o + Math.max(c - R, 0)];
      }
    }
    const sums = new Float64Array(W);
    for (let c = 0; c < W; c++) sums[c] = dst[c] * (R + 1);
    for (let i = 1; i <= R; i++) for (let c = 0; c < W; c++) sums[c] += dst[Math.min(i, H - 1) * W + c];
    for (let r = 0; r < H; r++) {
      const plus = Math.min(r + R + 1, H - 1) * W, minus = Math.max(r - R, 0) * W, o = r * W;
      for (let c = 0; c < W; c++) { out[o + c] = sums[c] / full; sums[c] += dst[plus + c] - dst[minus + c]; }
    }
    src = out; // read to its end before it is written again
  }
  return out;
}
