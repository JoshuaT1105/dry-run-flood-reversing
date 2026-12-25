/**
 * Streets as a picture of distances instead of colours, so their edges and painted lines stay sharp however near the camera is.
 *   red    metres inside the edge of the nearest street, green  metres to the side of its painted centre line
 */
export interface Road { line: [number, number][]; wide: number; painted: boolean }

/** Metres on each side of the middle value that a byte can hold. */
export const REACH = 8;

export function roadField(roads: Road[], cols: number, rows: number, res: number, x0: number, y1: number): Uint8Array {
  const inside = new Float32Array(cols * rows).fill(-REACH), side = new Float32Array(cols * rows).fill(-99);
  for (const q of roads) {
    const half = q.wide / 2, far = half + REACH;
    for (let i = 1; i < q.line.length; i++) {
      const ax = (q.line[i - 1][0] - x0) / res - 0.5, ay = (y1 - q.line[i - 1][1]) / res - 0.5, bx = (q.line[i][0] - x0) / res - 0.5, by = (y1 - q.line[i][1]) / res - 0.5;
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1e-9, l = Math.sqrt(l2), m = far / res;
      for (let r = Math.max(0, Math.ceil(Math.min(ay, by) - m)); r <= Math.min(rows - 1, Math.max(ay, by) + m); r++)
        for (let c = Math.max(0, Math.ceil(Math.min(ax, bx) - m)); c <= Math.min(cols - 1, Math.max(ax, bx) + m); c++) {
          const px = c - ax, py = r - ay, t = Math.min(Math.max((px * dx + py * dy) / l2, 0), 1);
          const d = Math.sqrt((px - t * dx) ** 2 + (py - t * dy) ** 2) * res, n = r * cols + c;
          if (half - d > inside[n]) inside[n] = half - d;
          if (q.painted && d < Math.abs(side[n])) side[n] = ((px * dy - py * dx) / l) * res >= 0 ? d : -d;
        }
    }
  }
  const out = new Uint8Array(2 * cols * rows), byte = (v: number) => Math.round(127.5 + (127.5 * Math.min(Math.max(v, -REACH), REACH)) / REACH);
  for (let n = 0; n < inside.length; n++) { out[2 * n] = byte(inside[n]); out[2 * n + 1] = byte(side[n]); }
  return out;
}
