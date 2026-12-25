"""Step 11. Paints and lights the town as a plaster model, once, so the app only has to show it.

Writes to out/web/:
  base.webp    the whole watershed, 2 m per pixel
  detail.webp  Main Street, 0.5 m per pixel
  shape.json   the edge of the model (a smooth outline of the watershed) and both picture frames
Light is worked out from the ground and the measured heights of buildings and trees: sky light from
the open sky each point sees, sunlight with soft shadows."""
import gzip
import json
import math

import numba as nb
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

from common import OUT

W, H = 4096, 6144
SUN_AZ, SUN_EL = math.radians(205), math.radians(42)
PLASTER, WOODS = (0.840, 0.853, 0.840), (0.690, 0.742, 0.712)
ROAD, PARKING, STREAM = (0.700, 0.725, 0.728), (0.775, 0.795, 0.793), (0.560, 0.640, 0.645)


def layer(res, name, dtype, scale=1.0, offset=0.0):
    m = json.loads((OUT / "manifest.json").read_text())["grids"][str(res)]
    raw = gzip.decompress((OUT / m["layers"][name]["file"]).read_bytes())
    return np.frombuffer(raw, dtype).reshape(m["rows"], m["cols"]).astype(np.float32) * scale + offset


@nb.njit(parallel=True, fastmath=True, cache=True)
def light(z, px, saz, sel, ndir, reach):
    """Share of the sky seen from each pixel, and share of a soft sun."""
    h, w = z.shape
    sky, sun = np.empty((h, w), np.float32), np.empty((h, w), np.float32)
    steps = [1.0]
    while steps[-1] * px < reach:
        steps.append(steps[-1] * 1.35 + 0.4)
    n = len(steps)
    st = np.array(steps)
    for r in nb.prange(h):
        for c in range(w):
            z0, s = z[r, c] + 0.05, 0.0
            for d in range(ndir):
                a = 2 * math.pi * (d + ((r * 7 + c * 13) % 8) / 8) / ndir
                dx, dy, top = math.sin(a), -math.cos(a), 0.0
                for i in range(n):
                    rr, cc = int(r + dy * st[i] + 0.5), int(c + dx * st[i] + 0.5)
                    if rr < 0 or cc < 0 or rr >= h or cc >= w:
                        break
                    t = (z[rr, cc] - z0) / (st[i] * px)
                    if t > top:
                        top = t
                s += 1 - top / math.sqrt(1 + top * top)
            sky[r, c] = s / ndir
            hit = 0.0
            for j in range(9):
                a = saz + (j % 3 - 1) * 0.045
                te = math.tan(sel + (j // 3 - 1) * 0.045)
                dx, dy, clear = math.sin(a), -math.cos(a), 1.0
                k = 1.0
                while k * px < 260:
                    rr, cc = int(r + dy * k + 0.5), int(c + dx * k + 0.5)
                    if rr < 0 or cc < 0 or rr >= h or cc >= w:
                        break
                    if z[rr, cc] - z0 > te * k * px:
                        clear = 0.0
                        break
                    k += 1.0 if k * px < 40 else 2.0
                hit += clear
            sun[r, c] = hit / 9
    return sky, sun


def outline(mask, px):
    """Longest smooth outline of a mask, metres from the map's south-west corner."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    soft = ndi.gaussian_filter(mask.astype(np.float32), 14 / px)
    cs = plt.contour(soft, levels=[0.5])
    line = max(cs.allsegs[0], key=len)
    p = np.column_stack([(line[:, 0] + 0.5) * px, H - (line[:, 1] + 0.5) * px])
    # even spacing of about 6 m
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    t = np.linspace(0, d[-1], int(d[-1] / 6))
    return np.column_stack([np.interp(t, d, p[:, 0]), np.interp(t, d, p[:, 1])])[:-1]


def paint(name, x0, y0, x1, y1, px, quality):
    """One picture: x0..x1, y0..y1 in map metres, px metres per pixel."""
    cols, rows, k = int((x1 - x0) / px), int((y1 - y0) / px), 2 / px
    r0, c0 = int((H - y1) / 2), int(x0 / 2)
    cut = lambda a, o: ndi.zoom(a[r0:r0 + int(rows / k), c0:c0 + int(cols / k)], k, order=o, mode="nearest", grid_mode=True) if k > 1 \
        else a[r0:r0 + rows, c0:c0 + cols].copy()
    z = cut(layer(2, "z16", "<u2", 0.0025, 28.0), 1)
    z = ndi.gaussian_filter(z, 0.6 * k)
    trees = np.clip(ndi.gaussian_filter(cut(layer(2, "canopy", "u1", 0.2), 1), 0.7 * k), 0, 30)
    ss = 2  # draw at twice the size, then shrink, for smooth edges
    at = lambda p: [((p[i] / 10 - x0) / px * ss, (y1 - p[i + 1] / 10) / px * ss) for i in range(0, len(p), 2)]

    def mask(draw):
        im = Image.new("L", (cols * ss, rows * ss))
        draw(ImageDraw.Draw(im))
        return np.asarray(im.resize((cols, rows), Image.BOX), np.float32) / 255

    town = json.loads((OUT / "buildings.json").read_text())
    standing = town["buildings"][:town["in_grid"]]
    top = Image.new("F", (cols, rows))
    d = ImageDraw.Draw(top)
    for b in standing:
        d.polygon([(x / ss, y / ss) for x, y in at(b["ring"])], fill=float(b["z"] + b["h"]))
    top = np.asarray(top)
    roof = mask(lambda d: [d.polygon(at(b["ring"]), fill=255) for b in standing])
    width = json.loads((OUT / "manifest.json").read_text())["assumed_road_widths_m"]
    wide = lambda r: (width.get(r["c"]) or width.get("residential") or 6) if isinstance(width.get(r["c"], 6), (int, float)) else 6
    roads = json.loads((OUT / "roads.json").read_text())["roads"]
    road = mask(lambda d: [d.line(at(r["p"]), fill=255, width=max(1, int(wide(r) / px * ss)), joint="curve")
                           for r in roads if r["c"] not in ("rail", "footway", "path", "steps", "track", "cycleway", "bridleway")])
    rail = mask(lambda d: [d.line(at(r["p"]), fill=255, width=max(1, int(3 / px * ss)), joint="curve") for r in roads if r["c"] == "rail"])
    surface = cut(layer(2, "surface", "u1"), 0)
    lot = ndi.gaussian_filter((surface == 4).astype(np.float32), 0.6 * k)
    creek = ndi.gaussian_filter(np.isin(surface, (12, 13)).astype(np.float32), 0.5 * k)

    solid = np.where(top > 0, np.maximum(top, z), z)
    felt = solid + np.where(top > 0, 0, 0.09 * trees)  # woods as low sponge, so the ground stays readable
    sky, sun = light(felt.astype(np.float32), px, SUN_AZ, SUN_EL, 16, 160.0)
    gy, gx = np.gradient(ndi.gaussian_filter(felt, 0.5 * k), px)
    nx, ny, nz = -gx * 1.25, gy * 1.25, 1.0
    ln = np.sqrt(nx ** 2 + ny ** 2 + nz ** 2)
    lx, ly, lz = math.sin(SUN_AZ) * math.cos(SUN_EL), math.cos(SUN_AZ) * math.cos(SUN_EL), math.sin(SUN_EL)
    lam = np.clip((nx * lx + ny * ly + nz * lz) / ln, 0, 1) / lz
    lam = np.where(top > 0, 1.0, lam)

    col = np.empty((rows, cols, 3), np.float32)
    col[:] = PLASTER

    def over(m, c):
        col[:] = col * (1 - m[..., None]) + np.array(c, np.float32) * m[..., None]

    over(np.clip(trees / 6, 0, 1) * (1 - np.clip(road, 0, 1)), WOODS)
    # cut edges of the 2 m layers the model is built from; every fifth one is stronger
    zs = ndi.gaussian_filter(z, 1.2 * k)
    slope = np.maximum(np.hypot(*np.gradient(zs, px)), 1e-3)
    for step, dark, w in ((2, 0.075, 0.55), (10, 0.13, 0.9)):
        away = np.abs((zs / step + 0.5) % 1 - 0.5) * step / slope  # metres to the layer edge
        fade = np.clip((step / slope - 5 * px) / (6 * px), 0, 1)
        col *= (1 - dark * np.clip(1.4 - away / (w * max(px, 1.0)), 0, 1) * fade)[..., None]
    over(np.clip(lot, 0, 1), PARKING)
    over(rail * 0.7, ROAD)
    over(road, ROAD)
    over(np.clip(creek, 0, 1), STREAM)

    warm, cool = np.array([1.03, 1.0, 0.955]), np.array([0.93, 0.985, 1.045])
    lit = (0.46 * lam * sun)[..., None] * warm + (0.55 * sky ** 1.15)[..., None] * cool
    img = np.clip(col * lit, 0, 1.0)
    # Under a building the picture carries on with the ground beside it, so no light or dark rim shows along the walls.
    img = img[tuple(ndi.distance_transform_edt((roof > 0.01) | (top > 0), return_distances=False, return_indices=True))]
    img = (np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8)
    (OUT / "web").mkdir(exist_ok=True)
    Image.fromarray(img).save(OUT / "web" / f"{name}.webp", quality=quality, method=6)
    print(name, img.shape, (OUT / "web" / f"{name}.webp").stat().st_size, "bytes")
    return {"file": f"{name}.webp", "x0": x0, "y0": y0, "x1": x1, "y1": y1, "px": px}


def main():
    shed = layer(4, "watershed", "u1") > 0
    grown = ndi.distance_transform_edt(~shed) * 4 < 34
    # a little of the river bank at the foot of Main Street
    rr, cc = np.mgrid[0:shed.shape[0], 0:shed.shape[1]]
    grown |= np.hypot((cc + 0.5) * 4 - 3390, H - (rr + 0.5) * 4 - 3290) < 150
    edge = outline(ndi.binary_fill_holes(grown), 4)
    x0, x1 = math.floor(edge[:, 0].min() / 64) * 64, math.ceil(edge[:, 0].max() / 64) * 64
    y0, y1 = math.floor(edge[:, 1].min() / 64) * 64, math.ceil(edge[:, 1].max() / 64) * 64
    x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, W), min(y1, H)
    frames = [paint("base", x0, y0, x1, y1, 2, 82), paint("detail", 2560, 2944, 3584, 3712, 0.5, 80)]
    (OUT / "web" / "shape.json").write_text(json.dumps(
        {"edge": np.round(edge * 10).astype(int).ravel().tolist(), "base": frames[0], "detail": frames[1],
         "sun": [math.sin(SUN_AZ) * math.cos(SUN_EL), math.cos(SUN_AZ) * math.cos(SUN_EL), math.sin(SUN_EL)]}))
    print("edge points", len(edge))


if __name__ == "__main__":
    main()
