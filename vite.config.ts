import { existsSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/**
 * What the published page may load. Everything comes from its own address, except the map tiles
 * of any-town mode. The policy covers the page, not its two workers: a worker takes its policy from its own
 * response headers, and GitHub Pages cannot send any. The dev server needs inline scripts, so this is added to the
 * build only.
 */
const POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self' blob: data:", "worker-src 'self' blob:",
  "connect-src 'self' blob: data: https://s3.amazonaws.com/elevation-tiles-prod/ https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com",
  "base-uri 'none'", "form-action 'none'",
].join('; ');

const policy: Plugin = {
  name: 'content-security-policy',
  apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY }, injectTo: 'head-prepend' }],
};

/** Files made by long runs in tools/. Without them the page would open with holes in it. */
const complete: Plugin = {
  name: 'results-present',
  apply: 'build',
  buildStart() {
    const at = (f: string) => new URL(`./public/data/${f}`, import.meta.url);
    const need = (f: string) => { if (!existsSync(at(f))) this.error(`public/data/${f} is missing: see "Making the data again" in README.md`); };
    for (const f of ['proof.json', 'plans.json', 'tunnel.json', 'stress.json', 'bucket-2016.json', 'bucket-2016.gzb', 'flood-2016.film', 'back-2016.film', 'wave-2016.film', 'places.gzb']) need(f);
    // The test of the price map is the longest run of all, and the text of three chapters leans on it.
    const proof = JSON.parse(readFileSync(at('proof.json'), 'utf8')) as { blocks?: unknown; where?: unknown };
    if (!proof.blocks || !proof.where) this.error('public/data/proof.json has no test of the price map: run tools/blocks.ts, then tools/proof.ts');
    // The plan names its own pictures: one of the deepest water for every budget, and a film.
    const plan = JSON.parse(readFileSync(at('plans.json'), 'utf8')) as { film: string; steps: { peak: string }[] };
    for (const f of [plan.film, ...plan.steps.map((s) => s.peak)]) need(f);
  },
};

export default defineConfig({
  base: './',
  plugins: [policy, complete],
  build: { target: 'es2022', chunkSizeWarningLimit: 2500, assetsInlineLimit: 0 },
  worker: { format: 'es' },
  server: { host: '127.0.0.1' },
});
