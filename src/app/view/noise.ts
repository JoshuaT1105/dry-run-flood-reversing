/**
 * A soft random pattern that repeats without a seam, made once. Red: large soft patches. Green: fine speckle.
 * Blue and alpha: slopes of small waves to the east and south, the sum of many ripples in all directions.
 */
export function noisePicture(n = 256): Uint8Array {
  let s = 20160730;
  const random = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  /** Smooth steps between random values on a grid of c by c cells. */
  const layer = (c: number): Float32Array => {
    const v = Float32Array.from({ length: c * c }, random), a = new Float32Array(n * n), w = n / c;
    for (let y = 0; y < n; y++) {
      const q = y / w, j = Math.floor(q), g = (q - j) ** 2 * (3 - 2 * (q - j)), u = j * c, d = ((j + 1) % c) * c;
      for (let x = 0; x < n; x++) {
        const p = x / w, i = Math.floor(p), f = (p - i) ** 2 * (3 - 2 * (p - i)), e = (i + 1) % c;
        a[y * n + x] = (v[u + i] * (1 - f) + v[u + e] * f) * (1 - g) + (v[d + i] * (1 - f) + v[d + e] * f) * g;
      }
    }
    return a;
  };
  const mix = (parts: [number, number][]) => {
    const a = new Float32Array(n * n);
    for (const [c, k] of parts) { const l = layer(c); for (let i = 0; i < a.length; i++) a[i] += k * l[i]; }
    return a;
  };
  const coarse = mix([[8, 0.5], [16, 0.27], [32, 0.15], [64, 0.08]]), fine = mix([[32, 0.35], [64, 0.35], [128, 0.30]]);
  const east = new Float32Array(n * n), south = new Float32Array(n * n), turn = (2 * Math.PI) / n;
  for (let k = 0; k < 44; k++) {
    const long = 3 + 21 * random() ** 1.3, a = 2 * Math.PI * random(), u = Math.round(long * Math.cos(a)), v = Math.round(long * Math.sin(a)), phase = 2 * Math.PI * random(), l = Math.hypot(u, v) || 1;
    const sine = Float32Array.from({ length: n }, (_, i) => Math.cos(i * turn + phase));
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const c = sine[(((u * x + v * y) % n) + n) % n]; east[y * n + x] += (u / l) * c; south[y * n + x] += (v / l) * c; }
  }
  const out = new Uint8Array(4 * n * n), byte = (v: number) => Math.min(255, Math.max(0, Math.round(255 * v)));
  for (let i = 0; i < n * n; i++) {
    out[4 * i] = byte(0.5 + 1.5 * (coarse[i] - 0.5));
    out[4 * i + 1] = byte(0.5 + 1.5 * (fine[i] - 0.5));
    out[4 * i + 2] = byte(0.5 + 0.042 * east[i]);
    out[4 * i + 3] = byte(0.5 + 0.042 * south[i]);
  }
  return out;
}
