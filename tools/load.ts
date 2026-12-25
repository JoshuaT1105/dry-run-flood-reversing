/** Reads the map layers from data-pipeline/out in Node. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import type { Building, Layers, SurfaceClass } from '../src/town/scene.ts';

const OUT = fileURLToPath(new URL('../data-pipeline/out/', import.meta.url));
export const json = (f: string) => JSON.parse(readFileSync(OUT + f, 'utf8').replaceAll('NaN', 'null'));
const bin = (layer: { file: string; gzip: boolean }) => {
  const raw = readFileSync(OUT + layer.file), b = layer.gzip ? gunzipSync(raw) : raw;
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

export interface TownData {
  layers: Layers;
  buildings: Building[];
  surfaces: Record<string, SurfaceClass>;
  mainStreet: [number, number][];
  manifest: any;
}

export function loadTown(res: 2 | 4 | 8): TownData {
  const manifest = json('manifest.json'), g = manifest.grids[res];
  const at = g.layers;
  const layers: Layers = {
    rows: g.rows, cols: g.cols, res,
    z: Float32Array.from(new Uint16Array(bin(at.z16)), (v) => at.z16.decode.offset + at.z16.decode.scale * v), building: new Uint16Array(bin(at.building)),
    surface: new Uint8Array(bin(at.surface)), passage: new Uint8Array(bin(at.passage)),
    watershed: new Uint8Array(bin(at.watershed)), water: new Uint8Array(bin(at.water)),
  };
  const mainStreet: [number, number][] = [];
  for (const r of json('roads.json').roads) {
    if (r.n !== 'Main Street') continue;
    for (let i = 0; i + 3 < r.p.length; i += 2) {
      const [x0, y0, x1, y1] = r.p.slice(i, i + 4).map((v: number) => v / 10), len = Math.hypot(x1 - x0, y1 - y0);
      for (let d = 0; d <= len; d += 5) mainStreet.push([x0 + ((x1 - x0) * d) / len, y0 + ((y1 - y0) * d) / len]);
    }
  }
  return { layers, buildings: json('buildings.json').buildings.slice(0, json('buildings.json').in_grid), surfaces: manifest.surfaces, mainStreet, manifest };
}
