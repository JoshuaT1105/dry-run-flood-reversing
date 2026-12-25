"""Step 11. Paints the ground of the town as a landscape model, once, so the app only has to light it.

Writes to out/web/:
  base.webp    the whole watershed, 2 m per pixel
  detail.webp  Main Street, 0.5 m per pixel
  shape.json   the edge of the model (a smooth outline of the watershed) and both picture frames
The colours come from the measured land cover and tree canopy, darkened where little open sky is seen. Sun and shadows
are worked out in the app, which also draws the streets, buildings and trees."""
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
# land cover number: colour of the model ground
PAINT = {1: (0.45, 0.53, 0.51), 4: (0.505, 0.515, 0.505), 5: (0.555, 0.580, 0.480), 6: (0.570, 0.640, 0.465), 7: (0.670, 0.690, 0.510),
         8: (0.460, 0.510, 0.385), 9: (0.540, 0.600, 0.445), 10: (0.690, 0.665, 0.590), 11: (0.490, 0.565, 0.465),
         12: (0.600, 0.590, 0.565), 13: (0.545, 0.555, 0.490)}
LAWN, FLOOR = (0.590, 0.650, 0.490), (0.460, 0.500, 0.375)


def layer(res, name, dtype, scale=1.0, offset=0.0):
    m = json.loads((OUT / "manifest.json").read_text())["grids"][str(res)]
    raw = gzip.decompress((OUT / m["layers"][name]["file"]).read_bytes())
    return np.frombuffer(raw, dtype).reshape(m["rows"], m["cols"]).astype(np.float32) * scale + offset


@nb.njit(parallel=True, fastmath=True, cache=True)
def sky_seen(z, px, ndir, reach):
    """Share of the sky seen from each pixel."""
    h, w = z.shape
    sky = np.empty((h, w), np.float32)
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
    return sky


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
    surface = cut(layer(2, "surface", "u1"), 0)
    # Colour of the nearest land cover that is not a roof or a street; those are drawn by the app.
    drawn = np.isin(surface, (0, 2, 3))
    surface = surface[tuple(ndi.distance_transform_edt(drawn, return_distances=False, return_indices=True))]
    col = np.empty((rows, cols, 3), np.float32)
    col[:] = LAWN
    weight = np.full((rows, cols), 1e-3, np.float32)
    col *= weight[..., None]
    for k_, c in PAINT.items():
        m = ndi.gaussian_filter((surface == k_).astype(np.float32), (0.45 if k_ in (4, 12) else 1.1) * k)
        col += m[..., None] * np.array(c, np.float32)
        weight += m
    col /= weight[..., None]
    paved = ndi.gaussian_filter(np.isin(surface, (4, 12)).astype(np.float32), 0.5 * k)

    def over(m, c):
        col[:] = col * (1 - m[..., None]) + np.array(c, np.float32) * m[..., None]

    over(np.clip(trees / 9, 0, 0.92) * (1 - np.clip(paved, 0, 1)), FLOOR)
    # Patchy lawns and leaf litter: two sizes of soft noise, brighter and duller, warmer and cooler.
    rng = np.random.default_rng(11)
    for size, amount in ((9, 0.035), (2.2, 0.026), (0.8, 0.018)):
        n = ndi.gaussian_filter(rng.standard_normal((rows, cols)).astype(np.float32), size / px)
        n = np.clip(n / n.std(), -2.5, 2.5) * amount * (1 - 0.7 * paved)
        col *= (1 + n)[..., None]
        col[..., 0] *= 1 + 0.5 * n
        col[..., 2] *= 1 - 0.7 * n
    # Steep banks show bare earth.
    zs = ndi.gaussian_filter(z, 1.0 * k)
    slope = np.hypot(*np.gradient(zs, px))
    over(np.clip((slope - 0.55) / 0.5, 0, 0.6) * (1 - np.clip(paved, 0, 1)), (0.510, 0.475, 0.395))

    solid = np.where(top > 0, np.maximum(top, z), z)
    felt = solid + np.where(top > 0, 0, 0.12 * trees)  # trees stand about half as tall in the app
    sky = sky_seen(felt.astype(np.float32), px, 16, 120.0)
    img = np.clip(col * (0.44 + 0.60 * sky ** 1.1)[..., None], 0, 1)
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
    frames = [paint("base", x0, y0, x1, y1, 2, 84), paint("detail", 2560, 2944, 3584, 3712, 0.5, 82)]
    (OUT / "web" / "shape.json").write_text(json.dumps(
        {"edge": np.round(edge * 10).astype(int).ravel().tolist(), "base": frames[0], "detail": frames[1],
         "sun": [math.sin(SUN_AZ) * math.cos(SUN_EL), math.cos(SUN_AZ) * math.cos(SUN_EL), math.sin(SUN_EL)]}))
    print("edge points", len(edge))


if __name__ == "__main__":
    main()
