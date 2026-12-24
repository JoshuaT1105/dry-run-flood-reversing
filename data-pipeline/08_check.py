"""Step 8. Checks on the shipped grids. Exits non-zero if one fails."""
import json
import sys

import numpy as np
from scipy import ndimage

from common import *
from hydro import priority_flood

preview = __import__("07_preview")

man = json.loads((OUT / "manifest.json").read_text())
bad = []


def check(ok, text):
    print(("ok    " if ok else "FAIL  ") + text)
    if not ok:
        bad.append(text)


prev = None
for res in (2, 4, 8):
    L = {k: preview.layer(man, res, k) for k in ("z", "z16", "building", "surface", "passage", "water", "watershed")}
    z = L["z"].astype("f8")
    check(np.isfinite(z).all() and 25 < z.min() and z.max() < 175, f"{res} m: elevations finite, {z.min():.2f} to {z.max():.2f} m")
    err = np.abs(z - L["z16"]).max()
    check(err < 0.002, f"{res} m: 16-bit elevations within {err*1000:.1f} mm of the float grid")
    a = L["watershed"].sum() * res**2 / 1e6
    check(abs(a - 9.53) < 0.1, f"{res} m: watershed {a:.3f} km2 (USGS 9.53)")
    # Can the streams drain when buildings are walls? Water moves through faces only.
    wall = (L["building"] > 0) & (L["passage"] == 0)
    f = priority_flood(np.where(wall, z + 30, z), 0.0, True)
    dep = np.where(wall, 0, f - z)
    acc = np.load(RAW / "work" / f"grid{res}.npz")["acc"]
    st = (acc >= 50) & (L["watershed"] > 0) & (L["water"] != 1)
    worst = dep[st]
    check(not wall[st].any(), f"{res} m: no building blocks a stream cell draining 50 ha or more")
    check(np.percentile(worst, 99) < 0.5 and worst.max() < 1.5, f"{res} m: ponding on main streams p99 {np.percentile(worst,99):.2f} m, max {worst.max():.2f} m")
    n = z.size
    nb = json.loads((OUT / "buildings.json").read_text())["in_grid"]
    check(L["building"].max() <= nb, f"{res} m: building ids up to {L['building'].max()} of {nb}")
    check(((L["surface"] == 2) == (L["building"] > 0)).mean() > 0.999, f"{res} m: building ids and surface class agree")
ops = json.loads((OUT / "openings.json").read_text())["openings"]
for res in (2, 4, 8):
    g = man["grids"][str(res)]
    ok = all(all(max(abs(a // g["cols"] - b // g["cols"]), 0) + abs(a % g["cols"] - b % g["cols"]) == 1 for a, b in zip(o["cells"][str(res)][:-1], o["cells"][str(res)][1:])) for o in ops)
    check(ok, f"{res} m: every opening is a chain of cells joined by faces")
web = man["grids"]["4"]["web_bytes"] + sum((OUT / f).stat().st_size for f in ("manifest.json", "openings.json", "buildings.json", "roads.json", "water.json", "places.json"))
check(web < 12e6, f"4 m web set {web/1e6:.2f} MB as stored (grids {man['grids']['4']['web_bytes']/1e6:.2f} MB)")
sys.exit(1 if bad else 0)
