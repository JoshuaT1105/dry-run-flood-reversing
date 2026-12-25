"""Step 6. Compact vector layers for the 3D view: buildings, roads, streams,
watershed outline, place names. Coordinates are integers in decimetres from the
south-west corner of the domain."""
import json

import numpy as np
import shapely

from common import *
from geo import features, waterways

X0, Y0 = DOMAIN[:2]
BOX = shapely.box(*DOMAIN)


def ints(g):
    c = np.round((np.asarray(g.coords)[:, :2] - [X0, Y0]) * 10).astype(int)
    keep = np.r_[True, np.any(np.diff(c, axis=0) != 0, axis=1)]
    return c[keep].ravel().tolist()


def dump(name, obj):
    p = OUT / name
    p.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False))
    print(name, p.stat().st_size)


def main():
    rows = json.loads((RAW / "work" / "buildings.json").read_text())
    unit = "ring: x,y pairs in decimetres from the domain south-west corner, not closed; h: height above ground, m; z: lowest ground at the walls, m NAVD88"
    out = []
    for b in rows["rows"]:
        g = shapely.from_wkt(b["wkt"]).simplify(0.15)
        r = dict(ring=ints(shapely.LineString(g.exterior.coords[:-1])), h=b["h"], z=b["z"])
        if b["cls"]:
            r["cls"] = b["cls"]
        if b["name"]:
            r["name"] = b["name"]
        if b["hsrc"] != "lidar":
            r["hguess"] = 1
        if b["status"] != "standing":
            r["status"] = b["status"]
        out.append(r)
    n = sum(b["status"] != "not there in Dec 2018" for b in rows["rows"])
    dump("buildings.json", dict(note=unit + ". The building grids use 1-based positions in this list; entries after the first " + str(n) + " were built after the lidar flight and are not in the grids.", in_grid=n, info=rows["info"], buildings=out))

    roads = []
    for r in features("segment", DOMAIN):
        flags = {v for f in (r["road_flags"] or []) for v in f["values"]}
        lv = max([0] + [abs(v["value"]) * (1 if v["value"] > 0 else -1) for v in (r["level_rules"] or [])], key=abs)
        for p in shapely.get_parts(r["g"].intersection(BOX)):
            if p.geom_type == "LineString" and p.length > 1:
                d = dict(c=r["class"] if r["subtype"] == "road" else "rail", p=ints(p.simplify(0.3)))
                if r["name"] and r["subtype"] == "road":
                    d["n"] = r["name"]
                if r["subclass"]:
                    d["s"] = r["subclass"]
                if "is_bridge" in flags or lv > 0:
                    d["bridge"] = 1
                if "is_tunnel" in flags:
                    d["tunnel"] = 1
                roads.append(d)
    dump("roads.json", dict(note="p: x,y pairs in decimetres from the domain south-west corner; c: class; s: subclass; bridge applies to some part of the line", roads=roads))

    st = []
    for w in waterways(DOMAIN):
        for p in shapely.get_parts(w["g"].intersection(BOX)):
            if p.geom_type == "LineString" and p.length > 1:
                st.append(dict(c=w["class"], p=ints(p.simplify(0.3)), **({"n": w["name"]} if w["name"] else {}), **({"tunnel": 1} if w["tunnel"] else {})))
    shed = json.loads((RAW / "work" / "watershed.json").read_text())["polygon"]
    ponds = [dict(c=r["class"], p=ints(shapely.LineString(q.exterior.coords)), **({"n": r["name"]} if r["name"] else {}))
             for r in features("water", DOMAIN) for q in shapely.get_parts(r["g"].intersection(BOX)) if q.geom_type == "Polygon" and r["class"] != "swimming_pool"]
    channel = [dict(stream=c["stream"], stations=[[v["s"], v["x"], v["y"], v["dem"], v["bed"], int(v["measured"]), int(v["tunnel"]), int(bool(v["building"]))] for v in c["stations"]])
               for c in json.loads((RAW / "work" / "main_channel.json").read_text())]
    dump("water.json", dict(note="lines run downstream; p as in roads.json", streams=st, areas=ponds, watershed=ints(shapely.LineString(shed)),
                            main_street_channel=dict(columns=["m along stream", "x", "y", "DEM z", "bed z used", "bed measured", "in mapped culvert", "building above"], runs=channel)))

    pl = []
    for r in features("place", BOX.bounds):
        cat = (r.get("categories") or {}).get("primary") or (r.get("basic_category"))
        if r["name"] and (r.get("confidence") or 0) >= 0.8:
            pl.append((round(r["confidence"], 2), r["name"], cat, *ints(shapely.LineString([r["g"].coords[0], (r["g"].x + 1, r["g"].y)]))[:2]))
    pl.sort(reverse=True)
    keep = ("historic", "museum", "church", "school", "courthouse", "park", "library", "town_hall", "landmark", "hospital", "fire", "police", "train", "monument", "cemetery", "college", "government")
    pl = [p for p in pl if p[2] and any(k in p[2] for k in keep)]
    dump("places.json", dict(note="[confidence, name, category, x dm, y dm], civic places and landmarks only", places=pl))


if __name__ == "__main__":
    main()
