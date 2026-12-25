/** Tiny helpers for building the page. Text always goes in as text, never as markup. */

type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

const SVG = 'http://www.w3.org/2000/svg';

function fill(e: Element, props: Props, kids: Child[]): void {
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style' && typeof v === 'object') for (const [p, q] of Object.entries(v as Record<string, string>)) (e as HTMLElement).style.setProperty(p, q);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c !== null && c !== undefined && c !== false) e.append(typeof c === 'number' ? String(c) : c);
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  fill(e, props, kids);
  return e;
}

export function s(tag: string, props: Props = {}, ...kids: Child[]): SVGElement {
  const e = document.createElementNS(SVG, tag) as SVGElement;
  fill(e, props, kids);
  return e;
}

export const usd = (v: number): string => {
  const a = Math.abs(v), sign = v < 0 ? '-' : '';
  if (a >= 99.5e6) return `${sign}$${Math.round(a / 1e6)} million`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(1)} million`;
  if (a >= 1e3) return `${sign}$${Math.round(a / 1e3).toLocaleString('en-US')},000`;
  return `${sign}$${Math.round(a)}`;
};

/** "1 dam", "2 dams" */
export const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`;
/** How a sum compares with an earlier one: "12% less than", "3% more than", "about the same as". */
export function against(now: number, before: number): string {
  const pc = before > 0 ? Math.round(100 * (1 - now / before)) : 0;
  return pc >= 1 ? `${pc}% less than` : pc <= -1 ? `${-pc}% more than` : 'about the same as';
}

export const metres = (v: number): string => (v < 0.05 ? 'dry' : `${v.toFixed(1)} m`);
export const feet = (v: number): string => `${(v / 0.3048).toFixed(1)} ft`;

/** Minutes after midnight as a clock time. */
export function clock(minute: number): string {
  const m = Math.round(minute), hr = Math.floor(m / 60) % 24;
  return `${((hr + 11) % 12) + 1}:${String(m % 60).padStart(2, '0')} ${hr < 12 ? 'am' : 'pm'}`;
}

/** Money for one 10-litre bucket of water, from $ per cubic metre. */
export function perBucket(perM3: number): string {
  const c = perM3; // $ per m3 / 100 buckets = cents per bucket
  if (c < 1) return 'less than 1 cent';
  if (c < 100) return `${Math.round(c)} cent${Math.round(c) === 1 ? '' : 's'}`;
  return `$${(c / 100).toFixed(2)}`;
}
