/** Loads the town, the recorded films and the plans. */
import type { Building, SurfaceClass } from '../town/scene.ts';

export interface PictureFrame { file: string; x0: number; y0: number; x1: number; y1: number; px: number }

export interface TownFile {
  shape: { edge: number[]; base: PictureFrame; detail: PictureFrame; sun: [number, number, number] };
  terrain: { cols: number; rows: number; res: number; x0: number; y0: number; scale: number; offset: number };
  sim: { cols: number; rows: number; res: number; files: Record<string, string>; scale: number; offset: number };
  surfaces: Record<string, SurfaceClass>;
  mainStreet: [number, number][];
  storms: any;
}

export const DATA = import.meta.env.BASE_URL + 'data/';

export async function gunzip(b: ArrayBuffer | Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const s = new Blob([b as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export async function get(name: string): Promise<Response> {
  const r = await fetch(DATA + name);
  if (!r.ok) throw new Error(`${name} could not be loaded (${r.status}).`);
  return r;
}

export const getJson = async <T>(name: string): Promise<T> => (await get(name)).json() as Promise<T>;
export const getBytes = async (name: string) => gunzip(await (await get(name)).arrayBuffer());

/** Undoes the neighbour differences written by tools/export.ts. */
export function undelta(b: Uint8Array, cols: number): Uint16Array {
  const n = b.length / 2, a = new Uint16Array(n);
  for (let k = 0; k < n; k++) a[k] = b[k] + (b[n + k] << 8) + (k % cols ? a[k - 1] : k ? a[k - cols] : 0);
  return a;
}

export async function getBuildings(): Promise<Building[]> {
  const raw = await getJson<[number[], number, number, string, string][]>('buildings.json');
  return raw.map(([ring, h, z, cls, name]) => ({ ring, h, z, cls: cls || undefined, name: name || undefined }));
}

export interface FilmHead {
  storm: string; title: string; startMinute: number;
  /** minutes between frames, and the time of the first one */
  every: number; first: number;
  cols: number; rows: number; res: number;
  /** west and north edges, map metres */
  x0: number; y1: number;
  damage: number;
  /** dollars of damage so far at each frame, and percent of its value lost so far by each damaged building */
  cost: number[];
  hurt: Record<string, number[]>;
  /** [seconds, depth on lower Main Street, depth at the Hudson gauge] */
  levels: [number, number, number][];
  sizes: number[];
}

/**
 * A film that starts playing before it has finished downloading: frames are unpacked when they are
 * first needed and the last few are kept.
 */
export class Film {
  readonly head: FilmHead;
  private parts: (Uint8Array | null)[];
  private kept = new Map<number, Uint8Array<ArrayBuffer>>();
  private busy = new Map<number, Promise<Uint8Array<ArrayBuffer>>>();
  /** frames downloaded so far, counted from the end that arrives first */
  loaded = 0;

  private constructor(head: FilmHead) {
    this.head = head;
    this.parts = head.sizes.map(() => null);
  }

  get length(): number {
    return this.parts.length;
  }

  /** Resolves once the header and first frames are in; the rest keeps arriving behind it. */
  static async open(name: string, need = 2): Promise<Film> {
    const body = (await get(name)).body!.getReader();
    const chunks: Uint8Array[] = [];
    let have = 0, film: Film | null = null, at = 0, i = 0;
    const take = (n: number): Uint8Array => {
      const o = new Uint8Array(n);
      let q = 0;
      while (q < n) {
        const c = chunks[0], m = Math.min(c.length, n - q);
        o.set(c.subarray(0, m), q);
        q += m;
        if (m === c.length) chunks.shift(); else chunks[0] = c.subarray(m);
      }
      have -= n;
      return o;
    };
    const pull = async (): Promise<boolean> => {
      const { done, value } = await body.read();
      if (done) return false;
      chunks.push(value);
      have += value.length;
      if (!film && !at && have >= 4) at = new DataView(take(4).buffer).getUint32(0, true);
      if (!film && at && have >= at) film = new Film(JSON.parse(new TextDecoder().decode(take(at))));
      while (film && i < film.length && have >= film.head.sizes[i]) {
        film.parts[i] = take(film.head.sizes[i]);
        film.loaded = ++i;
      }
      return true;
    };
    while (!film || (film as Film).loaded < Math.min(need, (film as Film).length)) if (!(await pull())) break;
    if (!film) throw new Error(`${name} is damaged.`);
    void (async () => { while (await pull()); })();
    return film;
  }

  ready(i: number): boolean {
    return this.parts[i] !== null && this.parts[i] !== undefined;
  }

  /** The frame if it is already unpacked, otherwise null, and unpacking begins. */
  peek(i: number): Uint8Array<ArrayBuffer> | null {
    const k = this.kept.get(i);
    if (k) return k;
    if (this.ready(i)) void this.frame(i);
    return null;
  }

  frame(i: number): Promise<Uint8Array<ArrayBuffer>> {
    const k = this.kept.get(i);
    if (k) return Promise.resolve(k);
    let b = this.busy.get(i);
    if (!b) {
      b = gunzip(this.parts[i]!).then((f) => {
        this.busy.delete(i);
        this.kept.set(i, f);
        for (const old of this.kept.keys()) {
          if (this.kept.size <= 10) break;
          if (Math.abs(old - i) > 4) this.kept.delete(old);
        }
        return f;
      });
      this.busy.set(i, b);
    }
    return b;
  }
}
