"""Fetch part of the December 2018 lidar point cloud (Entwine Point Tiles) and
grid it to 1 m: highest point, highest last return, point counts.

The bare-earth DEM has no buildings or trees. The point cloud gives measured
roof heights, tree canopy, and proof of what stood on Main Street in 2018.
Octree levels 0..6 are used over the domain, 0..8 over lower Main Street.
"""
import io
import json
from concurrent.futures import ThreadPoolExecutor

import laspy
import numpy as np
import requests
from pyproj import Transformer

from common import *

S = requests.Session()
S.verify = CA
S.mount("https://", requests.adapters.HTTPAdapter(pool_maxsize=8, max_retries=4))
FWD = Transformer.from_crs(EPSG, 3857, always_xy=True)
INV = Transformer.from_crs(3857, EPSG, always_xy=True)


def merc_box(b):
    x, y = FWD.transform([b[0], b[0], b[2], b[2]], [b[1], b[3], b[1], b[3]])
    return min(x), min(y), max(x), max(y)


def nodes(meta, box, depth):
    x0, y0, _, x1, _, _ = meta["bounds"]
    size = x1 - x0
    hier, out = {}, []

    def page(key):
        hier.update(S.get(f"{EPT}/ept-hierarchy/{key}.json", timeout=120).json())

    def visit(d, x, y, z):
        s = size / 2**d
        if x0 + x * s > box[2] or x0 + (x + 1) * s < box[0] or y0 + y * s > box[3] or y0 + (y + 1) * s < box[1]:
            return
        key = f"{d}-{x}-{y}-{z}"
        if hier.get(key) == -1:
            page(key)
        n = hier.get(key, 0)
        if n <= 0:
            return
        out.append(key)
        if d < depth:
            for a in (0, 1):
                for b in (0, 1):
                    for c in (0, 1):
                        visit(d + 1, 2 * x + a, 2 * y + b, 2 * z + c)

    page("0-0-0-0")
    visit(0, 0, 0, 0)
    return out


def grid(bounds, depth, name):
    out = RAW / "work" / f"lidar_{name}.npz"
    if out.exists():
        print("have", out.name)
        return
    meta = S.get(f"{EPT}/ept.json", timeout=60).json()
    keys = nodes(meta, merc_box(bounds), depth)
    print(name, len(keys), "nodes")
    n, m = bounds[3] - bounds[1], bounds[2] - bounds[0]
    top = np.full(n * m, -np.inf, "f4")
    last = np.full(n * m, -np.inf, "f4")
    low = np.full(n * m, np.inf, "f4")
    cnt = np.zeros(n * m, "i4")
    veg = np.zeros(n * m, "i4")
    classes, total, nbytes, tmin, tmax = {}, 0, 0, np.inf, -np.inf

    def get(k):
        r = S.get(f"{EPT}/ept-data/{k}.laz", timeout=300)
        r.raise_for_status()
        return r.content

    with ThreadPoolExecutor(8) as ex:
        for s in range(0, len(keys), 64):
            for raw in ex.map(get, keys[s : s + 64]):
                nbytes += len(raw)
                p = laspy.read(io.BytesIO(raw))
                x, y = INV.transform(np.asarray(p.x), np.asarray(p.y))
                z, c = np.asarray(p.z), np.asarray(p.classification)
                ok = (x >= bounds[0]) & (x < bounds[2]) & (y > bounds[1]) & (y <= bounds[3])
                for v, q in zip(*np.unique(c[ok], return_counts=True)):
                    classes[int(v)] = classes.get(int(v), 0) + int(q)
                t = np.asarray(p.gps_time)[ok]
                if len(t):
                    tmin, tmax = min(tmin, t.min()), max(tmax, t.max())
                ok &= (c != 7) & (c != 18)
                x, y, z = x[ok], y[ok], z[ok]
                nr, rn = np.asarray(p.number_of_returns)[ok], np.asarray(p.return_number)[ok]
                i = np.minimum((bounds[3] - y).astype(int), n - 1) * m + (x - bounds[0]).astype(int)
                np.maximum.at(top, i, z)
                np.minimum.at(low, i, z)
                l = nr == rn
                np.maximum.at(last, i[l], z[l])
                np.add.at(cnt, i, 1)
                np.add.at(veg, i[nr > 1], 1)
                total += len(z)
            print(f"  {min(s + 64, len(keys))}/{len(keys)} nodes, {total/1e6:.1f} M points, {nbytes/1e6:.0f} MB", flush=True)
    sh = (n, m)
    np.savez_compressed(out, top=top.reshape(sh), last=last.reshape(sh), low=low.reshape(sh), cnt=cnt.reshape(sh), veg=veg.reshape(sh))
    info = dict(points=total, bytes=nbytes, classes=classes, gps_time=[float(tmin), float(tmax)], depth=depth, bounds=bounds)
    out.with_suffix(".json").write_text(json.dumps(info))
    print(info)


if __name__ == "__main__":
    (RAW / "work").mkdir(exist_ok=True)
    grid(MAIN_ST, 8, "main")
    grid(DOMAIN, 6, "domain")
