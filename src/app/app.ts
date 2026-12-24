/** The page around the model: chapters, timeline, labels, and what each chapter shows. */
import { Film, type FilmHead, getBytes, getJson } from './data.ts';
import { Live } from './live/live.ts';
import { Player } from './player.ts';
import { depthOfByte, harmOfByte } from './scales.ts';
import type { LoadedTown } from './town.ts';
import { anywhereChapter } from './chapters/anywhere.ts';
import { buildChapter } from './chapters/build.ts';
import { catchChapter } from './chapters/catch.ts';
import { floodChapter } from './chapters/flood.ts';
import { proofChapter } from './chapters/proof.ts';
import { rewindChapter } from './chapters/rewind.ts';
import { h, perBucket } from './ui/dom.ts';
import { Timeline, type TimelineData } from './ui/timeline.ts';
import { type GridFrame, Stage, type StageData } from './view/stage.ts';
import type { View } from './view/rig.ts';

export interface PlanPond {
  x: number; y: number; height: number; crest: number; volume: number; cost: number; cda: number; hectares: number;
  line: [number, number][];
  /** cells of the film grid raised to the crest */
  cells: number[];
}
export interface PlanStep {
  /** how many of the ponds, in building order, are in this plan */
  count: number; cost: number; storage: number; damage: number;
  /** deepest water on lower Main Street, m */
  depth: number;
  /** percent of its value each damaged building loses */
  hurt: Record<string, number>;
  peak: string;
}
export interface PlansFile {
  /** size of the live model's 8 m cells is used to search; these results are on this grid */
  grid: GridFrame;
  sites: number;
  ponds: PlanPond[];
  steps: PlanStep[];
  /** the step shown first, and the one with a film */
  best: number;
  film: string;
  /** the same money spent by simpler rules */
  others: { name: string; note: string; cost: number; storage: number; damage: number; depth: number }[];
  /** the chosen plan on the storm it never saw */
  test: { storm: string; before: number; after: number; depthBefore: number; depthAfter: number };
}
export interface ProofFile {
  flows: { name: string; year: number; model: number; seen: number }[];
  depths: { place: string; model: number; seen: number; note: string }[];
  timing: { what: string; model: string; seen: string }[];
  tests: { name: string; result: string }[];
  verdict2018: string;
  verdictDepths: string;
}
export interface BucketFacts { damage: number; volume: number; shareOfHarmByShareOfLand: number[] }

export interface Chapter {
  /** text of the panel */
  body: HTMLElement[];
  /** buttons under it */
  foot: HTMLElement[];
  leave?: () => void;
}

const STEPS = [['flood', 'Flood'], ['rewind', 'Rewind'], ['catch', 'Catch'], ['build', 'Build'], ['anywhere', 'Anywhere'], ['proof', 'Proof']] as const;
export type StepId = (typeof STEPS)[number][0];

export const VIEWS: Record<'all' | 'street' | 'valley' | 'above', Partial<View>> = {
  all: { x: 1950, y: 3250, dist: 8300, yaw: 292, pitch: 40 },
  valley: { x: 2350, y: 3260, dist: 3700, yaw: 288, pitch: 34 },
  street: { x: 3130, y: 3300, dist: 820, yaw: 286, pitch: 27 },
  above: { x: 1950, y: 3150, dist: 9800, yaw: 300, pitch: 58 },
};

const HOME = 'Ellicott City, Maryland';

const LABELS: { text: string; x: number; y: number; lift: number; water?: boolean; near?: number }[] = [
  { text: 'Lower Main Street', x: 3215, y: 3300, lift: 34 },
  { text: 'Patapsco River', x: 3420, y: 3330, lift: 6, water: true },
  { text: 'Hudson Branch', x: 1500, y: 3560, lift: 20, water: true },
  { text: 'Tiber Branch', x: 2100, y: 3085, lift: 20, water: true },
  { text: 'New Cut Branch', x: 2960, y: 2300, lift: 20, water: true },
  { text: 'US 29', x: 1010, y: 3300, lift: 20 },
];

export class App {
  stage!: Stage;
  town!: LoadedTown;
  plans: PlansFile | null = null;
  proof: ProofFile | null = null;
  player!: Player;
  live!: Live;
  readonly timeline = new Timeline();
  readonly slow = matchMedia('(prefers-reduced-motion: reduce)').matches;
  flood!: Film;
  private films = new Map<string, Promise<Film>>();
  private panel: HTMLElement;
  private box: HTMLElement;
  private body = h('div', { class: 'body' });
  private foot = h('div', { class: 'foot' });
  private nav = new Map<StepId, HTMLButtonElement>();
  private where = h('span', { class: 'place' }, HOME);
  private chapter: Chapter | null = null;
  private labels = LABELS.map((l) => h('span', { class: l.water ? 'water' : '' }, l.text));
  readonly hover = h('div', { class: 'hover', hidden: true });
  step: StepId = 'flood';
  /** the visitor has moved the camera in this chapter, so leave it alone */
  touched = false;
  /** what the map under the pointer means right now */
  bucket: { grid: GridFrame; map: Uint8Array } | null = null;
  onPick: ((x: number, y: number) => void) | null = null;
  onPoint: ((p: { x: number; y: number } | null) => void) | null = null;

  constructor(panel: HTMLElement, box: HTMLElement) {
    this.panel = panel;
    this.box = box;
  }

  /** Panel frame, shown while the model loads. */
  frame(): void {
    const steps = h('nav', { class: 'steps', 'aria-label': 'Chapters' });
    for (const [id, name] of STEPS) {
      const b = h('button', { type: 'button', onclick: () => void this.go(id) }, name);
      b.disabled = true;
      this.nav.set(id, b);
      steps.append(b);
    }
    this.body.append(
      h('h2', {}, 'Rehearse the flood before the rain does.'),
      h('p', {}, 'Ellicott City, Maryland, flooded twice in 22 months. Dry Run replays the storm on the real ground, then runs it backwards to find where the damage came from and where a few small dams would do the most good.'),
    );
    this.panel.replaceChildren(h('header', { class: 'top' }, h('h1', { class: 'mark' }, 'Dry Run'), this.where), steps, this.body, this.foot);
  }

  film(name: string): Promise<Film> {
    let f = this.films.get(name);
    if (!f) this.films.set(name, (f = Film.open(name)));
    return f;
  }

  async open(stage: Stage, town: LoadedTown, plans: PlansFile | null, proof: ProofFile | null): Promise<void> {
    this.stage = stage;
    this.town = town;
    this.plans = plans;
    this.proof = proof;
    this.player = new Player(stage);
    this.live = new Live({ file: town.file });
    this.flood = await this.film('flood-2016.film');
    this.home = { stage, canvas: this.box.querySelector('canvas')! };
    const views = h('div', { class: 'views' },
      h('button', { type: 'button', onclick: () => void this.stage.rig.fly(this.stage === stage ? VIEWS.all : { x: 2560, y: 2560, dist: 9200, pitch: 42 }) }, 'Whole model'),
      h('button', { type: 'button', onclick: () => void this.stage.rig.fly(this.stage === stage ? VIEWS.street : { x: 2560, y: 2560, dist: 1400, pitch: 30 }) }, 'Town centre'));
    this.box.append(h('div', { class: 'labels', 'aria-hidden': 'true' }, ...this.labels), this.hover, views, this.timeline.root);
    this.timeline.onSeek = (m) => { this.player.play(0); this.timeline.setPlaying(false); this.player.seek(m); };
    this.timeline.onPlay = () => this.toggle();
    this.player.onTime = (m) => this.timeline.at(m);
    this.player.onEnd = () => this.timeline.setPlaying(false);
    this.wire(this.home);
    this.fit();
    new ResizeObserver(() => this.fit()).observe(this.box);
    for (const b of this.nav.values()) b.disabled = false;
    await stage.rig.fly(VIEWS.all, 0);
    await this.go('flood');
  }

  // ---------------------------------------------------------------- damage so far

  private frameOf(h: FilmHead, minute: number): { i: number; mix: number } {
    const u = Math.min(Math.max((minute - h.first) / h.every, -1), h.sizes.length - 1), i = Math.floor(u);
    return { i, mix: u - i };
  }

  costAt(h: FilmHead, minute: number): number {
    const { i, mix } = this.frameOf(h, minute), at = (k: number) => (k < 0 ? 0 : h.cost[Math.min(k, h.cost.length - 1)]);
    return at(i) + (at(i + 1) - at(i)) * mix;
  }

  private hurtKey = '';
  showHurt(h: FilmHead, minute: number, strength = 1): void {
    const { i } = this.frameOf(h, minute), key = `${h.storm}${h.damage}${i}`;
    if (key !== this.hurtKey) {
      const share = new Float32Array(this.town.buildings.length);
      if (i >= 0) for (const b in h.hurt) share[+b] = h.hurt[b][i] / 100;
      this.stage.setDamage(share, strength);
      this.hurtKey = key;
    } else this.stage.showDamage(strength);
  }
  /** Damage shares that do not come from a film. */
  showShares(share: ArrayLike<number>, strength = 1): void {
    this.hurtKey = '';
    this.stage.setDamage(share, strength);
  }

  private fit(): void {
    this.stage.resize(this.box.clientWidth, this.box.clientHeight, Math.min(devicePixelRatio || 1, 2));
  }

  // ---------------------------------------------------------------- a second town on the table

  private home!: { stage: Stage; canvas: HTMLCanvasElement };
  private guest: { stage: Stage; canvas: HTMLCanvasElement; name: string } | null = null;

  private wire(t: { stage: Stage; canvas: HTMLCanvasElement }): void {
    const { stage } = t;
    stage.rig.slow = this.slow;
    stage.rig.onGrab = () => { this.touched = true; };
    stage.onFrame = (dt) => {
      if (this.stage !== stage) return;
      const bar = this.timeline.root;
      stage.rig.cover = bar.hidden ? 0 : (bar.offsetHeight + 24) / Math.max(1, this.box.clientHeight);
      this.player.tick(dt);
      this.live.tick();
      this.guestLive?.();
      this.place();
    };
    this.listen(t.canvas);
  }
  /** called every frame while another town is shown */
  guestLive: (() => void) | null = null;

  private show(t: { stage: Stage; canvas: HTMLCanvasElement; name?: string }): void {
    this.where.textContent = t.name ?? HOME;
    for (const o of [this.home, this.guest]) if (o) { o.canvas.hidden = o !== t; o.stage.run(o === t); }
    this.stage = t.stage;
    this.hurtKey = '';
    this.fit();
  }

  /** Puts another town on the table. */
  async enter(data: StageData, name: string): Promise<void> {
    if (this.guest) { this.show(this.home); this.guest.stage.destroy(); this.guest.canvas.remove(); this.guest = null; }
    const canvas = h('canvas', { 'aria-label': 'Three-dimensional model of the town. Drag to turn it.' });
    canvas.width = this.box.clientWidth;
    canvas.height = this.box.clientHeight;
    this.home.canvas.after(canvas);
    const stage = await Stage.create(canvas, data);
    this.guest = { stage, canvas, name };
    this.wire(this.guest);
    this.show(this.guest);
  }
  /** Shows the other town again, if one was built. */
  resume(): boolean {
    if (this.guest) this.show(this.guest);
    return this.guest !== null;
  }
  goHome(): void {
    if (this.stage !== this.home.stage) this.show(this.home);
  }

  toggle(speed?: number): void {
    const p = this.player;
    if (p.speed) p.play(0);
    else {
      const back = this.step === 'rewind', want = speed ?? (back ? -REWIND_SPEED : PLAY_SPEED);
      if (want > 0 && p.minute >= p.length) p.seek(0);
      if (want < 0 && p.minute <= 0) p.seek(p.length);
      p.play(want);
    }
    this.timeline.setPlaying(p.speed !== 0);
  }

  playing(speed: number): void {
    this.player.play(speed);
    this.timeline.setPlaying(speed !== 0);
  }

  /** Rain averaged over the map, mm/h for each minute, and the timeline of a film. */
  timelineOf(f: Film, other?: Film): TimelineData {
    const s = this.town.file.storms.storms[f.head.storm], mean = (a: number[]) => a.reduce((p, q) => p + q, 0) / a.length, A = mean(s.A), B = mean(s.B);
    return {
      startMinute: f.head.startMinute, minutes: f.head.first + f.head.every * (f.length - 1), rain: s.a.map((v: number, i: number) => v * A + s.b[i] * B),
      level: f.head.levels.map(([t, d]) => [t, d]), other: other?.head.levels.map(([t, d]) => [t, d]),
    };
  }

  async go(id: StepId): Promise<void> {
    this.chapter?.leave?.();
    this.chapter = null;
    this.step = id;
    this.touched = false;
    this.onPick = this.onPoint = null;
    this.hover.hidden = true;
    this.box.classList.remove('placing');
    for (const [k, b] of this.nav) if (k === id) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    const make = { flood: floodChapter, rewind: rewindChapter, catch: catchChapter, build: buildChapter, anywhere: anywhereChapter, proof: proofChapter }[id];
    const c = make(this);
    this.chapter = c;
    this.body.replaceChildren(...c.body);
    this.foot.replaceChildren(...c.foot);
    this.body.scrollTop = 0;
  }

  /** Minute at which lower Main Street is deepest. */
  peakMinute(): number {
    return this.flood.head.levels.reduce((a, b) => (b[1] > a[1] ? b : a))[0] / 60;
  }

  /** Crosshair pointer while dams can be placed. */
  placing(on: boolean): void {
    this.box.classList.toggle('placing', on);
  }

  next(id: StepId, label: string, cls = 'btn'): HTMLButtonElement {
    return h('button', { type: 'button', class: cls, onclick: () => void this.go(id) }, label);
  }

  /** The finished bucket map of the 2016 storm. */
  async loadBucket(): Promise<{ map: Uint8Array; facts: BucketFacts; grid: GridFrame }> {
    const [map, facts, film] = await Promise.all([getBytes('bucket-2016.gzb'), getJson<BucketFacts>('bucket-2016.json'), this.film('back-2016.film')]);
    return { map, facts, grid: film.head };
  }

  // ---------------------------------------------------------------- pointer

  private listen(c: HTMLCanvasElement): void {
    let down = { x: 0, y: 0, t: 0 };
    c.addEventListener('pointerdown', (e) => { down = { x: e.offsetX, y: e.offsetY, t: performance.now() }; });
    c.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.offsetX - down.x, e.offsetY - down.y) > 6 || performance.now() - down.t > 500) return;
      const p = this.stage.pick(e.offsetX, e.offsetY);
      if (p) { this.onPick?.(p.x, p.y); if (e.pointerType !== 'mouse') this.point(e.offsetX, e.offsetY, p); }
    });
    c.addEventListener('pointermove', (e) => {
      if (e.buttons || e.pointerType !== 'mouse') return;
      this.point(e.offsetX, e.offsetY, this.bucket || this.onPoint ? this.stage.pick(e.offsetX, e.offsetY) : null);
    });
    c.addEventListener('pointerleave', () => this.point(0, 0, null));
  }

  private point(px: number, py: number, p: { x: number; y: number } | null): void {
    this.onPoint?.(p);
    const b = this.bucket;
    if (!b) { this.hover.hidden = true; return; }
    if (!p) { this.hover.hidden = true; this.stage.setCursor(0, 0, 0, 0); return; }
    const v = harmOfByte(this.sample(b.grid, b.map, p.x, p.y));
    this.hover.replaceChildren(h('b', {}, `${perBucket(v)} of damage`), 'for each 10-litre bucket of rain here');
    this.tip(px, py);
    this.stage.setCursor(p.x, p.y, Math.max(12, this.stage.rig.view.dist * 0.008), 1);
  }

  tip(px: number, py: number): void {
    this.hover.hidden = false;
    const w = this.hover.offsetWidth, W = this.box.clientWidth;
    this.hover.style.transform = `translate(${Math.min(px + 16, W - w - 8)}px, ${Math.max(py - 64, 8)}px)`;
  }

  sample(g: GridFrame, a: Uint8Array, x: number, y: number): number {
    const c = Math.floor((x - g.x0) / g.res), r = Math.floor((g.y1 - y) / g.res);
    return c < 0 || r < 0 || c >= g.cols || r >= g.rows ? 0 : a[r * g.cols + c];
  }
  depthAt(g: GridFrame, a: Uint8Array, x: number, y: number): number {
    return depthOfByte(this.sample(g, a, x, y));
  }

  private place(): void {
    const near = this.stage.rig.view.dist;
    LABELS.forEach((l, i) => {
      const p = this.stage.project(l.x, l.y, l.lift), e = this.labels[i], show = this.stage === this.home.stage && p.ok && near < 11000 && near > 380 && p.x > 0 && p.x < this.box.clientWidth - 40;
      e.style.opacity = show ? '1' : '0';
      if (show) e.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
    });
  }
}

/** Storm minutes per second. */
export const PLAY_SPEED = 7, REWIND_SPEED = 9;
