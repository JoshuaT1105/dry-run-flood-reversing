import { existsSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/**
 * What the published page may load. Everything comes from its own address, except the map tiles
 * of any-town mode. The dev server needs inline scripts, so this is added to the build only.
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
    for (const f of ['proof.json', 'plans.json', 'bucket-2016.json', 'bucket-2016.gzb', 'flood-2016.film', 'flood-plan.film', 'back-2016.film', 'wave-2016.film', 'places.gzb'])
      if (!existsSync(new URL(`./public/data/${f}`, import.meta.url))) this.error(`public/data/${f} is missing: see "Making the data again" in README.md`);
  },
};

export default defineConfig({
  base: './',
  plugins: [policy, complete],
  build: { target: 'es2022', chunkSizeWarningLimit: 2500, assetsInlineLimit: 0 },
  worker: { format: 'es' },
  server: { host: '127.0.0.1' },
});
