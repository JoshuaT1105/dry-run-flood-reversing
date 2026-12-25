/** The page around the model: chapters, timeline, labels, and what each chapter shows. */
import { Film, type FilmHead, getBytes, getJson } from './data.ts';
import { Live } from './live/live.ts';
import { Player } from './player.ts';
import { depthOfByte, harmOfByte } from './scales.ts';
import type { LoadedTown } from './town.ts';
import { address, chapterIn, type Plan, type Spot } from './link.ts';
import { anywhereChapter } from './chapters/anywhere.ts';
import { buildChapter } from './chapters/build.ts';
import { catchChapter } from './chapters/catch.ts';
import { floodChapter } from './chapters/flood.ts';
import { proofChapter } from './chapters/proof.ts';
import { rewindChapter } from './chapters/rewind.ts';
import { h, perBucket, s } from './ui/dom.ts';
import { hideHint } from './ui/charts.ts';
import { Timeline, type TimelineData } from './ui/timeline.ts';
import { type GridFrame, Stage, type StageData } from './view/stage.ts';
import type { View } from './view/rig.ts';

export interface PlanPond {
  x: number; y: number; height: number; crest: number; volume: number; cost: number; cda: number; hectares: number;
  line: [number, number][];
  /** cells of the film grid raised to the crest */
  cells: number[];
  /** how deep the water runs over the crest at worst, m, in each storm */
  over: { 2016: number; 2018: number };
}
export interface PlanStep {
  /** how many of the ponds, in building order, are in this plan */
  count: number; cost: number; storage: number; damage: number;
  /** new damage where water ends up deeper than without dams, already inside `damage` */
  worse: number;
  /** deepest water on lower Main Street, m */
  depth: number;
  /** percent of its value each damaged building loses */
  hurt: Record<string, number>;
  peak: string;
}
export interface PlansFile {
  /** which plan this is; the files of tunnel.ts and stress.ts have to name the same one */
  key?: string;
  /** the results here are full runs on this grid */
  grid: GridFrame;
  /** dams tried in the search: how many, and at how many places on the streams */
  dams: number;
  places: number;
  /** m3 of rain on the watershed in the 2016 storm */
  rain?: number;
  /** full floods and backward runs the search took */
  floods: number;
  backs: number;
  ponds: PlanPond[];
  steps: PlanStep[];
  /** the step shown first, and the one with a film */
  best: number;
  film: string;
  /** the best million dollars of car park rebuilt with permeable paving, on its own: m2, $, and $ of damage avoided if the bed fills evenly or as fast as water comes */
  soak: { area: number; cost: number; saved: number; most: number } | null;
  /** the same money spent by simpler rules */
  /** the best of the simpler rules, dam by dam */
  rival?: { name: string; /** its dams if it only has half the money */ half: { count: number; cost: number; damage: number } | null; steps: { count: number; cost: number; damage: number }[] };
  others: { name: string; note: string; count: number; cost: number; storage: number; damage: number; depth: number; worse: number }[];
  /** the chosen plan on the storm it never saw */
  test: { storm: string; before: number; after: number; depthBefore: number; depthAfter: number; worse: number };
  /** the same dams on the 8 m grid of the live model, as far as they fit there */
  live?: Spot[];
}
/** Harder questions for the plan: smaller storms, other settings, blocked pipes (tools/stress.ts). */
export interface StressFile {
  key?: string;
  gauge: number;
  storms: { inches: number; before: number; after: number; depthBefore: number; depthAfter: number; worse: number }[];
  hold: { name: string; before: number; plan: number; rule: number }[];
  /** in `hold` the plan gets no more money than the rule spent */
  race?: { count: number; cost: number; rule: number };
  blocked: number;
  foot: { before: number; after: number };
  near: { count: number; within: number; cost: number; damage: number };
}

/** What the county's tunnel does in the model, alone and with the dams (tools/tunnel.ts). */
export interface TunnelFile { key?: string; capacity: number; tunnel: Record<string, { damage: number; depth: number }>; both: Record<string, { damage: number; depth: number }> }

export interface ProofFile {
  flows: { name: string; year: number; model: number; seen: number }[];
  depths: { place: string; model: number; seen: number; note: string }[];
  timing: { what: string; model: string; seen: string }[];
  tests: { name: string; result: string }[];
  verdict2018: string;
  verdictDepths: string;
  /** the darkest tenth of the land and all of it, as shares more than a mile from lower Main Street; mean price within 400 m of it and 2 to 3 km away, $ per m3 */
  where?: { top: number; all: number; near: number; far: number };
  /** damage of the 2016 storm on both grids, million dollars */
  totals?: { fine: number; coarse: number };
  /**
   * The price map against new runs: rain changed by a tenth on every block of the valley in turn. How far off the map
   * is and which way it leans, as shares of the true price; $ per m3 for each block; and how far off it is on 8 m cells.
   */
  blocks?: { wide: number; off: number; lean: number; coarse: number; list: { name: string; water: number; says: number; more: number; less: number }[] };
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

export const VIEWS: Record<'all' | 'street' | 'valley' | 'above' | 'pools', Partial<View>> = {
  all: { x: 1950, y: 2850, dist: 10500, yaw: 292, pitch: 40 },
  valley: { x: 2350, y: 3260, dist: 3700, yaw: 288, pitch: 34 },
  street: { x: 3130, y: 3300, dist: 820, yaw: 286, pitch: 27 },
  pools: { x: 1650, y: 2970, dist: 1500, yaw: 290, pitch: 35 },
  above: { x: 1950, y: 3150, dist: 9800, yaw: 300, pitch: 58 },
};

const HOME = 'Ellicott City, Maryland';
export const KEYS = 'Drag to turn it. With the keyboard: arrows turn, Shift and arrows move, plus and minus zoom, Enter picks the middle.';

const LABELS: { text: string; x: number; y: number; lift: number; water?: boolean; near?: number }[] = [
  { text: 'Lower Main Street', x: 3215, y: 3300, lift: 34 },
  { text: 'Patapsco River', x: 3420, y: 3330, lift: 6, water: true },
  { text: 'Hudson Branch', x: 1500, y: 3560, lift: 20, water: true },
  { text: 'Tiber Branch', x: 2100, y: 3085, lift: 20, water: true },
  { text: 'New Cut Branch', x: 2960, y: 2300, lift: 20, water: true },
  { text: 'US 29', x: 1222, y: 3000, lift: 12 },
];

export class App {
  stage!: Stage;
  town!: LoadedTown;
  plans: PlansFile | null = null;
  tunnel: TunnelFile | null = null;
  stress: StressFile | null = null;
  proof: ProofFile | null = null;
  player!: Player;
  live!: Live;
  /** a storm and dams the next visit to Build should start with */
  ask: Plan | null = null;
  readonly timeline = new Timeline();
  readonly slow = matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** the visitor points with a finger, which cannot hover */
  readonly finger = matchMedia('(pointer: coarse)').matches;
  flood!: Film;
  private films = new Map<string, Promise<Film>>();
  private panel: HTMLElement;
  private box: HTMLElement;
  private body = h('div', { class: 'body' });
  private foot = h('div', { class: 'foot' });
  private nav = new Map<StepId, HTMLButtonElement>();
  private where = h('span', { class: 'place' }, HOME);
  private chapter: Chapter | null = null;
  private pins: HTMLElement[] = [];
  private widths: number[] = [];
  private views!: HTMLElement;
  /** where the buttons over the map are: left, top, right, bottom */
  private controls: [number, number, number, number] = [0, 0, 0, 0];
  private places = 0;
  private tags: { x: number; y: number; e: HTMLElement }[] = [];
  private labels = LABELS.map((l) => h('span', { class: l.water ? 'water' : '' }, l.text));
  readonly hover = h('div', { class: 'hover', hidden: true });
  step: StepId = 'flood';
  /** the visitor has moved the camera in this chapter, so leave it alone */
  touched = false;
  /** what the map under the pointer means right now */
  private priced: { grid: GridFrame; map: Uint8Array } | null = null;
  /** The price map on the ground, or null. The price bubble and its ring go with it. */
  get bucket(): { grid: GridFrame; map: Uint8Array } | null { return this.priced; }
  set bucket(b: { grid: GridFrame; map: Uint8Array } | null) {
    this.priced = b;
    if (b || !this.stage) return;
    this.hover.hidden = true;
    this.stage.setCursor(0, 0, 0, 0);
  }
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
      h('p', {}, 'Ellicott City, Maryland, flooded twice in 22 months. Dry Run replays the storm on the real ground, then runs it backwards to find where extra rain does the most damage, and which small dams would help.'),
    );
    this.panel.replaceChildren(h('header', { class: 'top' }, h('h1', { class: 'mark' }, 'Dry Run'), this.where), steps, this.body, this.foot);
  }

  film(name: string): Promise<Film> {
    let f = this.films.get(name);
    if (!f) {
      this.films.set(name, (f = Film.open(name)));
      // A film that failed is fetched afresh the next time it is asked for.
      f.catch(() => this.films.delete(name));
      f.then((v) => v.whole()).catch(() => this.films.delete(name));
    }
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
    const act = (label: string, path: string, f: () => void) => {
      const b = h('button', { type: 'button', class: 'icon', 'aria-label': label, title: label, onclick: () => { this.touched = true; f(); } });
      b.append(s('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, s('path', { d: path })));
      return b;
    };
    const rig = () => this.stage.rig, near = (k: number) => void rig().fly({ dist: Math.min(Math.max(rig().view.dist * k, 200), 13000) }, 0.5), turn = (a: number) => void rig().fly({ yaw: rig().view.yaw + a }, 0.6);
    const views = this.views = h('div', { class: 'views' },
      act('Turn left', 'M4 12a8 8 0 1 1 2.6 5.900M4 12l-2.500-3.500M4 12l4-1.800', () => turn(-30)),
      act('Turn right', 'M20 12a8 8 0 1 0-2.600 5.900M20 12l2.500-3.500M20 12l-4-1.800', () => turn(30)),
      act('Closer', 'M12 5v14M5 12h14', () => near(0.7)),
      act('Further away', 'M5 12h14', () => near(1.4)),
      h('button', { type: 'button', onclick: () => { this.touched = true; void this.stage.rig.fly(this.stage === stage ? VIEWS.all : { x: 2560, y: 2400, dist: 12500, pitch: 42 }); } }, 'Whole model'),
      h('button', { type: 'button', onclick: () => { this.touched = true; void this.stage.rig.fly(this.stage === stage ? VIEWS.street : { x: 2560, y: 2560, dist: 1400, pitch: 30 }); } }, 'Town centre'));
    this.box.append(h('div', { class: 'labels', 'aria-hidden': 'true' }, ...this.labels), this.hover, views, this.timeline.root);
    this.timeline.onSeek = (m) => { this.player.play(0); this.timeline.setPlaying(false); this.player.seek(m); };
    this.timeline.onPlay = () => void this.toggle();
    this.player.onTime = (m) => this.timeline.at(m);
    this.player.onEnd = () => this.timeline.setPlaying(false);
    this.player.onStall = () => { this.timeline.setPlaying(false); this.broke(); };
    this.wire(this.home);
    this.fit();
    new ResizeObserver(() => { this.resized = true; }).observe(this.box);
    for (const b of this.nav.values()) b.disabled = false;
    await stage.rig.fly(VIEWS.all, 0);
    addEventListener('popstate', () => void this.go(chapterIn(location.hash) ?? 'flood', false));
    await this.go(chapterIn(location.hash) ?? 'flood', false, false);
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

  /** Canvas pixels for each pixel of the page. A slow computer gets fewer, so that the films stay films. */
  private sharp = Infinity;
  /** what it was before the live model, which shares the graphics card, slowed the picture down */
  private sharpBefore: { sharp: number; fine: number; stage: Stage } | null = null;
  /** Keeps every pixel however slow it gets, for taking pictures. */
  steady = false;
  /** how often the full picture has been tried again */
  private tries = 0;
  /** The box has a new size. The canvas follows with the next picture, because a new size wipes it. */
  private resized = false;

  private fit(): void {
    this.stage.resize(this.box.clientWidth, this.box.clientHeight, Math.min(devicePixelRatio || 1, 2, this.sharp));
  }
  /** The live model has stopped: back to the picture as it was before. */
  sharpen(): void {
    if (this.sharpBefore === null) return;
    this.sharp = this.sharpBefore.sharp;
    this.sharpBefore.stage.fine = this.sharpBefore.fine;
    this.sharpBefore = null;
    this.fit();
  }
  private coarser(): void {
    if (this.steady) return;
    const now = Math.min(devicePixelRatio || 1, 2, this.sharp), stage = this.stage;
    if (now <= 0.5 && stage.fine <= 0.2) return;
    if (this.step === 'build' || this.step === 'anywhere') this.sharpBefore ??= { sharp: this.sharp, fine: stage.fine, stage };
    stage.fine = Math.max(0.2, stage.fine * 0.6); // fewer corners as well as fewer pixels
    this.sharp = Math.max(0.5, now * 0.62);
    this.fit();
  }

  // ---------------------------------------------------------------- a second town on the table

  private home!: { stage: Stage; canvas: HTMLCanvasElement };
  private guest: { stage: Stage; canvas: HTMLCanvasElement; name: string } | null = null;

  private wire(t: { stage: Stage; canvas: HTMLCanvasElement }): void {
    const { stage } = t;
    stage.rig.slow = this.slow;
    stage.flowing = !this.slow;
    stage.rig.onGrab = () => { this.touched = true; };
    stage.onSlow = () => { if (this.stage === stage) this.coarser(); };
    stage.onFrame = (dt) => {
      if (this.stage !== stage) return;
      if (this.resized) { this.resized = false; this.fit(); }
      const bar = this.timeline.root;
      stage.rig.cover = bar.hidden ? 0 : (bar.offsetHeight + 24) / Math.max(1, this.box.clientHeight);
      this.player.tick(dt);
      this.live.tick();
      this.guestLive?.();
      stage.setRain(bar.hidden ? this.liveRain : this.timeline.rain);
      this.place();
    };
    this.listen(t.canvas);
  }
  /** rain of the live model, mm/h */
  liveRain = 0;
  /** called every frame while another town is shown */
  guestLive: (() => void) | null = null;

  private show(t: { stage: Stage; canvas: HTMLCanvasElement; name?: string }): void {
    this.where.textContent = t.name ?? HOME;
    for (const o of [this.home, this.guest]) if (o) { o.canvas.hidden = o !== t; o.stage.run(o === t); }
    this.bucket = null;
    this.hover.hidden = true;
    this.stage = t.stage;
    this.hurtKey = '';
    this.fit();
  }

  /** Puts another town on the table. */
  async enter(data: StageData, name: string): Promise<void> {
    if (this.guest) { this.show(this.home); this.guest.stage.destroy(); this.guest.canvas.remove(); this.guest = null; }
    const canvas = h('canvas', { 'aria-label': `Three-dimensional model of ${name}. ${KEYS}` });
    canvas.width = this.box.clientWidth;
    canvas.height = this.box.clientHeight;
    this.home.canvas.after(canvas);
    let stage: Stage;
    try { stage = await Stage.create(canvas, data); } catch (e) { canvas.remove(); throw e; }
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

  /** Tells the visitor that a recording broke off. Pressing Play fetches it again. */
  private broke(): void {
    this.body.querySelector('.broke')?.remove();
    this.body.prepend(h('p', { class: 'note broke', role: 'status' }, 'The recording broke off while it was downloading. Check the connection, then press Play.'));
  }

  /** Fetches the films on show again if their download was given up. */
  private async mend(): Promise<void> {
    const p = this.player;
    for (const k of ['flood', 'stain', 'wave'] as const) {
      const f = p[k];
      if (!f?.failed) continue;
      const again = await this.film(f.name);
      if (p[k] === f) p[k] = again;
      if (this.flood === f) this.flood = again;
    }
    this.body.querySelector('.broke')?.remove();
  }

  async toggle(speed?: number): Promise<void> {
    const p = this.player;
    if ([p.flood, p.stain, p.wave].some((f) => f?.failed)) {
      try { await this.mend(); } catch { this.broke(); return; }
    }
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

  /** Rain averaged over the map, mm/h for each minute. */
  meanRain(storm: string): number[] {
    const s = this.town.file.storms.storms[storm], mean = (a: number[]) => a.reduce((p, q) => p + q, 0) / a.length, A = mean(s.A), B = mean(s.B);
    return s.a.map((v: number, i: number) => v * A + s.b[i] * B);
  }

  timelineOf(f: Film, other?: Film): TimelineData {
    return {
      startMinute: f.head.startMinute, minutes: f.head.first + f.head.every * (f.length - 1), rain: this.meanRain(f.head.storm),
      level: f.head.levels.map(([t, d]) => [t, d]), other: other?.head.levels.map(([t, d]) => [t, d]),
    };
  }

  async go(id: StepId, push = true, focus = true): Promise<void> {
    hideHint();
    this.chapter?.leave?.();
    this.chapter = null;
    this.step = id;
    this.sharpen();
    this.stage.late = 0;
    if (this.sharp < Infinity && this.stage.quick > 5 && this.tries++ < 2) { this.sharp = Infinity; this.stage.fine = this.stage.finest; this.fit(); }
    if (push && chapterIn(location.hash) !== id) address(`#${id}`, true); // so that Back returns to the last chapter
    this.touched = false;
    this.onPick = this.onPoint = null;
    this.hover.hidden = true;
    this.stage.setCursor(0, 0, 0, 0);
    this.box.classList.remove('placing');
    for (const [k, b] of this.nav) if (k === id) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    const make = { flood: floodChapter, rewind: rewindChapter, catch: catchChapter, build: buildChapter, anywhere: anywhereChapter, proof: proofChapter }[id];
    const c = make(this);
    this.chapter = c;
    this.body.replaceChildren(...c.body);
    this.foot.replaceChildren(...c.foot);
    this.body.scrollTop = 0;
    // The button that led here may be gone, so the reader's place moves to the new heading.
    const title = this.body.querySelector('h2');
    if (focus && title) { title.tabIndex = -1; title.focus({ preventScroll: true }); title.scrollIntoView({ block: 'nearest' }); }
  }

  /** Minute at which lower Main Street is deepest. */
  peakMinute(): number {
    return this.flood.head.levels.reduce((a, b) => (b[1] > a[1] ? b : a))[0] / 60;
  }

  /** Short notes that stay on a place of the model. */
  tag(l: { x: number; y: number; text: string }[]): void {
    this.tags.forEach((t) => t.e.remove());
    this.tags = l.map((t) => ({ x: t.x, y: t.y, e: h('span', { class: 'tag' }, t.text) }));
    this.labels[0].parentElement!.append(...this.tags.map((t) => t.e));
  }

  /** Shows or hides the names of places on the model. */
  named(on: boolean): void {
    this.box.classList.toggle('unnamed', !on);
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
    const [map, facts] = await Promise.all([getBytes('bucket-2016.gzb'), getJson<BucketFacts & GridFrame>('bucket-2016.json')]);
    return { map, facts, grid: facts };
  }

  // ---------------------------------------------------------------- pointer

  private listen(c: HTMLCanvasElement): void {
    let down = { x: 0, y: 0, t: 0 }, tapped: { x: number; y: number; t: number; p: { x: number; y: number } } | null = null;
    c.addEventListener('pointerdown', (e) => {
      down = { x: e.offsetX, y: e.offsetY, t: performance.now() };
      if (e.pointerType !== 'mouse') this.point(0, 0, null);
    });
    c.addEventListener('pointerup', (e) => {
      const now = performance.now();
      if (Math.hypot(e.offsetX - down.x, e.offsetY - down.y) > 6 || now - down.t > 500) { tapped = null; return; }
      const p = this.stage.pick(e.offsetX, e.offsetY);
      if (!p) return;
      if (e.pointerType === 'mouse') { this.onPick?.(p.x, p.y); return; }
      // A finger cannot hover. The first tap shows what is there; a second one in the same place picks it.
      if (this.onPick && tapped && now - tapped.t < 8000 && Math.hypot(e.offsetX - tapped.x, e.offsetY - tapped.y) < 24) {
        this.onPick(tapped.p.x, tapped.p.y);
        tapped = null;
        return;
      }
      tapped = { x: e.offsetX, y: e.offsetY, t: now, p };
      this.point(e.offsetX, e.offsetY, p);
    });
    c.addEventListener('pointermove', (e) => {
      if (e.buttons || e.pointerType !== 'mouse') return;
      this.point(e.offsetX, e.offsetY, this.bucket || this.onPoint ? this.stage.pick(e.offsetX, e.offsetY) : null);
    });
    // A finger 'leaves' as it lifts, just after the tap that asked for the price.
    c.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.point(0, 0, null); });
    // From the keyboard the middle of the picture is the pointer.
    c.tabIndex = 0;
    c.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return; // the browser's own: back, and larger text
      const rig = this.stage.rig, k = e.key, side = k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0, up = k === 'ArrowUp' ? 1 : k === 'ArrowDown' ? -1 : 0;
      const x = c.clientWidth / 2, y = (c.clientHeight * (1 - rig.cover)) / 2;
      if (side || up || '+=-_'.includes(k)) rig.grab();
      if (side || up) { if (e.shiftKey) rig.pan(-side * 40, up * 40); else rig.turn(side * 5, up * 3); }
      else if (k === '+' || k === '=') rig.zoom(0.85);
      else if (k === '-' || k === '_') rig.zoom(1 / 0.85);
      else if (k === 'Enter') { const p = this.stage.pick(x, y); if (p) this.onPick?.(p.x, p.y); }
      else return;
      e.preventDefault();
      this.touched = true;
      requestAnimationFrame(() => requestAnimationFrame(() => this.point(x, y, this.bucket || this.onPoint ? this.stage.pick(x, y) : null)));
    });
  }

  private point(px: number, py: number, p: { x: number; y: number } | null): void {
    this.onPoint?.(p);
    const b = this.bucket;
    if (!b) { this.hover.hidden = true; return; }
    if (!p) { this.hover.hidden = true; this.stage.setCursor(0, 0, 0, 0); return; }
    const v = harmOfByte(this.sample(b.grid, b.map, p.x, p.y));
    this.hover.replaceChildren(h('b', {}, `${perBucket(v)} more damage`), 'for one more 10-litre bucket of rain here');
    this.tip(px, py);
    this.stage.setCursor(p.x, p.y, Math.max(12, this.stage.rig.view.dist * 0.008), 1);
  }

  tip(px: number, py: number): void {
    this.hover.hidden = false;
    // Clear of the row of buttons at the top: below the finger if there is no room above it.
    const w = this.hover.offsetWidth, W = this.box.clientWidth, top = this.views.offsetTop + this.views.offsetHeight + 8, beside = px + 16 + w < this.views.offsetLeft;
    const y = beside ? Math.max(py - 64, 8) : py - 64 < top ? Math.max(py + 24, top) : py - 64;
    this.hover.style.transform = `translate(${Math.min(px + 16, W - w - 8)}px, ${y}px)`;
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
    // Dams are small beside a whole valley, so each wears a pin with its place in the building order.
    const want = this.stage.pins;
    while (this.pins.length < want.length) { const e = h('span', { class: 'pin' }, String(this.pins.length + 1)); this.pins.push(e); this.labels[0].parentElement!.append(e); }
    // Names that would lie over a pin, a button or a name before them are left out.
    if (this.places++ % 60 === 0) this.controls = [this.views.offsetLeft, 0, this.views.offsetLeft + this.views.offsetWidth, this.views.offsetTop + this.views.offsetHeight];
    const taken = [this.controls];
    this.pins.forEach((e, i) => {
      const p = i < want.length ? this.stage.project(want[i][0], want[i][1], 14) : null, show = !!p?.ok && near < 14000 && near > 250;
      e.style.opacity = show ? '1' : '0';
      if (show) { e.style.transform = `translate(${p!.x.toFixed(1)}px, ${p!.y.toFixed(1)}px) translate(-50%, -100%)`; taken.push([p!.x - 12, p!.y - 34, p!.x + 12, p!.y]); }
    });
    for (const t of this.tags) {
      const p = this.stage.project(t.x, t.y, 30), w = t.e.offsetWidth / 2 + 3, x = Math.max(w, Math.min(this.box.clientWidth - w, p.x)), show = this.stage === this.home.stage && p.ok && p.x > 0 && p.x < this.box.clientWidth && p.y > 40 && p.y < this.box.clientHeight;
      t.e.style.opacity = show ? '1' : '0';
      if (!show) continue;
      t.e.style.transform = `translate(${x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
      t.e.style.setProperty('--tip', `${Math.max(6 - w, Math.min(w - 6, p.x - x)).toFixed(1)}px`); // pushed in from the edge, it still points at its own place
      taken.push([x - w, p.y - 44, x + w, p.y + 12]);
    }
    LABELS.forEach((l, i) => {
      // Close by, a name hangs lower, or it would stand on the houses behind its place.
      const p = this.stage.project(l.x, l.y, Math.min(l.lift, 6 + near * 0.014)), e = this.labels[i], w = (this.widths[i] ||= e.offsetWidth) / 2 + 3, spot: [number, number, number, number] = [p.x - w, p.y - 18, p.x + w, p.y];
      const show = this.stage === this.home.stage && p.ok && near < 11000 && near > 380 && p.x > w && p.x < this.box.clientWidth - w && p.y > 20 && p.y < this.box.clientHeight * (1 - this.stage.rig.cover) && !taken.some((q) => q[0] < spot[2] && q[2] > spot[0] && q[1] < spot[3] && q[3] > spot[1]);
      if (show) taken.push(spot);
      e.style.opacity = show ? '1' : '0';
      if (show) e.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
    });
  }
}

/** Storm minutes per second. */
export const PLAY_SPEED = 7, REWIND_SPEED = 9;
