/** Plays recorded films (or live frames) on the stage and keeps the timeline in step. */
import type { Film } from './data.ts';
import type { Stage } from './view/stage.ts';

export class Player {
  minute = 0;
  /** minutes of storm per second of watching; negative plays backwards */
  speed = 0;
  flood: Film | null = null;
  stain: Film | null = null;
  wave: Film | null = null;
  onTime: ((minute: number) => void) | null = null;
  onEnd: (() => void) | null = null;
  /** the film broke off before the frame that is needed now */
  onStall: (() => void) | null = null;
  private stage: Stage;
  private zero = new Map<number, Uint8Array>();
  private bedFor = '';
  /** ground with dams in it, for films of a plan */
  bed: Float32Array | null = null;

  constructor(stage: Stage) {
    this.stage = stage;
  }

  get length(): number {
    const h = this.flood?.head;
    return h ? h.first + h.every * (this.flood!.length - 1) : 1;
  }

  play(speed: number): void {
    this.speed = speed;
  }

  seek(minute: number): void {
    this.minute = Math.min(Math.max(minute, 0), this.length);
    this.show();
    this.onTime?.(this.minute);
  }

  tick(dt: number): void {
    if (!this.speed || !this.flood) return;
    const want = Math.min(Math.max(this.minute + this.speed * dt, 0), this.length);
    // Wait for frames that are still on their way.
    if (!this.has(want)) {
      if (this.broken(want)) { this.speed = 0; this.onStall?.(); }
      return;
    }
    this.minute = want;
    this.show();
    this.onTime?.(want);
    if ((want >= this.length && this.speed > 0) || (want <= 0 && this.speed < 0)) {
      this.speed = 0;
      this.onEnd?.();
    }
  }

  private has(minute: number): boolean {
    // Every film is asked, even if the first is not ready: then they unpack side by side.
    return [this.flood, this.stain, this.wave].map((f) => {
      if (!f) return true;
      const p = this.place(f, minute);
      const a = p.i < 0 || f.peek(p.i) !== null, b = f.peek(p.j) !== null;
      // unpack one more, so the next pair is ready in time
      const next = this.speed < 0 ? p.i - 1 : p.j + 1;
      if (next >= 0 && next < f.length) f.peek(next);
      return a && b;
    }).every(Boolean);
  }

  /** True if a frame needed now will never arrive, because its download was given up. */
  private broken(minute: number): boolean {
    return [this.flood, this.stain, this.wave].some((f) => {
      if (!f?.failed) return false;
      const p = this.place(f, minute);
      return (p.i >= 0 && !f.ready(p.i)) || !f.ready(p.j);
    });
  }

  private place(f: Film, minute: number): { i: number; j: number; mix: number } {
    const u = (minute - f.head.first) / f.head.every, n = f.length - 1;
    const i = Math.min(Math.max(Math.floor(u), -1), n), j = Math.min(i + 1, n);
    return { i, j, mix: i === j ? 0 : Math.min(Math.max(u - i, 0), 1) };
  }

  private blank(n: number): Uint8Array {
    let z = this.zero.get(n);
    if (!z) this.zero.set(n, (z = new Uint8Array(n)));
    return z;
  }

  private show(): void {
    for (const [f, kind] of [[this.flood, 'flood'], [this.stain, 'stain'], [this.wave, 'wave']] as const) {
      if (!f) continue;
      const p = this.place(f, this.minute), H = f.head;
      const a = p.i < 0 ? this.blank(H.cols * H.rows) : f.peek(p.i), b = f.peek(p.j);
      if (!a || !b) {
        // Not unpacked yet: show it as soon as it is.
        void Promise.all([p.i < 0 ? null : f.frame(p.i), f.frame(p.j)].filter(Boolean)).then(() => { if (!this.speed) this.show(); }, () => {});
        continue;
      }
      if (kind === 'flood') {
        const key = `${H.storm}-${H.res}`;
        if (this.bedFor !== key) {
          this.stage.setBed(H, this.bed ?? this.stage.groundFor(H));
          this.bedFor = key;
        }
        this.stage.setWater(H, a, b, p.i, p.j, p.mix);
      } else if (kind === 'stain') this.stage.setStain(H, a, b, p.i, p.j, p.mix);
      else this.stage.setWave(H, a, b, p.i, p.j, p.mix);
    }
  }

  /** Forget what is on the graphics card, after something else has drawn water or a film was changed. */
  reset(): void {
    this.bedFor = '';
    this.stage.forget();
  }
}
