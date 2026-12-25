/** Small charts for the panel. Values are always written out; hovering adds detail. */
import { h, s } from './dom.ts';

let tip: HTMLElement | null = null;
/** Shows a tooltip near a mark while it is hovered or focused. */
export function hint(e: Element, value: string, text: string): void {
  const show = () => {
    tip ??= document.body.appendChild(h('div', { class: 'tip', role: 'status' }));
    tip.replaceChildren(h('b', {}, value), text);
    tip.hidden = false;
    const r = e.getBoundingClientRect(), w = tip.offsetWidth, ht = tip.offsetHeight;
    tip.style.left = `${Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8)}px`;
    tip.style.top = `${r.top - ht - 8 < 8 ? r.bottom + 8 : r.top - ht - 8}px`;
  };
  const hide = () => { if (tip) tip.hidden = true; };
  e.addEventListener('pointerenter', show);
  e.addEventListener('pointerleave', hide);
  e.addEventListener('focus', show);
  e.addEventListener('blur', hide);
}
export function hideHint(): void {
  if (tip) tip.hidden = true;
}
// It points at a mark, and scrolling moves the mark away from under it. Only the visitor's own scrolling counts: the browser also scrolls to a mark reached with Tab.
for (const k of ['wheel', 'touchmove']) document.addEventListener(k, hideHint, { capture: true, passive: true });

export interface BarRow { name: string; value: number; text: string; more: string; strong?: boolean }

/** Horizontal bars from one baseline. The row that matters is dark blue, the others grey. */
export function bars(rows: BarRow[], label: string, most = Math.max(...rows.map((r) => r.value))): HTMLElement {
  return h('div', { class: 'bars', role: 'list', 'aria-label': label }, ...rows.map((r) => {
    const row = h('div', { class: r.strong ? 'row strong' : 'row', role: 'listitem', tabindex: 0 },
      h('span', { class: 'name' }, r.name), h('span', { class: 'val' }, r.text),
      h('span', { class: 'track' }, h('i', { style: { width: `${Math.max(0, (100 * r.value) / most)}%` } })));
    hint(row, r.text, r.more);
    return row;
  }));
}

export interface PairRow { name: string; model: number; seen: number; low?: number; high?: number; more: string }

/** Model against record: a ring for what was recorded, a filled dot for the model, one row each. */
export function pairs(rows: PairRow[], unit: string, label: string, most: number, ticks: number[]): HTMLElement {
  const W = 368, rowH = 27, x0 = 128, x1 = W - 12, H = rows.length * rowH + 24, x = (v: number) => x0 + (Math.min(v, most) / most) * (x1 - x0);
  const kids: SVGElement[] = [];
  for (const t of ticks) kids.push(s('line', { class: 'grid', x1: x(t), x2: x(t), y1: 0, y2: H - 22 }), s('text', { x: x(t), y: H - 6, 'text-anchor': 'middle' }, `${t}${t === ticks[ticks.length - 1] ? ` ${unit}` : ''}`));
  rows.forEach((r, i) => {
    const y = i * rowH + 14;
    kids.push(s('text', { x: 0, y: y + 5 }, r.name));
    if (r.low !== undefined && r.high !== undefined) kids.push(s('line', { x1: x(r.low), x2: x(r.high), y1: y, y2: y, stroke: '#a9b7b4', 'stroke-width': 7, 'stroke-linecap': 'round' }));
    else kids.push(s('line', { x1: x(r.model), x2: x(r.seen), y1: y, y2: y, stroke: '#a9b7b4', 'stroke-width': 2 }));
    kids.push(
      s('circle', { cx: x(r.seen), cy: y, r: 5.5, fill: '#eef2f0', stroke: '#13252a', 'stroke-width': 2 }),
      s('circle', { cx: x(r.model), cy: y, r: 5, fill: '#00739e', stroke: '#eef2f0', 'stroke-width': 1.5 }),
    );
    const hit = s('rect', { class: 'hit', x: 0, y: y - rowH / 2, width: W, height: rowH, tabindex: 0, role: 'img', 'aria-label': `${r.name}: model ${r.model} ${unit}, recorded ${r.seen} ${unit}` });
    hint(hit, `Model ${r.model} ${unit}, recorded ${r.seen} ${unit}`, r.more);
    kids.push(hit);
  });
  return h('div', { class: 'chart' },
    h('div', { class: 'keys' }, h('span', {}, s('svg', { width: 12, height: 12 }, s('circle', { cx: 6, cy: 6, r: 5, fill: '#00739e' })), 'Model'),
      h('span', {}, s('svg', { width: 14, height: 14 }, s('circle', { cx: 7, cy: 7, r: 5.5, fill: 'none', stroke: '#13252a', 'stroke-width': 2 })), 'Recorded')),
    s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': label }, ...kids));
}

export interface Dot { says: number; more: number; less: number; about: string }

/** What the map says against what a new run says, one dot for each block. On the line, the two agree. */
export function agree(dots: Dot[], label: string): HTMLElement {
  const W = 368, H = 318, x0 = 30, x1 = W - 10, y0 = H - 44, y1 = 26, most = Math.ceil(Math.max(...dots.flatMap((d) => [d.says, d.more, d.less])) / 10) * 10;
  const x = (v: number) => x0 + (Math.max(0, v) / most) * (x1 - x0), y = (v: number) => y0 - (v / most) * (y0 - y1), kids: SVGElement[] = [];
  for (let t = 0; t <= most; t += most > 40 ? 20 : 10) {
    kids.push(s('line', { class: 'grid', x1: x(t), x2: x(t), y1, y2: y0 }), s('line', { class: 'grid', x1: x0, x2: x1, y1: y(t), y2: y(t) }));
    kids.push(s('text', { x: x(t), y: y0 + 17, 'text-anchor': 'middle' }, t), ...(t ? [s('text', { x: x0 - 7, y: y(t) + 4, 'text-anchor': 'end' }, t)] : []));
  }
  kids.push(s('line', { x1: x(0), y1: y(0), x2: x(most), y2: y(most), stroke: '#7b8d8a', 'stroke-width': 1.5 }));
  kids.push(s('text', { x: 0, y: 12 }, 'Map says, cents a bucket'), s('text', { x: x1, y: H - 6, 'text-anchor': 'end' }, 'Storm run again, cents a bucket'));
  for (const d of dots) kids.push(s('line', { x1: x(d.less), x2: x(d.more), y1: y(d.says), y2: y(d.says), stroke: '#c4146a', 'stroke-opacity': 0.45, 'stroke-width': 3, 'stroke-linecap': 'round' }));
  const hits = dots.map((d) => {
    const at = { cx: x((d.more + d.less) / 2), cy: y(d.says) }, text = `Map ${d.says.toFixed(1)}, storm run again ${((d.more + d.less) / 2).toFixed(1)} cents`;
    // A tap opens it. From the keyboard the table under the chart is quicker than a stop at every block.
    const hit = s('circle', { class: 'hit', ...at, r: 11, tabindex: -1, role: 'img', 'aria-label': `${text}. ${d.about}` });
    kids.push(s('circle', { ...at, r: 4.5, fill: '#c4146a', stroke: '#eef2f0', 'stroke-width': 1.5 }));
    hint(hit, text, d.about);
    return hit;
  });
  return h('div', { class: 'chart' }, s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': label }, ...kids, ...hits));
}

/** Damage in storms of more and more rain, without the dams and with them. */
export function stormLines(l: { inches: number; before: number; after: number }[]): HTMLElement {
  const W = 368, H = 156, x0 = 40, x1 = W - 14, y0 = H - 40, y1 = 12, most = Math.max(...l.map((q) => Math.max(q.before, q.after))), step = most > 12e6 ? 10e6 : most > 4e6 ? 2e6 : 1e6;
  const lo = Math.min(...l.map((q) => q.inches)), hi = Math.max(...l.map((q) => q.inches)), x = (v: number) => x0 + ((v - lo) / (hi - lo)) * (x1 - x0), y = (v: number) => y0 - (v / most) * (y0 - y1), kids: SVGElement[] = [];
  for (let v = 0; v <= most; v += step) kids.push(s('line', { class: 'grid', x1: x0, x2: x1, y1: y(v), y2: y(v) }), s('text', { x: x0 - 8, y: y(v) + 4, 'text-anchor': 'end' }, v ? `$${v / 1e6}M` : '$0'));
  for (let v = Math.ceil(lo); v <= hi; v++) kids.push(s('text', { x: x(v), y: y0 + 18, 'text-anchor': 'middle' }, v));
  kids.push(s('text', { x: (x0 + x1) / 2, y: H - 4, 'text-anchor': 'middle' }, 'inches of rain in two hours at the town\'s gauge'));
  const path = (f: (q: (typeof l)[number]) => number) => l.map((q, i) => `${i ? 'L' : 'M'}${x(q.inches).toFixed(1)} ${y(f(q)).toFixed(1)}`).join('');
  kids.push(s('path', { d: path((q) => q.before), fill: 'none', stroke: '#5d6f74', 'stroke-width': 2 }), s('path', { d: path((q) => q.after), fill: 'none', stroke: '#00739e', 'stroke-width': 2 }));
  const money = (v: number) => `$${(v / 1e6).toFixed(1)} million`;
  const hits = l.map((q) => {
    kids.push(s('circle', { cx: x(q.inches), cy: y(q.before), r: 4, fill: '#5d6f74', stroke: '#eef2f0', 'stroke-width': 1.5 }), s('circle', { cx: x(q.inches), cy: y(q.after), r: 4, fill: '#00739e', stroke: '#eef2f0', 'stroke-width': 1.5 }));
    const rain = `${q.inches.toFixed(Number.isInteger(q.inches) ? 0 : 1)} inches of rain`, does = `${money(q.before)} of damage without dams, ${money(q.after)} with them.`;
    const hit = s('rect', { class: 'hit', x: x(q.inches) - 22, y: 0, width: 44, height: y0 + 6, tabindex: 0, role: 'img', 'aria-label': `${rain}: ${does}` });
    hint(hit, rain, does);
    return hit;
  });
  const swatch = (c: string) => s('svg', { viewBox: '0 0 22 8', width: 22, height: 8, 'aria-hidden': 'true' }, s('line', { x1: 0, x2: 22, y1: 4, y2: 4, stroke: c, 'stroke-width': 2 }));
  const spoken = l.map((q) => `${q.inches} inches, ${money(q.before)} without dams, ${money(q.after)} with them`).join('; ');
  return h('div', { class: 'chart' },
    h('div', { class: 'keys' }, h('span', {}, swatch('#5d6f74'), 'Damage without dams'), h('span', {}, swatch('#00739e'), 'With the dams')),
    s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': `Damage by size of storm: ${spoken}.` }, ...kids, ...hits));
}
