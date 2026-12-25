/** What the page and the town maker say to each other. */
import type { Building, Layers } from '../../town/scene.ts';
import type { Road } from '../view/roads.ts';

export interface ToMaker { lat: number; lon: number }

export type FromMaker =
  | { kind: 'progress'; share: number; text: string }
  | { kind: 'made'; layers: Layers; buildings: Building[]; picture: ImageBitmap; roads: Road[]; trees: Uint8Array; places: number }
  | { kind: 'failed'; why: string };
