/** What the money buys: damage avoided against money spent. */
import { count, h, s } from './dom.ts';

export interface CurveStep { cost: number; saved: number; count: number }

/**
 * Drawn as steps, because half a dam holds no water. It sits right under the budget slider and shares
 * its width, so the dot stays below the thumb. A second way of spending the money can be drawn beside it, in grey.
 */
export function curve(steps: CurveStep[], most: number, other: CurveStep[] = [], thumb = 9): { root: HTMLElement; mark: (i: number, budget: number) => void } {
  const W = 368, H = 112, top = 20, foot = H - 22, x0 = thumb, x1 = W - thumb, high = Math.max(...[...steps, ...other].map((q) => q.saved), 1);
  const x = (v: number) => x0 + (v / most) * (x1 - x0), y = (v: number) => foot - (Math.max(v, 0) / high) * (foot - top);
  const stairs = (l: CurveStep[]) => `M${x(0)} ${y(l[0].saved)}${l.slice(1).filter((q) => q.cost <= most + 1).map((q) => `H${x(q.cost).toFixed(1)}V${y(q.saved).toFixed(1)}`).join('')}H${x1}`, line = stairs(steps);
  const unit = most > 24e6 ? 10e6 : most > 12e6 ? 5e6 : 2e6, ticks = Array.from({ length: Math.floor(most / unit) + 1 }, (_, i) => i * unit);
  const stem = s('line', { stroke: '#13252a', 'stroke-width': 1.5 }), word = s('text', { class: 'strong' });
  const dot = s('circle', { r: 5.5, fill: '#00739e', stroke: '#eef2f0', 'stroke-width': 2 });
  const spoken = steps.slice(1).map((q) => `${count(q.count, 'dam')} for $${(q.cost / 1e6).toFixed(1)} million, $${(Math.max(q.saved, 0) / 1e6).toFixed(1)} million`).join('; ');
  const root = h('div', { class: 'chart curve' }, s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Damage avoided for the money spent: ${spoken}.` },
    s('path', { d: `${line}V${foot}H${x0}Z`, fill: '#00739e', 'fill-opacity': 0.14 }),
    s('line', { class: 'grid', x1: x0, x2: x1, y1: foot, y2: foot }),
    ...ticks.map((t) => s('text', { x: x(t), y: H - 5, 'text-anchor': t === 0 ? 'start' : x(t) > W - 24 ? 'end' : 'middle' }, t ? `$${t / 1e6}M` : '$0')),
    ...(other.length ? [s('path', { d: stairs(other), fill: 'none', stroke: '#5d6f74', 'stroke-width': 1.5, 'stroke-dasharray': '5 3', 'stroke-linejoin': 'round' })] : []),
    s('path', { d: line, fill: 'none', stroke: '#00739e', 'stroke-width': 2, 'stroke-linejoin': 'round' }),
    stem, dot, word));
  const set = (e: SVGElement, o: Record<string, string | number>) => { for (const [k, v] of Object.entries(o)) e.setAttribute(k, String(v)); };
  return {
    root,
    mark: (i, budget) => {
      const q = steps[Math.min(i, steps.length - 1)], cx = x(Math.min(budget, most)), cy = y(q.saved);
      set(dot, { cx, cy });
      set(stem, { x1: cx, x2: cx, y1: cy, y2: foot });
      set(word, { x: x0, y: 12 });
      word.textContent = q.saved > 5e4 ? `$${(q.saved / 1e6).toFixed(1)}M of damage avoided` : 'Nothing avoided yet';
    },
  };
}
