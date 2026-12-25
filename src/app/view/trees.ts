/** Trees: a few lumpy crowns, drawn many times. */

/** Numbers kept for each tree: x, y (map metres), height of the ground, crown radius, drawn height above the ground, seed. */
export const PER_TREE = 6;
/** Trees are drawn at about half their height, so that they do not hide the town. */
export const TREE_TALL = 0.52;

/** Reads trees.gzb, written by data-pipeline/12_trees.py. */
export function readTrees(b: Uint8Array, ground: (x: number, y: number) => number): Float32Array {
  const n = b.length / 6, a = new Float32Array(n * PER_TREE);
  for (let i = 0; i < n; i++) {
    const x = (b[i] + 256 * b[n + i]) / 10, y = (b[2 * n + i] + 256 * b[3 * n + i]) / 10;
    a.set([x, y, ground(x, y), b[5 * n + i] / 10, (b[4 * n + i] / 4) * TREE_TALL, (Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1)], i * PER_TREE);
  }
  return a;
}

/** A crown of radius 1 around the origin: a ball cut into 20, 80 or 320 faces and pushed in and out into clumps of leaves. */
export function crown(splits: number): { pos: number[]; nor: number[]; idx: number[] } {
  const g = (1 + Math.sqrt(5)) / 2;
  let v: number[][] = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]];
  let f: number[][] = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const unit = (p: number[]) => { const l = Math.hypot(p[0], p[1], p[2]); return p.map((q) => q / l); };
  v = v.map(unit);
  for (let s = 0; s < splits; s++) {
    const seen = new Map<number, number>(), mid = (a: number, b: number) => {
      const k = Math.min(a, b) * 65536 + Math.max(a, b);
      let m = seen.get(k);
      if (m === undefined) { m = v.push(unit([v[a][0] + v[b][0], v[a][1] + v[b][1], v[a][2] + v[b][2]])) - 1; seen.set(k, m); }
      return m;
    };
    f = f.flatMap(([a, b, c]) => { const x = mid(a, b), y = mid(b, c), z = mid(c, a); return [[a, x, z], [b, y, x], [c, z, y], [x, y, z]]; });
  }
  // Smaller balls, spread by the golden angle, stick out of the big one; each direction reaches as far as the furthest of them.
  const many = splits > 1 ? 17 : 9, R = splits > 1 ? 0.40 : 0.52;
  const balls = Array.from({ length: many }, (_, i) => {
    const y = 0.92 - (1.62 * i) / (many - 1), a = i * 2.399963 + 0.3 * Math.sin(i * 5.1), q = Math.sqrt(Math.max(0, 1 - y * y)), l = (splits > 1 ? 0.62 : 0.50) + 0.10 * Math.sin(i * 3.7);
    return [q * Math.cos(a) * l, y * l, q * Math.sin(a) * l];
  });
  const reach = (d: number[]) => Math.max(0.70, ...balls.map((c) => {
    const p = d[0] * c[0] + d[1] * c[1] + d[2] * c[2], q = p * p - (c[0] ** 2 + c[1] ** 2 + c[2] ** 2) + R * R;
    return q > 0 ? p + Math.sqrt(q) : 0;
  }));
  const pos: number[] = [], P = v.map((d) => { const r = splits ? reach(d) : 0.96; return d.map((q) => q * r); });
  for (const p of P) pos.push(...p);
  const N = v.map(() => [0, 0, 0]);
  for (const [a, b, c] of f) {
    const u = P[b].map((q, i) => q - P[a][i]), w = P[c].map((q, i) => q - P[a][i]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    for (const k of [a, b, c]) for (let i = 0; i < 3; i++) N[k][i] += n[i];
  }
  const nor = N.flatMap((n) => unit(n)), idx = f.flat();
  // A trunk for trees seen from near by. Its normals are three long, which tells the shader what it is.
  if (splits) for (let i = 0, o = pos.length / 3; i < 5; i++) {
    const a = (i * 2 * Math.PI) / 5, c = Math.cos(a), s = Math.sin(a), j = (i + 1) % 5;
    pos.push(c * 0.13, -1.36, s * 0.13, c * 0.09, -0.45, s * 0.09);
    nor.push(c * 3, 0, s * 3, c * 3, 0, s * 3);
    idx.push(o + 2 * i, o + 2 * i + 1, o + 2 * j + 1, o + 2 * i, o + 2 * j + 1, o + 2 * j);
  }
  return { pos, nor, idx };
}
