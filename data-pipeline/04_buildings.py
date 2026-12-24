"""Step 4. Building footprints with heights measured from the 2018 lidar.

Overture footprints describe today's town; the case study is 2016 to 2018. The
point cloud tells the two apart: a footprint with nothing standing on it in
December 2018 was built later, and roofs on lower Main Street with no footprint
were demolished since (the four removed for the Maryland Avenue culverts).
"""
import json

import numpy as np
import shapely
from rasterio.features import geometry_mask, shapes
from rasterio.transform import from_origin
from scipy import ndimage

from common import *
from geo import features, load_dem

STANDING = 1.8  # m; lower than this in 2018 means no building then
# Block between Main Street, Tiber Alley and Maryland Avenue, where buildings
# were demolished after the lidar flight.
CLEARED = (345060, 4347970, 345124, 4348018)


def hag(name, bounds):
    d = np.load(RAW / "work" / f"lidar_{name}.npz")
    dem, tr = load_dem(bounds, 1)
    last = d["last"].astype("f8")
    last[~np.isfinite(last)] = np.nan
    return last - dem, dem, tr


def stats(g, h, dem, tr):
    x0, y0, x1, y1 = g.bounds
    c0, r0 = int(x0 - tr.c) - 1, int(tr.f - y1) - 1
    c1, r1 = int(x1 - tr.c) + 2, int(tr.f - y0) + 2
    n, m = h.shape
    c0, r0, c1, r1 = max(c0, 0), max(r0, 0), min(c1, m), min(r1, n)
    if c1 - c0 < 1 or r1 - r0 < 1:
        return None
    t = from_origin(tr.c + c0, tr.f - r0, 1, 1)
    inner = g.buffer(-0.7)
    inside = geometry_mask([inner if inner.area > 4 else g], (r1 - r0, c1 - c0), t, invert=True)
    allin = geometry_mask([g], (r1 - r0, c1 - c0), t, invert=True, all_touched=True)
    v = h[r0:r1, c0:c1][inside]
    v = v[np.isfinite(v)]
    zz = dem[r0:r1, c0:c1][allin]
    zz = zz[np.isfinite(zz)]
    if len(v) < 3 or not len(zz):
        return dict(n=len(v), zmin=float(zz.min()) if len(zz) else None)
    return dict(n=len(v), h50=float(np.median(v)), h85=float(np.percentile(v, 85)), zmin=float(zz.min()), zmean=float(zz.mean()))


def missing(h, tr, known):
    """Roof-like patches from the 2018 lidar that no current footprint covers."""
    x0, y0, x1, y1 = CLEARED
    c0, r0, c1, r1 = int(x0 - tr.c), int(tr.f - y1), int(x1 - tr.c), int(tr.f - y0)
    w = ndimage.median_filter(np.nan_to_num(h[r0:r1, c0:c1]), 3)
    t = from_origin(x0, y1, 1, 1)
    free = ~geometry_mask([k.buffer(1.0) for k in known], w.shape, t, invert=True)
    m = (w > 2.5) & free
    m = ndimage.binary_opening(m, np.ones((5, 5)))
    out = []
    for s, v in shapes(m.astype("u1"), mask=m, transform=t):
        p = shapely.geometry.shape(s).simplify(1.2)
        if p.area >= 60:
            out.append(p)
    return out


def main():
    hd, demd, trd = hag("domain", DOMAIN)
    hm, demm, trm = hag("main", MAIN_ST)
    box, mbox = shapely.box(*DOMAIN), shapely.box(*MAIN_ST)
    src = list(features("building", DOMAIN))
    rows = []
    for r in src:
        for p in shapely.get_parts(r["g"]):
            if p.geom_type != "Polygon" or not p.within(box) or p.area < 8:
                continue
            s = stats(p, hm, demm, trm) if p.within(mbox) else stats(p, hd, demd, trd)
            if s is None:
                continue
            rows.append(dict(g=p, name=r["name"], cls=r["class"] or r["subtype"], tagged=r["height"], floors=r["num_floors"],
                             overture=r["id"], source=sorted({x["dataset"] for x in r["sources"]}), s=s, status="standing"))
    for p in missing(hm, trm, [r["g"] for r in src if r["g"].intersects(shapely.box(*CLEARED))]):
        rows.append(dict(g=p, name="Lower Main Street, demolished 2024", cls="retail", tagged=None, floors=None, overture=None,
                         source=["USGS lidar 2018"], s=stats(p, hm, demm, trm), status="demolished since"))
    a, b = [], []
    for r in rows:
        h85 = r["s"].get("h85")
        if r["s"].get("h50") is None:
            r["h"], r["hsrc"] = (r["tagged"] or (r["floors"] or 1) * 3.2 + 1.0), "tag or default"
        elif r["s"]["h50"] < STANDING and h85 < 2.5:
            r["status"], r["h"], r["hsrc"] = "not there in Dec 2018", r["tagged"] or 6.0, "tag or default"
        else:
            r["h"], r["hsrc"] = h85, "lidar"
            if r["tagged"]:
                a.append(r["h"]), b.append(r["tagged"])
    a, b = np.array(a), np.array(b)
    rows.sort(key=lambda r: (r["status"] == "not there in Dec 2018", -r["g"].centroid.y))
    info = dict(footprints=len(rows), lidar_height=sum(r["hsrc"] == "lidar" for r in rows),
                built_after_2018=sum(r["status"] == "not there in Dec 2018" for r in rows),
                demolished_since=sum(r["status"] == "demolished since" for r in rows),
                tag_vs_lidar=dict(n=len(a), median_diff_m=round(float(np.median(b - a)), 2), mad_m=round(float(np.median(np.abs(b - a))), 2)))
    print(json.dumps(info))
    for r in rows:
        if r["status"] == "demolished since":
            print(shapely.to_wkt(r["g"], rounding_precision=1), r["s"])
    out = [dict({k: v for k, v in r.items() if k not in ("g", "s")}, h=round(float(r["h"]), 1), z=round(r["s"]["zmin"], 2),
                wkt=shapely.to_wkt(r["g"], rounding_precision=2)) for r in rows]
    (RAW / "work" / "buildings.json").write_text(json.dumps(dict(info=info, rows=out)))


if __name__ == "__main__":
    main()
