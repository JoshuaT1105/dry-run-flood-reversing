/**
 * Paints the ground of a town in the colours of its land cover: the same recipe as data-pipeline/11_bake.py, small
 * enough to run in the browser. Places that see little open sky are darker. Sun, streets and trees come later, in the view.
 */
import type { Building } from '../../town/scene.ts';

const PX = 4, W = 1280, CELL = 10, CELLS = 512, SIDE = 5120;
type Paint = [number, number, number];
/** land cover number: colour of the model ground, the same as in 11_bake.py */
const PAINT: Record<number, Paint> = {
  1: [0.45, 0.53, 0.51], 5: [0.600, 0.620, 0.545], 6: [0.570, 0.640, 0.465], 7: [0.670, 0.690, 0.510], 8: [0.460, 0.510, 0.385],
  9: [0.540, 0.600, 0.445], 10: [0.690, 0.665, 0.590], 11: [0.490, 0.565, 0.465],
};

type Ctx = OffscreenCanvasRenderingContext2D;
const canvas = (n: number): Ctx => new OffscreenCanvas(n, n).getContext('2d', { willReadFrequently: true })!;

/** Trees of the woods, two or so in each cell, in the format of trees.gzb. None on streets, roofs or streams. */
export function woods(cover: Uint8Array, road: Uint8Array, building: Uint16Array, water: Uint8Array): Uint8Array {
  let s = 77;
  const random = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  let cells = 0;
  for (let k = 0; k < cover.length; k++) if (cover[k] === 8) cells++;
  // At most about 90 000: a town deep in the forest gets fewer, larger ones.
  const each = Math.min(2.4, 90000 / Math.max(cells, 1)), big = Math.sqrt(2.4 / each), list: number[] = [];
  for (let r = 3; r < CELLS - 3; r++)
    for (let c = 3; c < CELLS - 3; c++) {
      const k = r * CELLS + c, many = cover[k] === 8 ? each : 0;
      if (!many || road[k] || building[k] || water[k]) continue;
      for (let n = Math.floor(many + random()); n > 0; n--) {
        const x = Math.round((c + random()) * CELL * 10), y = Math.round((SIDE - (r + random()) * CELL) * 10), h = 13 + 11 * random();
        list.push(x, y, Math.round(h * 4), Math.round(Math.min(12, (3.0 + 2.2 * random()) * big) * 10));
      }
    }
  const n = list.length / 4, out = new Uint8Array(6 * n);
  for (let i = 0; i < n; i++) {
    const [x, y, h, w] = list.slice(4 * i, 4 * i + 4);
    out[i] = x & 255; out[n + i] = x >> 8; out[2 * n + i] = y & 255; out[3 * n + i] = y >> 8; out[4 * n + i] = h; out[5 * n + i] = w;
  }
  return out;
}

export async function paint(
  ground: Float32Array, buildings: Building[], cover: Uint8Array, lake: Uint8Array, sea: Uint8Array, water: Uint8Array, step: (share: number) => void,
): Promise<ImageBitmap> {
  // Ground between the cell centres.
  const z = new Float32Array(W * W);
  for (let r = 0; r < W; r++)
    for (let c = 0; c < W; c++) {
      const u = Math.min(Math.max(((c + 0.5) * PX) / CELL - 0.5, 0), CELLS - 1.001), v = Math.min(Math.max(((r + 0.5) * PX) / CELL - 0.5, 0), CELLS - 1.001);
      const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * CELLS + i;
      z[r * W + c] = (ground[k] * (1 - a) + ground[k + 1] * a) * (1 - b) + (ground[k + CELLS] * (1 - a) + ground[k + CELLS + 1] * a) * b;
    }
  // Land cover in its colours, softened from 10 m to 4 m.
  const small = canvas(CELLS), cells = small.createImageData(CELLS, CELLS), large = canvas(W);
  for (let k = 0; k < cover.length; k++) {
    const q = lake[k] || sea[k] ? PAINT[1] : water[k] === 3 ? PAINT[11] : PAINT[cover[k]] ?? PAINT[6];
    for (let i = 0; i < 3; i++) cells.data[4 * k + i] = 255 * q[i];
    cells.data[4 * k + 3] = 255;
  }
  small.putImageData(cells, 0, 0);
  large.imageSmoothingQuality = 'high';
  large.drawImage(small.canvas, 0, 0, W, W);
  const im = large.getImageData(0, 0, W, W), px = im.data;

  // Heights with the buildings on top.
  const tops = canvas(W), top = new Float32Array(W * W);
  for (const b of buildings) {
    tops.fillStyle = `rgb(${Math.min(255, Math.round(b.h * 3))},0,0)`;
    tops.beginPath();
    for (let i = 0; i < b.ring.length; i += 2) tops.lineTo(b.ring[i] / 10 / PX, (SIDE - b.ring[i + 1] / 10) / PX);
    tops.fill();
  }
  const hd = tops.getImageData(0, 0, W, W).data, roof = new Uint8Array(W * W);
  for (let k = 0; k < top.length; k++) { roof[k] = hd[4 * k + 3] > 5 ? 1 : 0; top[k] = z[k] + (hd[4 * k + 3] > 127 ? hd[4 * k] / 3 : 0); }
  step(0.15);

  // Open sky at every pixel, and patches a little lighter and darker.
  const DIRS = 12, STEPS = [1, 2, 3, 5, 8, 12, 18, 27], edge = 30;
  const rays: { o: number; d: number }[][][] = [];
  for (let p = 0; p < 4; p++) rays.push(Array.from({ length: DIRS }, (_, i) => {
    const a = (2 * Math.PI * (i + p / 4)) / DIRS;
    return STEPS.map((s) => ({ o: Math.round(-Math.cos(a) * s) * W + Math.round(Math.sin(a) * s), d: s * PX }));
  }));
  for (let r = 0; r < W; r++) {
    if (r % 64 === 63) { step(0.85 / (W / 64)); await new Promise((ok) => setTimeout(ok, 0)); }
    for (let c = 0; c < W; c++) {
      const k = r * W + c, z0 = top[k] + 0.05;
      let sky = 1;
      if (r > edge && c > edge && r < W - edge && c < W - edge) {
        let s = 0;
        for (const ray of rays[(r * 3 + c) & 3]) {
          let t = 0;
          for (const q of ray) { const v = (top[k + q.o] - z0) / q.d; if (v > t) t = v; }
          s += 1 - t / Math.sqrt(1 + t * t);
        }
        sky = s / DIRS;
      }
      const patch = 1 + 0.04 * Math.sin(c * 0.093 + 2 * Math.sin(r * 0.037)) * Math.sin(r * 0.081 + 2 * Math.sin(c * 0.029)), light = Math.min(1.05, (0.44 + 0.60 * sky ** 1.1) * patch);
      for (let i = 0; i < 3; i++) px[4 * k + i] *= light;
    }
  }
  // Under a building the picture carries on with the ground beside it, so no light or dark rim shows along the walls.
  const known = Uint8Array.from(roof, (v) => 1 - v);
  let gaps: number[] = [];
  for (let k = W; k < known.length - W; k++) if (!known[k]) gaps.push(k);
  while (gaps.length) {
    const left: number[] = [], done: number[] = [];
    for (const k of gaps) {
      let n = 0, a = 0, b = 0, g = 0;
      for (const o of [-W - 1, -W, -W + 1, -1, 1, W - 1, W, W + 1]) if (known[k + o]) { n++; a += px[4 * (k + o)]; b += px[4 * (k + o) + 1]; g += px[4 * (k + o) + 2]; }
      if (!n) { left.push(k); continue; }
      px[4 * k] = a / n; px[4 * k + 1] = b / n; px[4 * k + 2] = g / n;
      done.push(k);
    }
    if (!done.length) break;
    for (const k of done) known[k] = 1;
    gaps = left;
  }
  return createImageBitmap(im, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}
