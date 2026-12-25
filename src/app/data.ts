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

/** The folder of the page. A worker has an address of its own, and once built it lives one folder down, in assets/. The tests run without any. */
const home = typeof document === 'undefined' ? new URL(import.meta.env.DEV ? '/' : '../', globalThis.location?.href ?? 'http://localhost/') : document.baseURI;
export const DATA = new URL('data/', home).href;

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
  /** the file it came from */
  readonly name: string;
  private parts: (Uint8Array | null)[];
  private kept = new Map<number, Uint8Array<ArrayBuffer>>();
  private busy = new Map<number, Promise<Uint8Array<ArrayBuffer>>>();
  private waiting = new Map<number, { ok: () => void; no: (e: Error) => void }[]>();
  /** frames downloaded so far, counted from the end that arrives first */
  loaded = 0;
  /** why the download broke off, if it did */
  failed: Error | null = null;

  private constructor(head: FilmHead, name: string) {
    this.head = head;
    this.name = name;
    this.parts = head.sizes.map(() => null);
  }

  get length(): number {
    return this.parts.length;
  }

  /** Resolves once the header and first frames are in; the rest keeps arriving behind it. */
  static async open(name: string, need = 2): Promise<Film> {
    let film: Film | null = null, tell = () => {}, no: (e: Error) => void = () => {};
    const enough = new Promise<Film>((ok, fail) => { tell = () => { if (film && film.loaded >= Math.min(need, film.length)) ok(film); }; no = fail; });
    const once = async () => {
      const body = (await get(name)).body!.getReader();
      const chunks: Uint8Array[] = [];
      let have = 0, at = 0, i = -1;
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
      for (;;) {
        const { done, value } = await body.read();
        if (done) break;
        chunks.push(value);
        have += value.length;
        if (!at && have >= 4) at = new DataView(take(4).buffer).getUint32(0, true);
        if (at && i < 0 && have >= at) { const head = JSON.parse(new TextDecoder().decode(take(at))) as FilmHead; film ??= new Film(head, name); i = 0; }
        while (film && i >= 0 && i < film.length && have >= film.head.sizes[i]) {
          const part = take(film.head.sizes[i]);
          if (i === film.loaded) { // a second try skips what the first one brought
            film.parts[i] = part;
            film.loaded++;
            film.waiting.get(i)?.forEach((w) => w.ok());
            film.waiting.delete(i);
          }
          i++;
        }
        tell();
      }
      if (!film || film.loaded < film.length) throw new Error('The download broke off.');
    };
    void (async () => {
      for (let tries = 0; ; tries++) {
        try { await once(); return; } catch (e) {
          if (tries < 3) { await new Promise((r) => setTimeout(r, 1000 * 2 ** tries)); continue; }
          const why = e instanceof Error ? e : new Error(String(e));
          const f = film as Film | null;
          no(why);
          if (!f) return;
          f.failed = why;
          for (const l of f.waiting.values()) for (const w of l) w.no(why);
          f.waiting.clear();
          return;
        }
      }
    })();
    return enough;
  }

  /** Resolves when frame i has been downloaded. */
  private arrived(i: number): Promise<void> {
    if (this.ready(i)) return Promise.resolve();
    if (this.failed) return Promise.reject(this.failed);
    return new Promise((ok, no) => {
      const l = this.waiting.get(i) ?? [];
      l.push({ ok, no });
      this.waiting.set(i, l);
    });
  }

  /** Resolves when the whole film is in; `progress` hears the share downloaded. */
  async whole(progress?: (share: number) => void): Promise<void> {
    for (let i = Math.max(0, this.loaded - 1); i < this.length; i++) {
      await this.arrived(i);
      progress?.((i + 1) / this.length);
    }
  }

  /** Resolves when the film is in as far as this minute of the storm. */
  until(minute: number): Promise<void> {
    return this.arrived(Math.min(this.length - 1, Math.max(0, Math.ceil((minute - this.head.first) / this.head.every))));
  }

  ready(i: number): boolean {
    return this.parts[i] !== null && this.parts[i] !== undefined;
  }

  /** The frame if it is already unpacked, otherwise null, and unpacking begins. */
  peek(i: number): Uint8Array<ArrayBuffer> | null {
    const k = this.kept.get(i);
    if (k) return k;
    if (this.ready(i)) this.frame(i).catch(() => {});
    return null;
  }

  frame(i: number): Promise<Uint8Array<ArrayBuffer>> {
    const k = this.kept.get(i);
    if (k) return Promise.resolve(k);
    let b = this.busy.get(i);
    if (!b) {
      b = this.arrived(i).then(() => gunzip(this.parts[i]!)).then((f) => {
        this.kept.set(i, f);
        for (const old of this.kept.keys()) {
          if (this.kept.size <= 10) break;
          if (Math.abs(old - i) > 4) this.kept.delete(old);
        }
        return f;
      }).finally(() => this.busy.delete(i));
      this.busy.set(i, b);
    }
    return b;
  }
}
