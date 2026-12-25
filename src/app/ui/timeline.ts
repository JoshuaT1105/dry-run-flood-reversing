/** Rain above, water in the street below, one time axis, and a playhead to drag. */
import { clock, h, metres, s } from './dom.ts';

export interface TimelineData {
  startMinute: number;
  minutes: number;
  /** mm/h per minute, average over the map */
  rain: number[];
  /** [seconds, depth in m] */
  level: [number, number][];
  /** the same with dams, if any */
  other?: [number, number][];
}

export class Timeline {
  readonly root: HTMLElement;
  onSeek: ((minute: number) => void) | null = null;
  onPlay: (() => void) | null = null;
  private svg: SVGElement;
  private play: HTMLButtonElement;
  private data: TimelineData | null = null;
  private head: SVGElement | null = null;
  private now: HTMLElement;
  private x0 = 0;
  private x1 = 1;
  private minute = 0;

  constructor() {
    this.svg = s('svg', { role: 'slider', 'aria-label': 'Time in the storm', 'aria-valuemin': 0 });
    this.play = h('button', { class: 'play', type: 'button', onclick: () => this.onPlay?.() });
    this.now = h('div', { class: 'now', 'aria-live': 'off' });
    this.root = h('div', { class: 'timeline', role: 'group', 'aria-label': 'Storm timeline' }, this.play, this.now, h('div', { class: 'plot' }, this.svg));
    const seek = (e: PointerEvent) => {
      if (!this.data) return;
      const r = this.svg.getBoundingClientRect(), t = (e.clientX - r.left - this.x0) / (this.x1 - this.x0);
      this.onSeek?.(Math.min(Math.max(t, 0), 1) * this.data.minutes);
    };
    this.svg.addEventListener('pointerdown', (e) => { this.svg.setPointerCapture(e.pointerId); seek(e); });
    this.svg.addEventListener('pointermove', (e) => { if (e.buttons) seek(e); });
    this.svg.setAttribute('tabindex', '0');
    this.svg.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (d && this.data) { e.preventDefault(); this.onSeek?.(Math.min(Math.max(this.minute + d * (e.shiftKey ? 10 : 2), 0), this.data.minutes)); }
    });
    new ResizeObserver(() => this.draw()).observe(this.svg);
    this.setPlaying(false);
  }

  setPlaying(on: boolean): void {
    this.play.setAttribute('aria-label', on ? 'Pause' : 'Play');
    this.play.replaceChildren(s('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' },
      on ? s('path', { d: 'M7 5h3.5v14H7zM13.500 5H17v14h-3.500z' }) : s('path', { d: 'M8 5v14l11-7z' })));
  }

  set(data: TimelineData): void {
    this.data = data;
    this.svg.setAttribute('aria-valuemax', String(Math.round(data.minutes)));
    this.draw();
  }

  private levelAt(list: [number, number][], minute: number): number {
    const t = minute * 60;
    if (!list.length || t <= list[0][0]) return 0;
    for (let i = 1; i < list.length; i++)
      if (list[i][0] >= t) {
        const [a, p] = list[i - 1], [b, q] = list[i];
        return p + ((q - p) * (t - a)) / (b - a || 1);
      }
    return list[list.length - 1][1];
  }

  private draw(): void {
    const d = this.data, W = this.svg.clientWidth, H = this.svg.clientHeight;
    if (!d || W < 40) return;
    const x = (m: number) => this.x0 + (m / d.minutes) * (this.x1 - this.x0);
    this.x0 = 2;
    this.x1 = W - 8;
    const rainH = H * 0.32, base = H - 18, top = rainH + (H < 80 ? 5 : 14), most = Math.max(...d.rain, 1), deep = Math.max(1, ...d.level.map((q) => q[1]), ...(d.other ?? []).map((q) => q[1]));
    const y = (v: number) => base - (v / deep) * (base - top);
    const kids: SVGElement[] = [], bw = (this.x1 - this.x0) / d.minutes;
    for (let i = 0; i < d.minutes; i++) {
      const v = d.rain[i] ?? 0;
      if (v > 0.5) kids.push(s('rect', { class: 'rain', x: x(i), y: 0, width: Math.max(bw - 0.6, 0.8), height: (v / most) * rainH }));
    }
    for (let m = Math.ceil(d.startMinute / 30) * 30; m <= d.startMinute + d.minutes; m += 30) {
      const u = x(m - d.startMinute);
      if (u > this.x1 - 24) break;
      kids.push(s('line', { class: 'tick', x1: u, x2: u, y1: base, y2: base + 4 }));
      // The last label would run off the card, so it goes to the left of its line, if there is room.
      const late = u + 52 > W;
      if (!late || 30 * bw > 112) kids.push(s('text', { class: 'axis', x: late ? u - 4 : u + 4, y: H - 4, 'text-anchor': late ? 'end' : 'start' }, clock(m)));
    }
    const path = (l: [number, number][]) => l.map(([t, v], i) => `${i ? 'L' : 'M'}${x(t / 60).toFixed(1)} ${y(v).toFixed(1)}`).join('');
    const own = d.other ?? d.level;
    if (d.other) kids.push(s('path', { class: 'was', d: path(d.level) }));
    kids.push(
      s('path', { class: 'fill', d: `${path(own)}L${x(own[own.length - 1][0] / 60)} ${base}L${x(0)} ${base}Z` }), s('path', { class: 'level', d: path(own) }),
      s('line', { class: 'base', x1: this.x0, x2: this.x1, y1: base, y2: base }),
    );
    this.head = s('g', { class: 'head' }, s('line', { x1: 0, x2: 0, y1: 0, y2: base }), s('circle', { cx: 0, cy: 0, r: 5 }));
    this.svg.replaceChildren(...kids, this.head);
    this.y = y;
    this.at(this.minute);
  }
  private y: (v: number) => number = () => 0;
  /** rain at the playhead, mm/h */
  rain = 0;

  at(minute: number): void {
    this.minute = minute;
    const d = this.data;
    if (!d || !this.head) return;
    const v = this.levelAt(d.other ?? d.level, minute), r = d.rain[Math.min(Math.floor(minute), d.rain.length - 1)] ?? 0;
    this.rain = r;
    this.head.setAttribute('transform', `translate(${this.x0 + (minute / d.minutes) * (this.x1 - this.x0)} 0)`);
    this.head.lastElementChild!.setAttribute('cy', String(this.y(v)));
    this.svg.setAttribute('aria-valuenow', String(Math.round(minute)));
    this.svg.setAttribute('aria-valuetext', `${clock(d.startMinute + minute)}, rain ${Math.round(r)} millimetres an hour, water on Main Street ${metres(v)}`);
    this.now.replaceChildren(
      h('strong', {}, clock(d.startMinute + minute)),
      h('span', {}, h('i', { class: 'key rain' }), 'Rain ', h('b', {}, `${Math.round(r)} mm/h`)),
      h('span', {}, h('i', { class: 'key level' }), 'Water on Main Street ', h('b', {}, metres(v))),
      ...(d.other ? [h('span', {}, h('i', { class: 'key was' }), 'Without dams ', h('b', {}, metres(this.levelAt(d.level, minute))))] : []),
    );
  }
}
