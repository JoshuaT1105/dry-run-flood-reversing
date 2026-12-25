"""Find the real stream bed through lower Main Street from the point cloud.

Between the New Cut confluence and Maryland Avenue the stream runs between and
below buildings. The 1 m DEM bridges it: ground there is interpolated 2 to 4 m
above the water. The raw points still hold returns from the bed, classed as
"unclassified". This takes the lowest return near the mapped stream line, keeps
the ones that go downhill, and interpolates across covered gaps.
"""
import json

import numpy as np
import shapely

from common import *
from geo import features, load_dem, waterways

NAMES = ("Tiber Branch", "Hudson Branch", "Tiber Hudson River")
HIDDEN = 0.75  # m; the DEM hides the bed where even its lowest ground nearby is this much above it
HALF_WIDTH = 2.0  # m each side of the centre line set to the bed
REACH = 3.0  # m, how far from the line a bed return may lie


def chains():
    box = shapely.box(*MAIN_ST)
    for name in NAMES:
        g = shapely.line_merge(shapely.union_all([w["g"] for w in waterways(MAIN_ST) if w["name"] == name]))
        for p in shapely.get_parts(g):
            p = p.intersection(box)
            if p.geom_type != "LineString" or p.length < 20:
                continue
            tun = [w["g"] for w in waterways(MAIN_ST) if w["name"] == name and w["tunnel"]]
            yield name, p, shapely.union_all(tun) if tun else shapely.LineString()


def profile(line, low, dem):
    n, m = dem.shape
    k = int(np.ceil(REACH))
    yy, xx = np.mgrid[-k : k + 1, -k : k + 1]
    disc = yy**2 + xx**2 <= REACH**2
    s = np.arange(0, line.length, 1.0)
    pts = [line.interpolate(v) for v in s]
    b = np.full(len(s), np.nan)
    g = np.full(len(s), np.nan)
    for q, p in enumerate(pts):
        r, c = int(MAIN_ST[3] - p.y), int(p.x - MAIN_ST[0])
        if r < k or c < k or r >= n - k or c >= m - k:
            continue
        sl = (slice(r - k, r + k + 1), slice(c - k, c + k + 1))
        b[q] = np.nanmin(np.where(disc, np.minimum(low[sl], dem[sl]), np.nan))
        g[q] = np.nanmin(np.where(disc, dem[sl], np.nan))  # lowest DEM ground as close by, so an offset line is not mistaken for cover
    ok = np.zeros(len(s), bool)
    run = np.inf
    for q in range(len(s)):
        if np.isfinite(b[q]) and b[q] <= run + 0.15:
            ok[q] = True
            run = min(run, b[q])
    bed = np.interp(s, s[ok], np.minimum.accumulate(b[ok]))
    return s, pts, g, b, ok, bed


def apply(z, tr, res=1, quiet=False):
    """Lower a 1 m DEM along the profiles, in place; returns the log."""
    low = np.load(RAW / "work" / "lidar_main.npz")["low"].astype("f8")
    dem, _ = load_dem(MAIN_ST, 1)
    blds = [b for b in features("building", MAIN_ST)]
    tree = shapely.STRtree([b["g"] for b in blds])
    out = []
    for name, line, tun in chains():
        s, pts, g, b, ok, bed = profile(line, low, dem)
        cut = g - bed
        hit = shapely.buffer(tun, 1.0) if not tun.is_empty else tun
        in_tunnel = np.array([hit.contains(p) for p in pts])
        hidden = cut > HIDDEN
        # A stretch without one bed return is not evidence of a hidden bed: the map
        # line may simply cut a corner through the bank. Leave it to the breaching,
        # unless it carries on from a mapped tunnel.
        q = 0
        while q < len(pts):
            e = q
            while e < len(pts) and hidden[e] and not in_tunnel[e]:
                e += 1
            beside = in_tunnel[max(q - 1, 0)] or in_tunnel[min(e, len(pts) - 1)]
            if e > q and not ok[q:e].any() and not beside:
                hidden[q:e] = False
            q = max(e, q + 1)
        for q, p in enumerate(pts):
            # mapped tunnels are opened later, by the same rule as everywhere
            if in_tunnel[q] or not hidden[q]:
                continue
            c0, r0 = ~tr * (p.x, p.y)
            k = int(HALF_WIDTH / res) + 1
            for i in range(int(r0) - k, int(r0) + k + 1):
                for j in range(int(c0) - k, int(c0) + k + 1):
                    if (i + 0.5 - r0) ** 2 + (j + 0.5 - c0) ** 2 <= (HALF_WIDTH / res) ** 2:
                        z[i, j] = min(z[i, j], bed[q])
        rec = [
            dict(s=float(a), x=round(p.x, 1), y=round(p.y, 1), dem=round(float(d), 2), bed=round(float(e), 2),
                 measured=bool(o), tunnel=bool(t), hidden=bool(h),
                 building=next((blds[k]["id"] for k in tree.query(p, predicate="within")), None))
            for a, p, d, e, o, t, h in zip(s, pts, g, bed, ok, in_tunnel, hidden)
        ]
        out.append(dict(stream=name, length_m=round(line.length, 1), stations=rec,
                        hidden_m=sum(r["hidden"] and not r["tunnel"] for r in rec)))
        quiet or print(f"{name}: {line.length:.0f} m, bed {bed[0]:.2f} -> {bed[-1]:.2f}, "
              f"{out[-1]['hidden_m']} m of open channel hidden below the DEM")
    (RAW / "work" / "main_channel.json").write_text(json.dumps(out))
    return out
