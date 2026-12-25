/**
 * Addresses inside the page: `#proof` opens a chapter, and `#build/2016/120/1148-3948-30-85_…` opens Build with a
 * storm (120% of its rain) and dams (x, y and height in tenths of a metre, pipe opening in hundredths of a m²).
 * A link can come from anyone, so everything in it is read as a number within limits. One that was cut off or picked up
 * a bracket on its way is read as far as it goes, and what could not be read is counted.
 */
import type { StepId } from './app.ts';

/** x, y, height in metres, and the pipe opening in m² (0: let the model choose) */
export type Spot = [number, number, number, number];
export interface Plan { storm: '2016' | '2018'; scale: number; dams: Spot[]; /** dams of the link that could not be read */ lost?: number }

const CHAPTERS: StepId[] = ['flood', 'rewind', 'catch', 'build', 'anywhere', 'proof'], MOST = 40;

export function chapterIn(hash: string): StepId | null {
  return CHAPTERS.find((c) => c === hash.slice(1).split('/')[0]) ?? null;
}

export function planIn(hash: string): Plan | null {
  const m = /^#build\/(2016|2018)\/(\d{2,3})\/([\d_-]{1,1200})(?![\d_-])/.exec(hash);
  if (!m) return null;
  const dams: Spot[] = [], all = m[3].split('_').filter(Boolean);
  for (const one of all.slice(0, MOST)) {
    const q = /^(\d{1,5})-(\d{1,5})-(\d{2})-(\d{1,5})$/.exec(one);
    if (q && +q[3] >= 20 && +q[3] <= 80) dams.push([+q[1], +q[2], +q[3] / 10, +q[4] / 100]);
  }
  return { storm: m[1] as Plan['storm'], scale: Math.min(1.4, Math.max(0.6, +m[2] / 100)), dams, ...(all.length > dams.length && { lost: all.length - dams.length }) };
}

export function hashOf(p: Plan): string {
  if (!p.dams.length) return '#build';
  return `#build/${p.storm}/${Math.round(100 * p.scale)}/${p.dams.slice(0, MOST).map(([x, y, h, c]) => `${Math.round(x)}-${Math.round(y)}-${Math.round(10 * h)}-${Math.round(100 * c)}`).join('_')}`;
}

/** Changes the address bar without loading anything. Some frames do not allow it, and nothing depends on it. */
export function address(hash: string, push = false): void {
  try { history[push ? 'pushState' : 'replaceState'](null, '', hash); } catch { /* the page works without it */ }
}
