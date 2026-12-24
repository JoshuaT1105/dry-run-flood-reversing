/** Flow directions and upstream areas, by flooding inwards from the outlets (Barnes et al. 2014). */

export interface Drainage {
  /** next cell downstream, -1 at outlets */
  down: Int32Array;
  /** cells draining through this one, itself included */
  area: Float32Array;
  /** cells from the outlets upwards */
  order: Int32Array;
}

export function drainage(z: Float32Array, outlet: Uint8Array, nx: number, ny: number): Drainage {
  const m = nx * ny, down = new Int32Array(m).fill(-1), order = new Int32Array(m), seen = new Uint8Array(m);
  // Binary heap on (level, arrival) so that flats drain in arrival order.
  const heap: number[] = [], level = new Float64Array(m), stamp = new Float64Array(m);
  let clock = 0, n = 0;
  const less = (a: number, b: number) => level[a] < level[b] || (level[a] === level[b] && stamp[a] < stamp[b]);
  const push = (k: number) => {
    stamp[k] = clock++;
    let i = heap.push(k) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!less(heap[i], heap[p])) break;
      [heap[i], heap[p]] = [heap[p], heap[i]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        let s = i;
        const l = 2 * i + 1;
        if (l < heap.length && less(heap[l], heap[s])) s = l;
        if (l + 1 < heap.length && less(heap[l + 1], heap[s])) s = l + 1;
        if (s === i) break;
        [heap[i], heap[s]] = [heap[s], heap[i]];
        i = s;
      }
    }
    return top;
  };
  const near = (k: number) => {
    const x = k % nx, o: number[] = [];
    if (x > 0) o.push(k - 1);
    if (x < nx - 1) o.push(k + 1);
    if (k >= nx) o.push(k - nx);
    if (k < m - nx) o.push(k + nx);
    return o;
  };
  for (let k = 0; k < m; k++)
    if (outlet[k] && near(k).some((q) => !outlet[q])) { seen[k] = 1; level[k] = z[k]; push(k); }
  while (heap.length) {
    const k = pop();
    order[n++] = k;
    for (const q of near(k))
      if (!seen[q] && !outlet[q]) { seen[q] = 1; down[q] = k; level[q] = Math.max(z[q], level[k]); push(q); }
  }
  const area = new Float32Array(m).fill(1);
  for (let i = n - 1; i >= 0; i--) if (down[order[i]] >= 0) area[down[order[i]]] += area[order[i]];
  return { down, area, order: order.slice(0, n) };
}
