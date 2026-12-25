/** Main-thread side of the live model. */
import type { TownFile } from '../data.ts';
import type { Spot } from '../link.ts';
import type { GridFrame } from '../view/stage.ts';
import type { StormRecord } from '../../town/storms.ts';
import type { FromWorker, MadeTown, PondBrief, PondWish, ToWorker } from './protocol.ts';

export interface RunWatch {
  bed?: (z: Float32Array) => void;
  frame?: (m: Extract<FromWorker, { kind: 'frame' }>) => void;
  done?: (m: Extract<FromWorker, { kind: 'done' }>) => void;
  progress?: (share: number) => void;
  bucket?: (m: Extract<FromWorker, { kind: 'bucket' }>) => void;
  failed?: (why: string) => void;
}

export class Live {
  /** null until the model thread has answered */
  problem: string | null | undefined = undefined;
  grid: GridFrame | null = null;
  ground: Float32Array | null = null;
  msPerChunk = 0;
  /** cells that belong to a stream, for drawing */
  streams: Uint8Array | null = null;
  private first: ToWorker;
  private onSuggest: ((l: PondBrief[]) => void) | null = null;
  private onPut: ((l: PondBrief[]) => void) | null = null;
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private asks = new Map<number, (p: PondBrief | null) => void>();
  private n = 0;
  private watch: RunWatch = {};
  private run = 0;
  private onSites: ((l: PondBrief[]) => void) | null = null;
  private latest: Extract<FromWorker, { kind: 'frame' }> | null = null;

  constructor(from: { file: TownFile } | { town: MadeTown }) {
    this.first = 'file' in from ? { kind: 'init', file: from.file } : { kind: 'initMade', town: from.town };
  }

  /** Ends the model thread for good. */
  close(): void {
    this.worker?.terminate();
    this.worker = null;
  }

  /** Starts the model thread the first time it is needed. */
  start(): Promise<void> {
    if (this.ready) return this.ready;
    this.problem = undefined;
    this.ready = new Promise((ok) => {
      const fail = (why: string) => { this.problem = why; ok(); };
      /** Its data did not arrive, or it broke while starting. The next visit tries again. */
      const lost = (why: string) => { this.close(); this.ready = null; fail(`It could not start (${why.replace(/\.$/, '')}). Check the connection, then open this chapter again.`); };
      try {
        this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      } catch {
        fail('This browser cannot run the live model in the background.');
        return;
      }
      this.worker.onerror = (e) => { if (this.problem === undefined) lost(e.message || 'no answer from the model'); else this.watch.failed?.(e.message); };
      this.worker.onmessage = (e: MessageEvent<FromWorker>) => {
        const m = e.data;
        if (m.kind === 'ready') {
          this.problem = m.problem;
          this.grid = m.grid;
          this.ground = m.ground;
          this.streams = m.streams;
          this.msPerChunk = m.msPerChunk;
          ok();
        } else if (m.kind === 'probed') {
          this.asks.get(m.ask)?.(m.pond);
          this.asks.delete(m.ask);
        } else if (m.kind === 'sites') this.onSites?.(m.list);
        else if (m.kind === 'suggested') this.onSuggest?.(m.list);
        else if (m.kind === 'put') this.onPut?.(m.list);
        else if (m.kind === 'failed') { if (this.problem === undefined) lost(m.why); else this.watch.failed?.(m.why); }
        else if (m.run !== this.run) return;
        else if (m.kind === 'bed') this.watch.bed?.(m.bed);
        else if (m.kind === 'frame') this.latest = m;
        else if (m.kind === 'done') { this.tick(); this.watch.done?.(m); }
        else if (m.kind === 'progress') this.watch.progress?.(m.share);
        else if (m.kind === 'bucket') this.watch.bucket?.(m);
      };
      this.send(this.first);
    });
    return this.ready;
  }

  private send(m: ToWorker): void {
    this.worker?.postMessage(m);
  }

  /** Shows at most one new frame per picture drawn. */
  tick(): void {
    if (!this.latest) return;
    const f = this.latest;
    this.latest = null;
    this.watch.frame?.(f);
  }

  sites(): Promise<PondBrief[]> {
    return new Promise((ok) => { this.onSites = ok; this.send({ kind: 'sites' }); });
  }

  /** Dams the last backward run recommends for this much money. */
  suggest(budget: number, have: string[]): Promise<PondBrief[]> {
    return new Promise((ok) => { this.onSuggest = ok; this.send({ kind: 'suggest', budget, have }); });
  }

  /** The dams at exactly these places, without those that do not fit there. */
  put(list: Spot[]): Promise<PondBrief[]> {
    return new Promise((ok) => { this.onPut = ok; this.send({ kind: 'put', list }); });
  }

  /** The dam that would stand nearest to a point, clear of the dams already set. */
  probe(x: number, y: number, height: number, have: string[]): Promise<PondBrief | null> {
    return new Promise((ok) => { this.asks.set(++this.n, ok); this.send({ kind: 'probe', ask: this.n, x, y, height, have }); });
  }

  simulate(storm: string | StormRecord, scale: number, ponds: PondWish[], backwards: boolean, watch: RunWatch): void {
    this.watch = watch;
    this.latest = null;
    this.send({ kind: 'run', run: ++this.run, storm, scale, ponds, backwards });
  }

  stop(): void {
    this.run++;
    this.latest = null;
    this.send({ kind: 'stop' });
  }

  /** Rough seconds for a storm of so many minutes. */
  guess(minutes: number): number {
    // About 2 chunks of 64 steps per storm minute on the 8 m grid.
    return (minutes * 2 * this.msPerChunk) / 1000;
  }
}
