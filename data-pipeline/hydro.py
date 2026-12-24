"""Numba terrain routines: priority-flood, D8 routing, least-cost breaching.

References for the methods (not copied code):
  priority-flood  Barnes, Lehman & Mulla 2014, Computers & Geosciences 62, 117-127
  least-cost breaching  Lindsay & Dhun 2015, Int. J. Geogr. Inf. Sci. 29(5), 846-866
"""
import heapq

import numpy as np
from numba import njit

DI = np.array([-1, -1, 0, 1, 1, 1, 0, -1])  # N NE E SE S SW W NW (row, col)
DJ = np.array([0, 1, 1, 1, 0, -1, -1, -1])
DL = np.array([1, 2**0.5, 1, 2**0.5, 1, 2**0.5, 1, 2**0.5])


@njit(cache=True)
def priority_flood(z, eps, conn4=False):
    """Fill depressions so that every cell drains to the grid edge.

    conn4=True lets water move only through cell faces, which is what a
    finite-volume solver does; False also allows the diagonals (D8).
    NaN cells are treated as outlets."""
    n, m = z.shape
    f = np.full((n, m), np.nan)
    done = np.zeros((n, m), np.bool_)
    h = [(0.0, 0, 0)]
    h.pop()
    for i in range(n):
        for j in range(m):
            if np.isnan(z[i, j]):
                done[i, j] = True
                continue
            edge = i == 0 or j == 0 or i == n - 1 or j == m - 1
            if not edge:
                for k in range(8):
                    if np.isnan(z[i + DI[k], j + DJ[k]]):
                        edge = True
                        break
            if edge:
                done[i, j] = True
                f[i, j] = z[i, j]
                heapq.heappush(h, (z[i, j], i, j))
    step = 2 if conn4 else 1
    while h:
        v, i, j = heapq.heappop(h)
        for k in range(0, 8, step):
            a, b = i + DI[k], j + DJ[k]
            if a < 0 or b < 0 or a >= n or b >= m or done[a, b]:
                continue
            done[a, b] = True
            f[a, b] = max(z[a, b], v + eps)
            heapq.heappush(h, (f[a, b], a, b))
    return f


@njit(cache=True)
def d8(f):
    """Steepest-descent direction 0..7, or -1 at an outlet."""
    n, m = f.shape
    d = np.full((n, m), -1, np.int8)
    for i in range(n):
        for j in range(m):
            if np.isnan(f[i, j]):
                continue
            best = 0.0
            for k in range(8):
                a, b = i + DI[k], j + DJ[k]
                if a < 0 or b < 0 or a >= n or b >= m or np.isnan(f[a, b]):
                    continue
                s = (f[i, j] - f[a, b]) / DL[k]
                if s > best:
                    best = s
                    d[i, j] = k
    return d


@njit(cache=True)
def accumulate(d):
    """Number of cells draining through each cell (itself included)."""
    n, m = d.shape
    indeg = np.zeros((n, m), np.int32)
    for i in range(n):
        for j in range(m):
            k = d[i, j]
            if k >= 0:
                indeg[i + DI[k], j + DJ[k]] += 1
    acc = np.ones((n, m), np.int32)
    stack = [(i, j) for i in range(n) for j in range(m) if indeg[i, j] == 0]
    while stack:
        i, j = stack.pop()
        k = d[i, j]
        if k < 0:
            continue
        a, b = i + DI[k], j + DJ[k]
        acc[a, b] += acc[i, j]
        indeg[a, b] -= 1
        if indeg[a, b] == 0:
            stack.append((a, b))
    return acc


@njit(cache=True)
def upstream_mask(d, i0, j0):
    n, m = d.shape
    w = np.zeros((n, m), np.bool_)
    w[i0, j0] = True
    stack = [(i0, j0)]
    while stack:
        i, j = stack.pop()
        for k in range(8):
            a, b = i + DI[k], j + DJ[k]
            if a < 0 or b < 0 or a >= n or b >= m or w[a, b]:
                continue
            q = d[a, b]
            if q >= 0 and a + DI[q] == i and b + DJ[q] == j:
                w[a, b] = True
                stack.append((a, b))
    return w


@njit(cache=True)
def trace(d, i, j, maxn=1000000):
    out = [(i, j)]
    while d[i, j] >= 0 and len(out) < maxn:
        k = d[i, j]
        i, j = i + DI[k], j + DJ[k]
        out.append((i, j))
    return out


@njit(cache=True)
def least_cost_breach(z, i0, j0, maxr, conn4=True):
    """Cheapest path (least metres dug, plus a tiny length term) from the pit
    (i0, j0) to any cell lower than the pit, searching at most maxr cells away.
    Moves through cell faces only by default. Returns the path from the pit to
    the outlet as an array of (row, col); empty if none was found."""
    n, m = z.shape
    zp = z[i0, j0]
    r0, c0 = max(i0 - maxr, 0), max(j0 - maxr, 0)
    r1, c1 = min(i0 + maxr + 1, n), min(j0 + maxr + 1, m)
    cost = np.full((r1 - r0, c1 - c0), np.inf)
    back = np.full((r1 - r0, c1 - c0), -1, np.int8)
    cost[i0 - r0, j0 - c0] = 0.0
    h = [(0.0, i0, j0)]
    step = 2 if conn4 else 1
    end = (-1, -1)
    while h:
        c, i, j = heapq.heappop(h)
        if c > cost[i - r0, j - c0]:
            continue
        if z[i, j] < zp - 1e-3 or np.isnan(z[i, j]):
            end = (i, j)
            break
        for k in range(0, 8, step):
            a, b = i + DI[k], j + DJ[k]
            if a < r0 or b < c0 or a >= r1 or b >= c1:
                continue
            za = z[a, b]
            dig = 0.0 if np.isnan(za) else max(za - zp, 0.0)
            q = c + (dig + 0.01) * DL[k]
            if q < cost[a - r0, b - c0]:
                cost[a - r0, b - c0] = q
                back[a - r0, b - c0] = k
                heapq.heappush(h, (q, a, b))
    path = [(0, 0)]
    path.pop()
    if end[0] >= 0:
        i, j = end
        while True:
            path.append((i, j))
            k = back[i - r0, j - c0]
            if k < 0:
                break
            i, j = i - DI[k], j - DJ[k]
        path = path[::-1]
    return path


def cells_on_line(xy, tr):
    """Face-connected (4-connected) cell sequence under a polyline."""
    inv = ~tr
    out = []
    P = [inv * p for p in xy]  # (col, row) floats
    for (x0, y0), (x1, y1) in zip(P[:-1], P[1:]):
        n = max(int(np.ceil(max(abs(x1 - x0), abs(y1 - y0)) * 20)), 1)
        for t in np.linspace(0, 1, n + 1):
            c = (int(np.floor(y0 + (y1 - y0) * t)), int(np.floor(x0 + (x1 - x0) * t)))
            if not out or out[-1] != c:
                if out and abs(out[-1][0] - c[0]) + abs(out[-1][1] - c[1]) == 2:
                    out.append((out[-1][0], c[1]))
                out.append(c)
    return out


def loop_erase(cells):
    """Drop detours from a cell walk; what is left is still joined by faces."""
    out, at = [], {}
    for c in cells:
        c = (int(c[0]), int(c[1]))
        if c in at:
            for q in out[at[c] + 1 :]:
                del at[q]
            del out[at[c] + 1 :]
        else:
            at[c] = len(out)
            out.append(c)
    return out
