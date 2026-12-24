/**
 * The storms. Rain falls as a(t) A(x) + b(t) B(x): two maps with one rate each, made by
 * data-pipeline/10_storms.py from weather radar (pattern, timing) and the rain gauge (amounts).
 */
import type { Rain } from '../solver/gpu.ts';

export interface StormMaps {
  /** centres of the coarse map cells, metres from the map's south-west corner */
  x: number[];
  y: number[];
  A: number[];
  B: number[];
}

export interface StormRecord extends StormMaps {
  id: string;
  title: string;
  /** local clock time of t = 0, minutes after midnight */
  startMinute: number;
  /** mm/h for each minute */
  a: number[];
  b: number[];
  /** length to simulate, minutes */
  minutes: number;
  /** rain at the gauge and averaged over the map, mm */
  gaugeMm: number;
  meanMm: number;
}

interface StormFile {
  x: number[];
  y: number[];
  storms: Record<string, { start_minute: number; minutes: number; gauge_mm: number; mean_mm: number; a: number[]; b: number[]; A: number[]; B: number[] }>;
}

const TITLES: Record<string, string> = { '2016': '30 July 2016', '2018': '27 May 2018' };

export function readStorms(f: StormFile): Record<string, StormRecord> {
  return Object.fromEntries(Object.entries(f.storms).map(([id, s]) => [id, {
    id, title: TITLES[id] ?? id, startMinute: s.start_minute, x: f.x, y: f.y, a: s.a, b: s.b, A: s.A, B: s.B,
    minutes: s.minutes + 40, gaugeMm: s.gauge_mm, meanMm: s.mean_mm,
  }]));
}

/** Both rates in m/s at time t (seconds), scaled. */
export function rainOf(s: StormRecord, scale = 1): Rain & ((t: number) => [number, number]) {
  const k = scale / 3.6e6;
  return (t) => {
    const m = Math.floor(t / 60);
    return [k * (s.a[m] ?? 0), k * (s.b[m] ?? 0)];
  };
}
