/** Fetches Ellicott City and hands the stage what it needs to draw it. */
import type { Building } from '../town/scene.ts';
import { get, getBuildings, getBytes, getJson, type TownFile, undelta } from './data.ts';
import type { StageData } from './view/stage.ts';

export interface LoadedTown {
  file: TownFile;
  buildings: Building[];
  stage: StageData;
}

const image = async (name: string) => createImageBitmap(await (await get(name)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });

export async function loadTown(progress: (share: number) => void): Promise<LoadedTown> {
  let done = 0;
  const parts = 7, tick = <T>(p: Promise<T>) => p.then((v) => { progress(++done / parts); return v; });
  const [file, z16, base, detail, buildings, trees, roads] = await Promise.all([
    tick(getJson<TownFile>('town.json')), tick(getBytes('terrain.gzb')), tick(image('base.webp')), tick(image('detail.webp')), tick(getBuildings()),
    tick(getBytes('trees.gzb')), tick(getJson<number[][]>('roads.json')),
  ]);
  const T = file.terrain, raw = undelta(z16, T.cols), z = new Float32Array(raw.length);
  for (let k = 0; k < z.length; k++) z[k] = T.offset + T.scale * raw[k];
  return {
    file, buildings,
    stage: {
      terrain: { cols: T.cols, rows: T.rows, res: T.res, x0: T.x0, y1: T.y0 + T.rows * T.res, z },
      edge: Float32Array.from(file.shape.edge, (v) => v / 10),
      base: { frame: file.shape.base, image: base }, detail: { frame: file.shape.detail, image: detail },
      buildings, trees,
      roads: roads.map(([wide, painted, ...p]) => ({ wide, painted: painted === 1, line: Array.from({ length: p.length / 2 }, (_, i): [number, number] => [p[2 * i] / 10, p[2 * i + 1] / 10]) })),
    },
  };
}
