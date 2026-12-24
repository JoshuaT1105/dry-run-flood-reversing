/** Dams as a GeoJSON file, which QGIS and most other map programs open: something to hand to an engineer. */
import type { PondBrief } from './live/protocol.ts';

/** Map metres (east, north) to longitude and latitude. */
export type Place = (x: number, y: number) => [number, number];

/** Corners of the Ellicott City map from data-pipeline/out/manifest.json, in the order south-west, south-east, north-west, north-east. */
const CORNERS = [[-76.832762, 39.237308], [-76.785324, 39.238045], [-76.834204, 39.292643], [-76.786729, 39.293382]], WIDE = 4096, HIGH = 6144;
/** Between the corners the map is taken as flat, which is right to about a metre. */
export const inEllicott: Place = (x, y) => {
  const u = x / WIDE, v = y / HIGH, mix = (i: number) => (CORNERS[0][i] * (1 - u) + CORNERS[1][i] * u) * (1 - v) + (CORNERS[2][i] * (1 - u) + CORNERS[3][i] * u) * v;
  return [mix(0), mix(1)];
};

/** The square of any-town mode: `side` metres wide, with this point in its middle, as in anywhere/make.ts. */
export const around = (lat: number, lon: number, side: number): Place => {
  const degree = (6371008.8 * Math.PI) / 180;
  return (x, y) => [lon + (x - side / 2) / (degree * Math.cos((lat * Math.PI) / 180)), lat + (y - side / 2) / degree];
};

export function mapFile(dams: PondBrief[], at: Place, town: string): string {
  const round = ([lon, lat]: [number, number]) => [+lon.toFixed(6), +lat.toFixed(6)];
  return JSON.stringify({
    type: 'FeatureCollection',
    features: dams.map((d, i) => ({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: d.line.map((p) => round(at(...p))) },
      properties: {
        name: `Dam ${i + 1}`, town, height_m: d.height, crest_elevation_m: +d.crest.toFixed(1),
        length_m: Math.round(Math.hypot(d.line[1][0] - d.line[0][0], d.line[1][1] - d.line[0][1])),
        storage_m3: Math.round(d.volume), pool_when_full_m2: Math.round(d.area), land_draining_to_it_ha: Math.round(d.hectares),
        pipe_opening_times_flow_coefficient_m2: +d.cda.toFixed(2), rough_cost_usd: Math.round(d.cost / 1e4) * 1e4,
        note: 'From Dry Run, a student screening model. A place to look, not a design.',
      },
    })),
  }, null, 1);
}
