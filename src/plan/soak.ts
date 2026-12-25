/** Car parks rebuilt to soak up rain, chosen from the same backward run that prices the rain. */
import type { Scene } from '../town/scene.ts';

/** Dollars per m2 of permeable paving: $169 per square yard in Fairfax County's 2026 price list. */
export const SOAK_COST = 202;
/** Water one square metre holds in its gravel bed, m: the default design of the EPA stormwater calculator. */
export const SOAK_DEPTH = 0.212;
/** Kind of ground: parking and paved lots. */
const LOT = 4;

/** The heaviest minute of rain in the 2016 storm, 250 mm an hour, in m/s. */
export const SOAK_FASTEST = 0.25 / 3600;

/** The bed fills steadily over the storm, so it can never take in more than it holds. */
export const soakRate = (seconds: number) => SOAK_DEPTH / seconds;

/**
 * The car park cells where soaking up water helps most, for a sum of money.
 * `drain` is the backward run's price of soaking capacity, $ per m/s in each cell.
 */
export function soakLots(s: Scene, drain: ArrayLike<number>, money: number): number[] {
  const lots: number[] = [];
  for (let k = 0; k < s.surface.length; k++) if (s.active[k] && s.surface[k] === LOT && drain[k] > 0) lots.push(k);
  return lots.sort((a, b) => drain[b] - drain[a]).slice(0, Math.floor(money / (SOAK_COST * s.dx * s.dx)));
}
