"""Step 12. Finds the trees in the measured canopy and packs the roads, for the 3D view.

Writes to out/web/:
  trees.gzb   one tree per crown: x, y (decimetres), height (0.25 m), crown radius (0.1 m), sorted into 256 m squares
  roads.json  centre lines and widths of the streets
A tree stands at each high point of the 2 m canopy grid, highest first, with a crown whose size follows its height, until the
canopy is covered. None stand on roofs or streets, and few in the path of the 2016 flood, so the water stays in view."""
import gzip
import json

import numba as nb
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

from common import HERE, OUT

W, H, PX = 4096, 6144, 2
SKIP = ("rail", "footway", "path", "steps", "track", "cycleway", "bridleway", "unknown")


def layer(res, name, dtype, scale=1.0, offset=0.0):
    m = json.loads((OUT / "manifest.json").read_text())["grids"][str(res)]
    raw = gzip.decompress((OUT / m["layers"][name]["file"]).read_bytes())
    return np.frombuffer(raw, dtype).reshape(m["rows"], m["cols"]).astype(np.float32) * scale + offset


@nb.njit(cache=True)
def plant(order, tall, open_, reach):
    """Greedy: the tallest uncovered cell gets a tree, whose crown covers the cells around it."""
    rows, cols = tall.shape
    covered = np.zeros((rows, cols), np.uint8)
    out = []
    for q in order:
        r, c = q // cols, q % cols
        if covered[r, c] or not open_[r, c]:
            continue
        R = reach[r, c]
        n = int(R / 2) + 1
        for j in range(max(r - n, 0), min(r + n + 1, rows)):
            for i in range(max(c - n, 0), min(c + n + 1, cols)):
                if ((j - r) ** 2 + (i - c) ** 2) * 4 < (1.35 * R) ** 2:
                    covered[j, i] = 1
        out.append((r, c))
    return out


def main():
    rng = np.random.default_rng(30072016)
    canopy = layer(2, "canopy", "u1", 0.2)
    building = layer(2, "building", "<u2") > 0
    road = layer(2, "road", "u1") > 0
    shape = json.loads((OUT / "web" / "shape.json").read_text())
    f = shape["base"]
    tall = ndi.gaussian_filter(canopy, 0.6)
    away = ndi.distance_transform_edt(~(building | road)) * PX
    model = Image.new("1", (W // PX, H // PX))
    e = np.array(shape["edge"]).reshape(-1, 2) / 10
    ImageDraw.Draw(model).polygon([(a / PX, (H - b) / PX) for a, b in e], fill=1)
    inside = ndi.binary_erosion(np.asarray(model), iterations=2)
    open_ = (tall > 3) & (away > 2.2) & inside
    reach = np.clip(2.1 + 0.155 * tall, 2.4, 6.4).astype(np.float32)
    order = np.argsort(-(tall + rng.random(tall.shape) * 1.5), axis=None)
    order = order[tall.ravel()[order] > 3]
    trees = np.array(plant(order, tall, open_, reach))
    r, c = trees.T
    x, y = (c + rng.random(len(c))) * PX, H - (r + rng.random(len(r))) * PX
    h, rad = np.minimum(tall[r, c], 36), np.minimum(reach[r, c], away[r, c] + 0.8)
    # the flood of 2016 at its highest
    plan = json.loads((HERE.parent / "public/data/plans.json").read_text())["grid"]
    peak = np.frombuffer(gzip.decompress((HERE.parent / "public/data/peak-plan-0.gzb").read_bytes()), "u1").reshape(plan["rows"], plan["cols"])
    wet = ndi.maximum_filter((peak / 255.0) ** 2 * 8 > 0.25, 3)
    far = ndi.distance_transform_edt(~wet) * plan["res"]
    pr, pc = ((plan["y1"] - y) / plan["res"]).astype(int), ((x - plan["x0"]) / plan["res"]).astype(int)
    ok = (pr >= 0) & (pc >= 0) & (pr < plan["rows"]) & (pc < plan["cols"])
    d = np.full(len(x), 1e3)
    d[ok] = far[pr[ok], pc[ok]]
    keep = (x > f["x0"]) & (x < f["x1"]) & (y > f["y0"]) & (y < f["y1"]) & (rng.random(len(x)) < np.clip(d / 26, 0.0, 1))
    shrink = np.clip(0.45 + d / 60, 0, 1)
    h = h * shrink
    x, y, h, rad = x[keep], y[keep], h[keep], rad[keep]
    square = ((y // 256) * 64 + x // 256).astype(int)
    o = np.lexsort((rng.random(len(x)), square))
    x, y, h, rad = x[o], y[o], h[o], rad[o]
    X, Y = np.round(x * 10).astype("<u2"), np.round(y * 10).astype("<u2")
    raw = b"".join(a.tobytes() for a in ((X & 255).astype("u1"), (X >> 8).astype("u1"), (Y & 255).astype("u1"), (Y >> 8).astype("u1"),
                                          np.round(h * 4).astype("u1"), np.round(rad * 10).astype("u1")))
    (OUT / "web" / "trees.gzb").write_bytes(gzip.compress(raw, 9, mtime=0))
    print(len(x), "trees,", (OUT / "web" / "trees.gzb").stat().st_size, "bytes; canopy share", round(float((canopy > 3).mean()), 2))

    width = json.loads((OUT / "manifest.json").read_text())["assumed_road_widths_m"]
    roads = []
    for q in json.loads((OUT / "roads.json").read_text())["roads"]:
        if q["c"] in SKIP:
            continue
        p = q["p"]
        if not any(f["x0"] < p[i] / 10 < f["x1"] and f["y0"] < p[i + 1] / 10 < f["y1"] for i in range(0, len(p), 2)):
            continue
        w = width.get(q["c"], 6)
        # width, then 1 for streets with a painted centre line, then corner pairs in decimetres
        roads.append([w, int(q["c"] in ("motorway", "trunk", "primary", "secondary", "tertiary")), *p])
    (OUT / "web" / "roads.json").write_text(json.dumps(roads, separators=(",", ":")))
    print(len(roads), "streets,", (OUT / "web" / "roads.json").stat().st_size, "bytes")


if __name__ == "__main__":
    main()
