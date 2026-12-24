/** The file of dams for map programs: right place on Earth, readable, and honest about what it is. */
import { describe, expect, it } from 'vitest';
import { around, inEllicott, mapFile } from '../src/app/mapfile.ts';

const metres = ([a, b]: number[], [c, d]: number[]) => Math.hypot((a - c) * 111195 * Math.cos((b * Math.PI) / 180), (b - d) * 111195);

describe('map file', () => {
  it('puts Ellicott City where it is', () => {
    // Where the valley drains into the river: known in map metres and, to four decimals, in degrees.
    expect(metres(inEllicott(345189 - 341824, 4348019 - 4344712), [-76.794549, 39.2677])).toBeLessThan(8);
    // East is right and north is up.
    const [lon, lat] = inEllicott(0, 0);
    expect(lon).toBeLessThan(inEllicott(4096, 0)[0]);
    expect(lat).toBeLessThan(inEllicott(0, 6144)[1]);
  });

  it('puts the middle of any other square on its town', () => {
    const at = around(53.7136, -2.0967, 5120);
    expect(metres(at(2560, 2560), [-2.0967, 53.7136])).toBeLessThan(0.01);
    expect(metres(at(3560, 2560), at(2560, 2560))).toBeCloseTo(1000, -1);
    expect(at(2560, 3560)[1]).toBeGreaterThan(53.7136);
  });

  it('writes one line for each dam, with its numbers', () => {
    const dam = { id: '1:4', x: 100, y: 200, height: 4, crest: 101.26, volume: 12345.6, cost: 4_123_456, hectares: 55.4, cda: 0.853, area: 8000, line: [[100, 200], [160, 280]] as [number, number][] };
    const f = JSON.parse(mapFile([dam, dam], inEllicott, 'Ellicott City'));
    expect(f.features).toHaveLength(2);
    expect(f.features[1].properties).toMatchObject({ name: 'Dam 2', height_m: 4, crest_elevation_m: 101.3, length_m: 100, storage_m3: 12346, rough_cost_usd: 4_120_000 });
    expect(f.features[0].properties.note).toContain('not a design');
    expect(metres(f.features[0].geometry.coordinates[0], f.features[0].geometry.coordinates[1])).toBeGreaterThan(98);
  });
});
