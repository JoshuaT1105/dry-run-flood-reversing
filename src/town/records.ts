/**
 * What was measured in the 2016 and 2018 floods. Positions are metres from the south-west corner
 * of the map (EPSG:26918, 341824 E 4344712 N). Sources are listed in docs/SOURCES.md.
 */

/** Peak flows worked out by the USGS from high-water marks, m3/s, stated uncertainty 25%. */
export const FLOWS = [
  { id: 'hudson', name: 'Hudson Branch', axis: 'x', at: 2085, from: 3320, to: 3500, y2016: 77.9, y2018: 84.95 },
  { id: 'tiber', name: 'Tiber Branch', axis: 'x', at: 2600, from: 3136, to: 3336, y2016: 59.5, y2018: 76.45 },
  { id: 'newcut', name: 'New Cut Branch', axis: 'y', at: 3100, from: 3008, to: 3208, y2016: 94.0, y2018: 174.43 },
] as const;

/** Water depths at addresses on 30 July 2016 (county emergency office), metres above the first floor. */
export const DEPTHS_2016 = [
  { place: '8044 Main St', x: 3286.8, y: 3321.3, depth: 1.52, note: 'more than 5 ft on the first floor' },
  { place: '8086 Main St', x: 3217.9, y: 3296.8, depth: 1.83, note: 'about 6 ft' },
  { place: '8090 Main St', x: 3211.0, y: 3294.6, depth: 1.32, note: 'about 52 in on the first floor' },
  { place: '8095 Main St', x: 3221.6, y: 3274.0, depth: 1.52, note: 'about 5 ft on the first floor' },
  { place: '8134 Main St', x: 3152.0, y: 3287.0, depth: 0.15, note: 'about 6 in on the first floor' },
  { place: '8143 Main St', x: 3147.8, y: 3266.0, depth: 0.61, note: 'about 2 ft on the first floor' },
  { place: '8156 Main St', x: 3143.2, y: 3287.7, depth: 0, note: 'none inside, floor raised above the street' },
  { place: '8180 Main St', x: 3107.6, y: 3298.2, depth: 0.03, note: 'about 1 in' },
  { place: '8191 Main St', x: 3087.0, y: 3278.3, depth: 0.61, note: '24 in on the first floor' },
  { place: '8637 Main St', x: 2173.3, y: 3426.9, depth: 1.37, note: 'about 54 in outside, in front' },
] as const;

/** Hudson Branch stage gauge near Rogers Avenue: water leaves the bank at 258.0 ft. */
export const HUDSON_GAUGE = { x: 2055.8, y: 3443.0, bankFt: 258, peakFt2016: 261.02, peakFt2018: 261.06 };
