/** What the page and the model thread say to each other. */
import type { TownFile } from '../data.ts';

export interface PondBrief {
  id: string;
  x: number;
  y: number;
  height: number;
  crest: number;
  volume: number;
  cost: number;
  hectares: number;
  /** water surface when full, m2 */
  area: number;
  line: [number, number][];
}

export interface PondWish { id: string; cell: number; height: number; cda?: number }

export type ToWorker =
  | { kind: 'init'; file: TownFile }
  | { kind: 'sites' }
  | { kind: 'probe'; ask: number; x: number; y: number; height: number }
  | { kind: 'run'; run: number; storm: string; scale: number; ponds: PondWish[]; backwards: boolean }
  | { kind: 'stop' };

export type FromWorker =
  | { kind: 'ready'; problem: string | null; msPerChunk: number; grid: { cols: number; rows: number; res: number; x0: number; y1: number }; ground: Float32Array }
  | { kind: 'sites'; list: PondBrief[] }
  | { kind: 'probed'; ask: number; pond: PondBrief | null }
  | { kind: 'bed'; run: number; bed: Float32Array }
  | { kind: 'frame'; run: number; minute: number; share: number; depth: Uint8Array; seconds: number }
  | { kind: 'done'; run: number; usd: number; share: Float32Array; peak: Uint8Array; seconds: number }
  | { kind: 'progress'; run: number; share: number }
  | { kind: 'bucket'; run: number; map: Uint8Array; seconds: number }
  | { kind: 'failed'; run: number; why: string };
