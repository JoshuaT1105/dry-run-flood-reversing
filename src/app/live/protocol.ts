/** What the page and the model thread say to each other. */
import type { Building, Layers, SurfaceClass } from '../../town/scene.ts';
import type { StormRecord } from '../../town/storms.ts';
import type { TownFile } from '../data.ts';
import type { Spot } from '../link.ts';

export interface PondBrief {
  id: string;
  x: number;
  y: number;
  height: number;
  crest: number;
  volume: number;
  cost: number;
  hectares: number;
  /** pipe opening, m2 */
  cda: number;
  /** water surface when full, m2 */
  area: number;
  line: [number, number][];
}

export interface PondWish { id: string; cell: number; height: number; cda?: number }

/** Any town: the layers made in the browser instead of the files of Ellicott City. */
export interface MadeTown { layers: Layers; buildings: Building[]; surfaces: Record<string, SurfaceClass> }

export type ToWorker =
  | { kind: 'init'; file: TownFile }
  | { kind: 'initMade'; town: MadeTown }
  | { kind: 'suggest'; budget: number; have: string[] }
  | { kind: 'sites' }
  | { kind: 'put'; list: Spot[] }
  | { kind: 'probe'; ask: number; x: number; y: number; height: number; have: string[] }
  | { kind: 'run'; run: number; storm: string | StormRecord; scale: number; ponds: PondWish[]; backwards: boolean }
  | { kind: 'stop' };

export type FromWorker =
  | { kind: 'ready'; problem: string | null; msPerChunk: number; grid: { cols: number; rows: number; res: number; x0: number; y1: number }; ground: Float32Array; streams: Uint8Array }
  | { kind: 'sites'; list: PondBrief[] }
  | { kind: 'suggested'; list: PondBrief[] }
  | { kind: 'put'; list: PondBrief[] }
  | { kind: 'probed'; ask: number; pond: PondBrief | null }
  | { kind: 'bed'; run: number; bed: Float32Array }
  | { kind: 'frame'; run: number; minute: number; share: number; depth: Uint8Array; seconds: number }
  | { kind: 'done'; run: number; usd: number; buildings: number; share: Float32Array; peak: Uint8Array; seconds: number }
  | { kind: 'progress'; run: number; share: number }
  | { kind: 'bucket'; run: number; map: Uint8Array; seconds: number }
  | { kind: 'failed'; run: number; why: string };
