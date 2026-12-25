/**
 * Builds a model of any town on Earth inside the visitor's browser: ground from the open terrain
 * tiles on AWS, buildings, roads, woods and water from Overture Maps. Runs in its own thread.
 */
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { PMTiles } from 'pmtiles';
import { drainage } from '../../town/drainage.ts';
import type { Building, Layers } from '../../town/scene.ts';
import type { Road } from '../view/roads.ts';
import { paint, woods } from './paint.ts';
import type { FromMaker, ToMaker } from './protocol.ts';

/** Side of the square, cells and metres. */
export const CELLS = 512, CELL = 10, SIDE = CELLS * CELL;
const EARTH = 6371008.8, Z = 14, N = 2 ** Z;
const TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium', OVERTURE = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com';
/** Streams are cells draining at least this much land, m2. */
const STREAM = 2e5;

const post = (m: FromMaker, move: Transferable[] = []) => (self as unknown as Worker).postMessage(m, move);
const rad = Math.PI / 180;

/** Flat map around a point: metres east and north of the square's south-west corner. */
class Frame {
  readonly lat: number;
  readonly lon: number;
  readonly kx: number;
  constructor(lat: number, lon: number) {
    this.lat = lat;
    this.lon = lon;
    this.kx = EARTH * Math.cos(lat * rad) * rad;
  }
  toMap(lon: number, lat: number): [number, number] {
    return [(lon - this.lon) * this.kx + SIDE / 2, (lat - this.lat) * EARTH * rad + SIDE / 2];
  }
  /** Tile coordinates at zoom Z, with fractions. */
  toTile(x: number, y: number): [number, number] {
    const lon = this.lon + (x - SIDE / 2) / this.kx, lat = this.lat + (y - SIDE / 2) / (EARTH * rad);
    return [((lon + 180) / 360) * N, ((1 - Math.asinh(Math.tan(lat * rad)) / Math.PI) / 2) * N];
  }
  /** Tiles that touch the square: first and last column, first and last row. */
  tiles(zoom = Z): [number, number, number, number] {
    const a = this.toTile(-40, SIDE + 40), b = this.toTile(SIDE + 40, -40), k = 2 ** (Z - zoom);
    return [Math.floor(a[0] / k), Math.floor(b[0] / k), Math.floor(a[1] / k), Math.floor(b[1] / k)];
  }
}

async function get(url: string): Promise<Response> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url);
      if (r.ok || i > 1) return r;
    } catch (e) {
      if (i > 1) throw new Error('The map servers could not be reached. Check your connection and try again.', { cause: e });
    }
    await new Promise((ok) => setTimeout(ok, 400 * (i + 1)));
  }
}

/** Ground heights at the centres of the cells, m. */
async function ground(f: Frame, step: (n: number) => void): Promise<Float32Array> {
  const [x0, x1, y0, y1] = f.tiles(), w = (x1 - x0 + 1) * 256, h = (y1 - y0 + 1) * 256, big = new Float32Array(w * h);
  const all: Promise<void>[] = [];
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      all.push((async () => {
        const r = await get(`${TERRAIN}/${Z}/${x}/${y}.png`);
        if (!r.ok) throw new Error('There is no terrain here in the open data.');
        const bmp = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
        const g = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true })!;
        g.drawImage(bmp, 0, 0);
        const p = g.getImageData(0, 0, 256, 256).data;
        for (let j = 0; j < 256; j++)
          for (let i = 0; i < 256; i++) {
            const k = 4 * (j * 256 + i);
            big[((y - y0) * 256 + j) * w + (x - x0) * 256 + i] = p[k] * 256 + p[k + 1] + p[k + 2] / 256 - 32768;
          }
        step(1 / ((x1 - x0 + 1) * (y1 - y0 + 1)));
      })());
  await Promise.all(all);
  const z = new Float32Array(CELLS * CELLS);
  for (let r = 0; r < CELLS; r++)
    for (let c = 0; c < CELLS; c++) {
      // Average of four points inside the cell, each read between the four nearest pixels.
      let sum = 0;
      for (const [u, v] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const [tx, ty] = f.toTile((c + u) * CELL, SIDE - (r + v) * CELL);
        const px = Math.min(Math.max((tx - x0) * 256 - 0.5, 0), w - 1.001), py = Math.min(Math.max((ty - y0) * 256 - 0.5, 0), h - 1.001);
        const i = Math.floor(px), j = Math.floor(py), a = px - i, b = py - j, k = j * w + i;
        sum += (big[k] * (1 - a) + big[k + 1] * a) * (1 - b) + (big[k + w] * (1 - a) + big[k + w + 1] * a) * b;
      }
      z[r * CELLS + c] = sum / 4;
    }
  return z;
}

/** type: 1 point, 2 line, 3 area */
export interface Shape { type: number; rings: [number, number][][]; props: Record<string, unknown> }

/** Newest Overture release that has map tiles. */
async function release(): Promise<string> {
  const t = await (await get(`${OVERTURE}/?list-type=2&delimiter=/&prefix=tiles/`)).text();
  const all = [...t.matchAll(/<Prefix>tiles\/(\d{4}-\d{2}-\d{2}\.\d+)\/<\/Prefix>/g)].map((m) => m[1]).sort();
  if (!all.length) throw new Error('The building map could not be found.');
  return all[all.length - 1];
}

/** Every feature of some layers in the square, in map metres. Pieces cut by tile edges stay cut. */
async function features(rel: string, theme: string, wanted: string[], f: Frame): Promise<Record<string, Shape[]>> {
  const p = new PMTiles(`${OVERTURE}/tiles/${rel}/${theme}.pmtiles`), zoom = Math.min((await p.getHeader()).maxZoom, Z);
  const [x0, x1, y0, y1] = f.tiles(zoom), out: Record<string, Shape[]> = Object.fromEntries(wanted.map((k) => [k, []])), jobs: Promise<void>[] = [];
  const n = 2 ** zoom;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      jobs.push((async () => {
        const t = await p.getZxy(zoom, x, y);
        if (!t) return;
        const v = new VectorTile(new PbfReader(new Uint8Array(t.data)));
        for (const name of wanted) {
          const l = v.layers[name];
          for (let i = 0; l && i < l.length; i++) {
            const q: VectorTileFeature = l.feature(i);
            const rings = q.loadGeometry().map((ring) => ring.map((pt): [number, number] => {
              const lon = ((x + pt.x / l.extent) / n) * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + pt.y / l.extent)) / n))) / rad;
              return f.toMap(lon, lat);
            }));
            out[name].push({ type: q.type, rings, props: q.properties });
          }
        }
      })());
  await Promise.all(jobs);
  return out;
}

const signed = (r: [number, number][]) => {
  let a = 0;
  for (let i = 0, n = r.length; i < n; i++) { const [x, y] = r[i], [u, v] = r[(i + 1) % n]; a += x * v - u * y; }
  return a / 2;
};

/** Visits the cells whose centre is inside a polygon (even-odd rule). */
function cellsIn(rings: [number, number][][], visit: (k: number) => void): void {
  let lo = Infinity, hi = -Infinity;
  for (const r of rings) for (const [, y] of r) { lo = Math.min(lo, y); hi = Math.max(hi, y); }
  const from = Math.max(0, Math.ceil((SIDE - hi) / CELL - 0.5)), to = Math.min(CELLS - 1, Math.floor((SIDE - lo) / CELL - 0.5));
  for (let row = from; row <= to; row++) {
    const y = SIDE - (row + 0.5) * CELL, xs: number[] = [];
    for (const r of rings)
      for (let i = 0, n = r.length; i < n; i++) {
        const [ax, ay] = r[i], [bx, by] = r[(i + 1) % n];
        if (ay > y !== by > y) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
      }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const a = Math.max(0, Math.ceil(xs[i] / CELL - 0.5)), b = Math.min(CELLS - 1, Math.floor(xs[i + 1] / CELL - 0.5));
      for (let c = a; c <= b; c++) visit(row * CELLS + c);
    }
  }
}

/** Visits the cells a line passes through. */
function cellsOn(line: [number, number][], visit: (k: number) => void): void {
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = line[i], [bx, by] = line[i + 1], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (CELL / 3)));
    for (let j = 0; j <= n; j++) {
      const c = Math.floor((ax + ((bx - ax) * j) / n) / CELL), r = Math.floor((SIDE - (ay + ((by - ay) * j) / n)) / CELL);
      if (c >= 0 && r >= 0 && c < CELLS && r < CELLS) visit(r * CELLS + c);
    }
  }
}

const COVER: Record<string, number> = { urban: 5, forest: 8, shrub: 9, barren: 10, crop: 7, grass: 6, wetland: 11, mangrove: 11, moss: 6, snow: 10 };
const ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'pedestrian']);

async function make(m: ToMaker): Promise<void> {
  const f = new Frame(m.lat, m.lon);
  let share = 0;
  const step = (text: string) => (n: number) => post({ kind: 'progress', share: (share += n), text });
  const ask = step('Fetching the ground, buildings and roads');
  const [z, rel] = await Promise.all([ground(f, (n) => ask(n * 0.3)), release()]);
  const tell = <T>(p: Promise<T>) => p.then((v) => { ask(0.12); return v; });
  const [B, T, L] = await Promise.all([
    tell(features(rel, 'buildings', ['building'], f)), tell(features(rel, 'transportation', ['segment'], f)), tell(features(rel, 'base', ['water', 'land_cover', 'land'], f)),
  ]);
  const shape = step('Shaping the valley');
  shape(0.04);

  // Sea and lakes. The terrain tiles hold the sea floor, so the sea is set to its surface.
  const m2 = CELLS * CELLS, sea = new Uint8Array(m2), lake = new Uint8Array(m2);
  for (const w of L.water) {
    const c = String(w.props.class ?? w.props.subtype);
    if (w.type !== 3 || c === 'swimming_pool') continue;
    const into = ['ocean', 'sea', 'bay', 'strait', 'fjord'].includes(c) || ['ocean', 'sea'].includes(String(w.props.subtype)) ? sea : lake;
    cellsIn(w.rings, (k) => { into[k] = 1; });
  }
  for (let k = 0; k < m2; k++) if (sea[k]) z[k] = 0;

  const surface = new Uint8Array(m2).fill(6);
  for (const s of L.land_cover) { const v = COVER[String(s.props.subtype ?? s.props.class)]; if (v && s.type === 3) cellsIn(s.rings, (k) => { surface[k] = v; }); }
  for (const s of L.land) if (s.type === 3 && ['wood', 'forest'].includes(String(s.props.class))) cellsIn(s.rings, (k) => { surface[k] = 8; });
  const cover = surface.slice(); // before streets, roofs and water are set into it

  // Roads stay open: at 10 m a lane between two rows of houses would otherwise close.
  const road = new Uint8Array(m2), lines: Road[] = [];
  for (const s of T.segment) {
    const c = String(s.props.class);
    if (s.type !== 2 || !ROADS.has(c)) continue;
    const wide = c === 'motorway' || c === 'trunk' ? 14 : c === 'primary' || c === 'secondary' ? 10 : 6.5;
    for (const l of s.rings) { lines.push({ line: l, wide, painted: wide > 9 || c === 'tertiary' }); cellsOn(l, (k) => { road[k] = 1; }); }
  }

  // Buildings: one entry each; those cut by a tile edge keep their larger piece.
  const seen = new Map<string, { ring: [number, number][]; props: Record<string, unknown>; m2: number }>();
  for (const b of B.building) {
    const ring = b.rings[0], a = ring ? Math.abs(signed(ring)) : 0;
    if (b.type !== 3 || a < 12 || b.props.is_underground === true) continue;
    const id = String(b.props.id ?? `${ring[0]}`), old = seen.get(id);
    if (!old || a > old.m2) seen.set(id, { ring, props: b.props, m2: a });
  }
  const building = new Uint16Array(m2), buildings: Building[] = [];
  for (const { ring, props, m2: size } of seen.values()) {
    let cx = 0, cy = 0;
    for (const [x, y] of ring) { cx += x / ring.length; cy += y / ring.length; }
    if (cx < 30 || cy < 30 || cx > SIDE - 30 || cy > SIDE - 30 || buildings.length > 60000) continue;
    const pts = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
    const low = Math.min(...pts.map(([x, y]) => z[Math.min(Math.max(Math.floor((SIDE - y) / CELL), 0), CELLS - 1) * CELLS + Math.min(Math.max(Math.floor(x / CELL), 0), CELLS - 1)]));
    const h = Number(props.height) || (Number(props.num_floors) || 0) * 3.2 || (size > 900 ? 8 : 6);
    buildings.push({ ring: pts.flatMap(([x, y]) => [Math.round(x * 10), Math.round(y * 10)]), h, z: low, cls: props.class ? String(props.class) : undefined });
    const id = buildings.length;
    let any = false;
    cellsIn([ring], (k) => { if (!road[k]) { building[k] = id; any = true; } });
    if (!any) {
      const k = Math.floor((SIDE - cy) / CELL) * CELLS + Math.floor(cx / CELL);
      if (!road[k] && !building[k]) building[k] = id;
    }
  }

  // Everything drains over the edge of the square or into the sea.
  const watershed = new Uint8Array(m2);
  for (let r = 3; r < CELLS - 3; r++) for (let c = 3; c < CELLS - 3; c++) watershed[r * CELLS + c] = sea[r * CELLS + c] ? 0 : 1;
  if (watershed.reduce((a, v) => a + v, 0) < 0.05 * m2) throw new Error('This square is almost all sea. Choose a place further inland.');
  const natural = z.slice(), out = watershed.map((v) => 1 - v), d = drainage(z, out, CELLS, CELLS), passage = new Uint8Array(m2), water = new Uint8Array(m2);
  // Streams cut through road banks and other false dams, as the culverts and bridges missing from the terrain would let them.
  for (let i = d.order.length - 1; i >= 0; i--) {
    const k = d.order[i], q = d.down[k];
    if (d.area[k] * CELL * CELL < STREAM) continue;
    if (!lake[k]) water[k] = 3;
    if (q >= 0 && z[q] > z[k] - 0.01) {
      const cut = z[q] - (z[k] - 0.01);
      if (cut < 9) { z[q] = z[k] - 0.01; if (cut > 0.3) passage[q] = building[q] ? 2 : 1; }
    }
    if (building[k]) passage[k] = 2;
  }
  for (let k = 0; k < m2; k++) {
    if (road[k]) surface[k] = 3;
    if (building[k]) surface[k] = 2;
    if (lake[k] || sea[k]) { surface[k] = 1; if (lake[k]) water[k] = Math.max(water[k], 1); }
    if (water[k] === 3) surface[k] = 13;
  }
  const layers: Layers = { rows: CELLS, cols: CELLS, res: CELL, z, building, surface, passage, water, watershed };

  const last = step('Painting the model');
  last(0.06);
  const trees = woods(cover, road, building, water), picture = await paint(natural, buildings, cover, lake, sea, water, (n) => last(n * 0.24));
  const n = buildings.length;
  // Buffers are copied, not moved: the model thread needs them too.
  post({ kind: 'made', layers, buildings, picture, roads: lines, trees, places: n }, [picture]);
}

self.onmessage = (e: MessageEvent<ToMaker>) => {
  make(e.data).catch((err: unknown) => post({ kind: 'failed', why: err instanceof Error ? err.message : String(err) }));
};
