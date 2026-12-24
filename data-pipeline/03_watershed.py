"""Step 3. Delineate the Tiber-Hudson watershed on a 2 m version of the 1 m lidar DEM.

Two answers are reported: naive (fill every depression, no culverts) and
conditioned (mapped tunnels opened, then unmapped embankments breached at least
cost, see condition.py). The conditioned one is used from here on.
"""
import json

import numpy as np
import rasterio
import shapely
from rasterio.features import geometry_mask, shapes

from common import *
import mainstreet
from condition import condition
from geo import block_mean, features, load_dem, to_lonlat
from hydro import accumulate, d8, priority_flood, trace, upstream_mask

WIDE = (341000, 4344000, 346600, 4351200)  # generous box, metres UTM 18N
RES = 2
# A point in the Tiber-Hudson channel just above Maryland Avenue. The outlet is
# where the flow path from here first meets the mapped Patapsco River polygon.
ABOVE_FOOT = (345100.0, 4348000.0)


def outline(mask, tr):
    polys = [shapely.geometry.shape(s) for s, v in shapes(mask.astype("u1"), mask=mask, transform=tr) if v]
    return max(polys, key=lambda p: p.area)


def delineate(z, tr, river):
    f = priority_flood(z, 1e-5)
    d = d8(f)
    acc = accumulate(d)
    c, r = ~tr * ABOVE_FOOT
    r, c, k = int(r), int(c), int(12 / RES)
    win = acc[r - k : r + k + 1, c - k : c + k + 1]
    a, b = np.unravel_index(np.argmax(win), win.shape)
    p = (r - k + a, c - k + b)
    for q in trace(d, *p):
        if river[q]:
            break
        p = (int(q[0]), int(q[1]))
    return f, d, acc, upstream_mask(d, *p), p


def main():
    z1, tr1 = load_dem(WIDE, 1)
    tr = rasterio.transform.from_origin(WIDE[0], WIDE[3], RES, RES)
    z = block_mean(z1, RES)  # untouched, for the naive answer and the log
    mainstreet.apply(z1, tr1)
    zm = block_mean(z1, RES)
    mainstreet.apply(zm, tr, RES, quiet=True)  # again, so that averaging does not refill the bed
    river = geometry_mask([shapely.union_all([r["g"] for r in features("water", WIDE)
                                              if r["name"] == "Patapsco River" and "Polygon" in r["g"].geom_type])],
                          z.shape, tr, invert=True)
    out = {}
    _, _, _, w0, p0 = delineate(z, tr, river)
    out["area_fill_only_km2"] = round(w0.sum() * RES * RES / 1e6, 3)
    zc, log = condition(WIDE, RES, zm.copy(), tr)
    f, d, acc, w, p = delineate(zc, tr, river)
    xy = tr * (p[1] + 0.5, p[0] + 0.5)
    poly = outline(w, tr)
    out.update(
        area_conditioned_km2=round(w.sum() * RES * RES / 1e6, 3),
        outlet_utm=[xy[0], xy[1]],
        outlet_lonlat=[round(v, 6) for v in to_lonlat(*xy)],
        outlet_z=round(float(z[p]), 2),
        bounds_utm=[round(v, 1) for v in poly.bounds],
        relief_m=[round(float(np.nanmin(z[w])), 2), round(float(np.nanmax(z[w])), 2)],
        published_km2=9.53,
        published_source="USGS Fact Sheet 2021-3025 (3.68 sq mi at the Patapsco confluence)",
        disagreement_cells_km2=round((w ^ w0).sum() * RES * RES / 1e6, 3),
    )
    work = RAW / "work"
    work.mkdir(exist_ok=True)
    np.savez_compressed(work / "wide2m.npz", z=z.astype("f4"), zc=zc.astype("f4"), d=d, acc=acc, w=w, w0=w0)
    (work / "wide_openings.json").write_text(json.dumps(log, indent=1))
    simp = poly.simplify(3)
    (work / "watershed.json").write_text(json.dumps(dict(out, polygon=[[round(x, 1), round(y, 1)] for x, y in simp.exterior.coords])))
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
