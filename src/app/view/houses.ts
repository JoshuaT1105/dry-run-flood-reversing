/**
 * Buildings with roofs, eaves, chimneys and rooftop units. Outlines and heights are measured; the shape of each roof is a
 * good guess from the outline, because the open data does not hold it.
 */
import earcut from 'earcut';
import type { Building } from '../../town/scene.ts';

/** What a corner belongs to, for the colours. */
export const STOREY = 3.05, WALL = 0, SHOP = 1, FLAT = 2, TILES = 3, TRIM = 4;

export interface HouseMesh { pos: number[]; nor: number[]; uv: number[]; id: number[]; idx: number[] }
type P2 = [number, number];
/** Height above the foot as a x + b y + c, on coordinates around the middle of the building. */
type Plane = [number, number, number];

const HOMES = new Set(['', 'house', 'detached', 'semidetached_house', 'residential', 'terrace', 'shed', 'garage', 'garages', 'cabin', 'bungalow', 'farm', 'barn', 'church', 'religious', 'outbuilding', 'agricultural']);
const SHOPS = new Set(['retail', 'commercial', 'supermarket', 'office', 'kiosk', 'hotel', 'entertainment', 'restaurant']);
const at = (p: Plane, x: number, y: number) => p[0] * x + p[1] * y + p[2];

/** Part of a polygon where plane a is not above plane b. */
function below(poly: P2[], a: Plane, b: Plane): P2[] {
  const out: P2[] = [], side = (p: P2) => at(a, p[0], p[1]) - at(b, p[0], p[1]);
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], s = side(p), t = side(q);
    if (s <= 1e-6) out.push(p);
    if (s < -1e-6 && t > 1e-6 || s > 1e-6 && t < -1e-6) { const f = s / (s - t); out.push([p[0] + f * (q[0] - p[0]), p[1] + f * (q[1] - p[1])]); }
  }
  return out;
}

/** The outline moved outwards by d metres. */
function grow(poly: P2[], d: number): P2[] {
  const n = poly.length;
  return poly.map((p, i) => {
    const a = poly[(i + n - 1) % n], b = poly[(i + 1) % n];
    const u = [p[0] - a[0], p[1] - a[1]], v = [b[0] - p[0], b[1] - p[1]], lu = Math.hypot(u[0], u[1]) || 1, lv = Math.hypot(v[0], v[1]) || 1;
    const nx = u[1] / lu + v[1] / lv, ny = -u[0] / lu - v[0] / lv, l2 = nx * nx + ny * ny;
    const k = Math.min(2 / Math.max(l2, 0.3), 2.4) * d;
    return [p[0] + nx * k, p[1] + ny * k];
  });
}

const holds = (poly: P2[], x: number, y: number): boolean => {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) r = !r;
  }
  return r;
};

/** Finds the building that covers a point, to tell which walls are shared. */
function finder(all: Building[], on: boolean[]): (x: number, y: number, not: number) => boolean {
  const cells = new Map<number, number[]>(), S = 400, key = (i: number, j: number) => i * 100003 + j;
  const rings = all.map((b) => Array.from({ length: b.ring.length / 2 }, (_, i): P2 => [b.ring[2 * i], b.ring[2 * i + 1]]));
  rings.forEach((r, n) => {
    if (!on[n]) return;
    const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
    for (let i = Math.floor(Math.min(...xs) / S); i <= Math.floor(Math.max(...xs) / S); i++)
      for (let j = Math.floor(Math.min(...ys) / S); j <= Math.floor(Math.max(...ys) / S); j++) {
        const k = key(i, j), l = cells.get(k);
        if (l) l.push(n); else cells.set(k, [n]);
      }
  });
  return (x, y, not) => (cells.get(key(Math.floor(x / S), Math.floor(y / S))) ?? []).some((n) => n !== not && holds(rings[n], x, y));
}

/**
 * @param shown  whether a building stands on the model
 * @param tall   drawn height for each metre of real height, before the stretch
 */
export function houseMesh(all: Building[], shown: (b: Building) => boolean, tall: number, stretch: number): HouseMesh {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], id: number[] = [], idx: number[] = [], on = all.map(shown), covered = finder(all, on);
  all.forEach((b, number) => {
    if (!on[number]) return;
    let poly = Array.from({ length: b.ring.length / 2 }, (_, i): P2 => [b.ring[2 * i] / 10, b.ring[2 * i + 1] / 10]), area = 0, cx = 0, cy = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      area += (p[0] * q[1] - q[0] * p[1]) / 2;
      cx += p[0] / poly.length; cy += p[1] / poly.length;
    }
    poly = poly.map((p): P2 => [p[0] - cx, p[1] - cy]);
    if (area < 0) { poly.reverse(); area = -area; } // counter-clockwise seen from above, so outside is on the right of each wall
    poly = grow(poly, -0.04); // shared walls stand 8 cm apart, or the two would flicker
    const n = poly.length, foot = b.z, cls = b.cls ?? '';
    const push = (x: number, y: number, h: number, N: number[], u: number, v: number, kind: number) => {
      pos.push(x + cx, y + cy, foot + h * tall); nor.push(N[0], N[1], N[2]); uv.push(u, v); id.push(number, kind);
      return pos.length / 3 - 1;
    };
    /** Top of the highest full storey as a fraction of 256 m, carried next to the kind, so that no window sits in a parapet or gable. */
    const storeys = (h: number) => Math.min(0.99, (Math.max(1, Math.floor((h - 0.2) / STOREY)) * STOREY) / 256);
    // Turn with the longest wall and measure the box around the outline.
    let long = 0, ax = 1, ay = 0;
    for (let i = 0; i < n; i++) { const p = poly[i], q = poly[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > long) { long = l; ax = (q[0] - p[0]) / l; ay = (q[1] - p[1]) / l; } }
    const box = (x: number, y: number) => {
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const p of poly) { const u = p[0] * x + p[1] * y, v = -p[0] * y + p[1] * x; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
      return { u0, u1, v0, v1 };
    };
    let q = box(ax, ay);
    if (q.u1 - q.u0 < q.v1 - q.v0) { [ax, ay] = [-ay, ax]; q = box(ax, ay); }
    // Row houses: the ridge runs through the shared walls.
    let shared = 0, sx = 0, sy = 0;
    for (let i = 0; i < n; i++) {
      const p = poly[i], r = poly[(i + 1) % n], l = Math.hypot(r[0] - p[0], r[1] - p[1]);
      if (l < 4) continue;
      const nx = (r[1] - p[1]) / l, ny = -(r[0] - p[0]) / l;
      if (covered(((p[0] + r[0]) / 2 + nx * 0.7 + cx) * 10, ((p[1] + r[1]) / 2 + ny * 0.7 + cy) * 10, number) && l > shared) { shared = l; sx = nx; sy = ny; }
    }
    if (shared) { ax = sx; ay = sy; q = box(ax, ay); }
    const L = q.u1 - q.u0, B = q.v1 - q.v0, seed = Math.abs(Math.sin(number * 12.9898 + 4.1) * 43758.5453) % 1;
    const pitched = (HOMES.has(cls) ? area < 460 && b.h < 14 : area < 170 && !SHOPS.has(cls) && b.h < 9) && B < (shared ? 11 : 15) && area / (L * B) > 0.70;
    const planes: Plane[] = [];
    let kind = FLAT, wallTop = b.h;
    if (pitched) {
      kind = TILES;
      const half = B / 2, rise = Math.min(half * (0.62 + 0.30 * seed), 0.42 * b.h, 4.2), ridge = b.h + rise * 0.22, vm = (q.v0 + q.v1) / 2, um = (q.u0 + q.u1) / 2, k = rise / half;
      wallTop = ridge - rise;
      for (const s of [1, -1]) planes.push([s * ay * k, -s * ax * k, ridge + s * vm * k]);
      if (!shared && seed > 0.45 && L > B * 1.12) for (const s of [1, -1]) planes.push([-s * ax * k * 1.25, -s * ay * k * 1.25, ridge - rise + (L / 2 + s * um) * k * 1.25]);
    } else planes.push([0, 0, b.h - 0.1]);
    const roof = (x: number, y: number) => Math.min(...planes.map((p) => at(p, x, y)));

    const lid = pitched ? grow(poly, shared ? 0.03 : 0.49) : poly; // in a row the eaves would run into the next house
    planes.forEach((p, i) => {
      let part = lid;
      planes.forEach((o, j) => { if (j !== i && part.length > 2) part = below(part, p, o); });
      if (part.length < 3) return;
      const N = [-p[0] * tall * stretch, 1, p[1] * tall * stretch], l = Math.hypot(N[0], N[1], N[2]);
      const slope = Math.hypot(p[0], p[1]) || 1, first = part.map(([x, y]) => push(x, y, at(p, x, y), [N[0] / l, N[1] / l, N[2] / l], (x * -p[1] + y * p[0]) / slope, pitched ? (x * p[0] + y * p[1]) / slope : x * ax + y * ay, kind))[0];
      for (const t of earcut(part.flat())) idx.push(first + t);
    });

    const shop = (SHOPS.has(cls) ? SHOP : WALL) + storeys(wallTop), rim = pitched ? 0 : Math.min(0.55, 0.08 * b.h);
    for (let i = 0; i < n; i++) {
      const p = poly[i], r = poly[(i + 1) % n], l = Math.hypot(r[0] - p[0], r[1] - p[1]);
      if (l < 0.05) continue;
      const N = [(r[1] - p[1]) / l, 0, (r[0] - p[0]) / l], cuts = [0, 1];
      // The top of a gable wall follows the roof, so the wall is cut where the roof bends.
      for (let a = 0; a < planes.length; a++)
        for (let c = a + 1; c < planes.length; c++) {
          const s = at(planes[a], p[0], p[1]) - at(planes[c], p[0], p[1]), t = at(planes[a], r[0], r[1]) - at(planes[c], r[0], r[1]);
          if (s * t < 0) cuts.push(s / (s - t));
        }
      cuts.sort((a, c) => a - c);
      const panes = l < 2.2 ? 0 : Math.max(1, Math.round(l / 2.7));
      for (let c = 1; c < cuts.length; c++) {
        if (cuts[c] - cuts[c - 1] < 1e-4) continue;
        const corner = (t: number, up: boolean) => {
          const x = p[0] + t * (r[0] - p[0]), y = p[1] + t * (r[1] - p[1]), h = up ? roof(x, y) + rim : -1.6;
          return push(x, y, h, N, panes ? t * panes : -9, h, shop);
        };
        const o = corner(cuts[c - 1], false);
        corner(cuts[c], false); corner(cuts[c], true); corner(cuts[c - 1], true);
        idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
      }
    }

    /** A box standing on the roof: middle, half sides along and across the building, foot and top. */
    const crate = (x: number, y: number, a: number, c: number, h0: number, h1: number, what: number) => {
      const C: P2[] = [[-a, -c], [a, -c], [a, c], [-a, c]].map(([s, t]): P2 => [x + s * ax - t * ay, y + s * ay + t * ax]);
      const o = C.map(([s, t]) => push(s, t, h1, [0, 1, 0], s, t, what))[0];
      idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
      for (let i = 0; i < 4; i++) {
        const p = C[i], r = C[(i + 1) % 4], l = Math.hypot(r[0] - p[0], r[1] - p[1]), N = [(r[1] - p[1]) / l, 0, (r[0] - p[0]) / l];
        const w = push(p[0], p[1], h0, N, 0, 0, what);
        push(r[0], r[1], h0, N, 0, 0, what); push(r[0], r[1], h1, N, 0, 0, what); push(p[0], p[1], h1, N, 0, 0, what);
        idx.push(w, w + 1, w + 2, w, w + 2, w + 3);
      }
    };
    const spot = (u: number, v: number): P2 => { const s = q.u0 + u * L, t = q.v0 + v * B; return [s * ax - t * ay, s * ay + t * ax]; };
    if (pitched && area > 70 && seed > 0.3) {
      const [x, y] = spot(0.22 + 0.5 * seed, 0.62);
      if (holds(poly, x, y)) crate(x, y, 0.45, 0.6, wallTop, roof(x, y) + 1.5, TRIM);
    } else if (!pitched && area > 260) {
      for (let i = 0; i < Math.min(9, Math.ceil(area / 420)); i++) {
        const s = Math.abs(Math.sin((number + 1) * (i + 1) * 78.233) * 43758.5453) % 1, t = Math.abs(Math.sin((number + 3) * (i + 2) * 39.425) * 24634.6345) % 1;
        const [x, y] = spot(0.15 + 0.7 * s, 0.18 + 0.64 * t), a = 1.1 + 1.6 * ((s * 7) % 1), c = 0.9 + 1.1 * ((t * 5) % 1);
        if ([[a, c], [-a, c], [a, -c], [-a, -c]].every(([g, h]) => holds(poly, x + g * ax - h * ay, y + g * ay + h * ax))) crate(x, y, a, c, b.h - 0.2, b.h + 0.8 + s, TRIM);
      }
    }
  });
  return { pos, nor, uv, id, idx };
}
