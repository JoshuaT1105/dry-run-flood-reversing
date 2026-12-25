/**
 * Paints and lights a town as a plaster model: the same recipe as data-pipeline/11_bake.py, small
 * enough to run in the browser. Sky light from the open sky each point sees, plus a soft sun.
 */
import type { Building } from '../../town/scene.ts';

const PX = 4, W = 1280, CELL = 10, CELLS = 512, SIDE = 5120;
const AZ = (205 * Math.PI) / 180, EL = (42 * Math.PI) / 180;
export const SUN: [number, number, number] = [Math.sin(AZ) * Math.cos(EL), Math.cos(AZ) * Math.cos(EL), Math.sin(EL)];

type Ctx = OffscreenCanvasRenderingContext2D;

/** Coverage from 0 to 1 of whatever is drawn. */
function mask(draw: (g: Ctx) => void): Float32Array {
  const g = new OffscreenCanvas(W, W).getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = g.strokeStyle = '#fff';
  g.lineCap = g.lineJoin = 'round';
  draw(g);
  const d = g.getImageData(0, 0, W, W).data, a = new Float32Array(W * W);
  for (let k = 0; k < a.length; k++) a[k] = d[4 * k + 3] / 255;
  return a;
}

/** Cells of the 10 m grid, drawn large and softened. */
function soft(cells: Uint8Array, on: (v: number) => boolean): Float32Array {
  const s = new OffscreenCanvas(CELLS, CELLS), g = s.getContext('2d')!, im = g.createImageData(CELLS, CELLS);
  for (let k = 0; k < cells.length; k++) if (on(cells[k])) im.data[4 * k + 3] = 255;
  g.putImageData(im, 0, 0);
  return mask((q) => { q.imageSmoothingEnabled = true; q.drawImage(s, 0, 0, W, W); });
}

export async function paint(
  ground: Float32Array, buildings: Building[], roads: { line: [number, number][]; wide: number }[],
  wood: Uint8Array, lake: Uint8Array, sea: Uint8Array, water: Uint8Array, step: (share: number) => void,
): Promise<ImageBitmap> {
  // Ground between the cell centres.
  const z = new Float32Array(W * W);
  for (let r = 0; r < W; r++)
    for (let c = 0; c < W; c++) {
      const u = Math.min(Math.max(((c + 0.5) * PX) / CELL - 0.5, 0), CELLS - 1.001), v = Math.min(Math.max(((r + 0.5) * PX) / CELL - 0.5, 0), CELLS - 1.001);
      const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * CELLS + i;
      z[r * W + c] = (ground[k] * (1 - a) + ground[k + 1] * a) * (1 - b) + (ground[k + CELLS] * (1 - a) + ground[k + CELLS + 1] * a) * b;
    }
  const trace = (g: Ctx, ring: number[]) => {
    g.moveTo(ring[0] / 10 / PX, (SIDE - ring[1] / 10) / PX);
    for (let i = 2; i < ring.length; i += 2) g.lineTo(ring[i] / 10 / PX, (SIDE - ring[i + 1] / 10) / PX);
    g.closePath();
  };
  const roof = mask((g) => { g.beginPath(); for (const b of buildings) trace(g, b.ring); g.fill(); });
  const road = mask((g) => {
    for (const r of roads) {
      g.lineWidth = r.wide / PX;
      g.beginPath();
      r.line.forEach(([x, y], i) => (i ? g.lineTo(x / PX, (SIDE - y) / PX) : g.moveTo(x / PX, (SIDE - y) / PX)));
      g.stroke();
    }
  });
  const trees = soft(wood, (v) => v > 0), pool = soft(Uint8Array.from(lake, (v, k) => (v || sea[k] ? 1 : 0)), (v) => v > 0), creek = soft(water, (v) => v === 3);
  step(0.15);

  const top = new Float32Array(W * W);
  const heights = new OffscreenCanvas(W, W).getContext('2d', { willReadFrequently: true })!;
  for (const b of buildings) { heights.fillStyle = `rgb(${Math.min(255, Math.round(b.h * 3))},0,0)`; heights.beginPath(); trace(heights, b.ring); heights.fill(); }
  const hd = heights.getImageData(0, 0, W, W).data;
  for (let k = 0; k < top.length; k++) top[k] = z[k] + (roof[k] > 0.5 ? hd[4 * k] / 3 : 1.6 * trees[k] * (0.7 + 0.3 * Math.sin(k * 12.9898) * Math.sin(k * 0.37)));

  // Open sky and sun at every pixel.
  const DIRS = 12, STEPS = [1, 2, 3, 5, 8, 12, 18, 27], im = new ImageData(W, W), px = im.data;
  const rays: { o: number; d: number }[][][] = [];
  for (let p = 0; p < 4; p++) rays.push(Array.from({ length: DIRS }, (_, i) => {
    const a = (2 * Math.PI * (i + p / 4)) / DIRS;
    return STEPS.map((s) => ({ o: Math.round(-Math.cos(a) * s) * W + Math.round(Math.sin(a) * s), d: s * PX }));
  }));
  const sunRay = Array.from({ length: 36 }, (_, i) => ({ o: Math.round(-Math.cos(AZ) * (i + 1)) * W + Math.round(Math.sin(AZ) * (i + 1)), d: (i + 1) * PX }));
  const tan = Math.tan(EL), edge = 30;
  const PLASTER = [0.840, 0.853, 0.840], WOODS = [0.690, 0.742, 0.712], ROAD = [0.700, 0.725, 0.728], STREAM = [0.560, 0.640, 0.645];
  for (let r = 0; r < W; r++) {
    if (r % 64 === 63) { step(0.85 / (W / 64)); await new Promise((ok) => setTimeout(ok, 0)); }
    for (let c = 0; c < W; c++) {
      const k = r * W + c, z0 = top[k] + 0.05, inside = r > edge && c > edge && r < W - edge && c < W - edge;
      let sky = 1, sun = 1;
      if (inside) {
        let s = 0;
        for (const ray of rays[(r * 3 + c) & 3]) {
          let t = 0;
          for (const q of ray) { const v = (top[k + q.o] - z0) / q.d; if (v > t) t = v; }
          s += 1 - t / Math.sqrt(1 + t * t);
        }
        sky = s / DIRS;
        let worst = 0;
        if (r < W - 38 && c > 18) for (const q of sunRay) { const over = top[k + q.o] - z0 - tan * q.d; if (over > worst) worst = over; }
        sun = Math.max(0, 1 - worst / 1.6);
      }
      const R = Math.min(r + 1, W - 1), C = Math.min(c + 1, W - 1), gx = (z[r * W + C] - z[r * W + Math.max(c - 1, 0)]) / (2 * PX), gy = -(z[R * W + c] - z[Math.max(r - 1, 0) * W + c]) / (2 * PX);
      const ln = Math.sqrt((gx * gx + gy * gy) * 1.5625 + 1);
      const lam = Math.min(Math.max((-gx * 1.25 * SUN[0] - gy * 1.25 * SUN[1] + SUN[2]) / ln, 0), 1) / SUN[2];
      let a = PLASTER[0], b = PLASTER[1], g = PLASTER[2];
      const over = (m: number, q: number[]) => { a += (q[0] - a) * m; b += (q[1] - b) * m; g += (q[2] - g) * m; };
      over(trees[k] * (1 - road[k]), WOODS);
      // Cut edges of the layers the model is built from.
      const slope = Math.max(Math.hypot(gx, gy), 1e-3);
      for (const [h, dark] of [[2, 0.075], [10, 0.13]]) {
        const u = z[k] / h + 0.5, away = (Math.abs(u - Math.floor(u) - 0.5) * h) / slope, fade = Math.min(Math.max((h / slope - 5 * PX) / (6 * PX), 0), 1);
        const m = 1 - dark * Math.min(Math.max(1.4 - away / (0.7 * PX), 0), 1) * fade;
        a *= m; b *= m; g *= m;
      }
      over(road[k], ROAD);
      over(Math.max(pool[k], 0.7 * creek[k]), STREAM);
      const S = 0.46 * lam * sun, K = 0.55 * sky ** 1.15;
      px[4 * k] = 255 * a * (S * 1.03 + K * 0.93);
      px[4 * k + 1] = 255 * b * (S + K * 0.985);
      px[4 * k + 2] = 255 * g * (S * 0.955 + K * 1.045);
      px[4 * k + 3] = 255;
    }
  }
  // Under a building the picture carries on with the ground beside it, so no light or dark rim shows along the walls.
  const known = Uint8Array.from(roof, (v) => (v < 0.02 ? 1 : 0));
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
