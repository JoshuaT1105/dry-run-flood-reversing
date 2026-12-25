/**
 * Writes public/data/places.gzb: every town of 2,000 people or more, biggest first, for the search
 * box of the any-town chapter. From GeoNames (CC BY 4.0) by way of the all-the-cities package.
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

interface City { name: string; country: string; adminCode: string; population: number; loc: { coordinates: [number, number] } }
const all = createRequire(import.meta.url)('all-the-cities') as City[];
const names = new Intl.DisplayNames(['en'], { type: 'region' });
const rows = all.filter((c) => c.population >= 2000 && Math.abs(c.loc.coordinates[1]) < 60).sort((a, b) => b.population - a.population)
  .map((c) => [c.name, c.country === 'US' ? `${c.adminCode}, United States` : names.of(c.country) ?? c.country, c.loc.coordinates[1].toFixed(4), c.loc.coordinates[0].toFixed(4)].join('\t'));
const b = gzipSync(rows.join('\n'), { level: 9 });
writeFileSync(fileURLToPath(new URL('../public/data/places.gzb', import.meta.url)), b);
console.log(`${rows.length} towns, ${(b.length / 1000).toFixed(0)} kB`);
