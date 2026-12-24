"""Hydro-condition the lidar ground surface.

A bare-earth DEM still contains every road embankment, so streams look dammed
where they really pass through a culvert, under a bridge, or below a building.
Filling those pits would erase real storage and flood the wrong places, so:

1. Mapped tunnels. Each OpenStreetMap waterway segment tagged tunnel=yes/culvert
   (or level < 0) is opened from the channel bed at its upstream end to the bed
   at its downstream end (walking downhill at most 12 m from the mapped ends),
   along the mapped line, with a straight bed in between.
2. Covered channels. Where a mapped open waterway runs below a building, the
   same is done for the covered stretch: lidar cannot see the bed there.
3. Unmapped embankments. Every remaining depression at least 0.3 m deep and
   50 m3 in volume gets a least-cost breach path (least metres dug, 120 m
   search). It is opened if that path crosses a road or railway, if at least
   5 ha drains into a depression that does not look like a basin, or, whatever
   it looks like, if at least 50 ha does (a stream that size cannot just end;
   the search then reaches 300 m).
4. Everything else is kept: mapped ponds, unmapped basins, natural hollows.

All paths step through cell faces, never diagonally, because the finite-volume
solver can only move water through faces. Every opening and every kept
depression is returned in a log.
"""
import numpy as np
import shapely
from scipy import ndimage

from geo import features, waterways
from hydro import accumulate, cells_on_line, d8, least_cost_breach, loop_erase, priority_flood

SNAP = 12.0  # m, search radius for culvert ends
MIN_DEPTH, MIN_VOL = 0.3, 50.0
SEARCH = 120.0  # m, longest unmapped breach considered
STREAM_HA = 5.0
MAIN_HA, MAIN_SEARCH = 50.0, 300.0
BASIN_DEPTH, BASIN_VOL = 0.8, 200.0
BLOCK_HA, MIN_HA = 20.0, 0.5  # less than this never justifies a cut under a building, or any cut
MAX_CUT = 12.0  # m, never dig deeper than this for an unmapped breach
ROAD_CLASSES = {
    "motorway", "trunk", "primary", "secondary", "tertiary", "residential",
    "unclassified", "service", "unknown", "living_street", "standard_gauge",
}


def _low(z, i, j, k):
    """Lowest cell reachable from (i, j) by walking downhill (steps up of at most
    0.15 m) without going more than k cells away: from a culvert end that was
    mapped on the embankment slope, this finds the channel bed at its toe."""
    n, m = z.shape
    best, stack, seen = (i, j), [(i, j)], {(i, j)}
    while stack:
        a, b = stack.pop()
        if z[a, b] < z[best]:
            best = (a, b)
        for da, db in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            c = (a + da, b + db)
            if c in seen or not (0 <= c[0] < n and 0 <= c[1] < m):
                continue
            if (c[0] - i) ** 2 + (c[1] - j) ** 2 > (k + 0.5) ** 2 or not z[c] <= z[a, b] + 0.15:
                continue
            seen.add(c)
            stack.append(c)
    return best


def _dig(z, cells, za, zb):
    """Lower cells to a straight bed from za to zb (za >= zb). Returns the cut."""
    t = np.linspace(0, 1, len(cells))
    cut = np.zeros(len(cells))
    crest = -np.inf
    for q, (i, j) in enumerate(cells):
        bed = za + (min(zb, za) - za) * t[q]
        crest = max(crest, z[i, j])
        cut[q] = max(z[i, j] - bed, 0)
        z[i, j] = min(z[i, j], bed)
    return cut, crest


def condition(bounds, res, z, tr, tunnels=True, keep=None):
    """Condition z in place. With tunnels=False only step 3 runs, and
    depressions that touch the `keep` mask are left alone (used on the coarser
    grids, where the finer grid has already decided what is a real basin)."""
    roads = [r for r in features("segment", bounds) if r["class"] in ROAD_CLASSES or r["subtype"] == "rail"]
    rtree = shapely.STRtree([r["g"] for r in roads])
    blds = list(features("building", bounds))
    btree = shapely.STRtree([b["g"] for b in blds])
    ponds = [r for r in features("water", bounds) if r["g"].geom_type.endswith("Polygon") and r["class"] in ("pond", "basin", "water", "reservoir", "lake")]
    ptree = shapely.STRtree([p["g"] for p in ponds])
    n, m = z.shape
    log = dict(openings=[], kept=[])

    def describe(cells):
        line = shapely.LineString([tr * (j + 0.5, i + 0.5) for i, j in cells]) if len(cells) > 1 else shapely.Point(tr * (cells[0][1] + 0.5, cells[0][0] + 0.5))
        near = [roads[k] for k in rtree.query(line, predicate="intersects")]
        nm = sorted({(r["name"] or f"unnamed {r['class'] or r['subtype']}") for r in near})
        b = [blds[k] for k in btree.query(line, predicate="intersects")]
        return line, near, nm, b

    # 1 and 2. mapped tunnels, and open waterways where they pass below buildings
    jobs = []
    for w in waterways(bounds) if tunnels else []:
        if w["tunnel"]:
            jobs.append((w, "mapped tunnel"))
            continue
        hit = [blds[k]["g"] for k in btree.query(w["g"], predicate="intersects")]
        if not hit:
            continue
        under = w["g"].intersection(shapely.union_all(hit).buffer(1.5))
        under = shapely.line_merge(under) if under.geom_type == "MultiLineString" else under
        for p in shapely.get_parts(under):
            if p.geom_type == "LineString" and p.length >= 3:
                if w["g"].project(shapely.Point(p.coords[0])) > w["g"].project(shapely.Point(p.coords[-1])):
                    p = p.reverse()
                jobs.append((dict(w, g=p), "channel under building"))
    for w, kind in jobs:
        xy = list(w["g"].coords)
        cells = cells_on_line(xy, tr)
        cells = [c for c in cells if 0 <= c[0] < n and 0 <= c[1] < m]
        if len(cells) < 1 or not shapely.box(*bounds).contains(w["g"]):
            continue
        k = max(int(round(SNAP / res)), 1)
        a, b = _low(z, *cells[0], k), _low(z, *cells[-1], k)
        za, zb = z[a], z[b]
        flipped = bool(zb > za + 0.3)
        if flipped:
            cells, a, b, za, zb = cells[::-1], b, a, zb, za
        ctr = lambda c: tr * (c[1] + 0.5, c[0] + 0.5)
        cells = loop_erase(cells_on_line([ctr(a), *[ctr(c) for c in cells], ctr(b)], tr))
        cut, crest = _dig(z, cells, za, zb)
        line, near, names, bl = describe(cells)
        src = [s.get("record_id") for s in (w["sources"] or [])]
        log["openings"].append(
            dict(kind=kind, stream=w["name"], osm=src[0] if src else None, crosses=names,
                 under_buildings=[x["id"] for x in bl], length_m=round(w["g"].length, 1),
                 inlet=[round(v, 1) for v in ctr(a)], outlet=[round(v, 1) for v in ctr(b)],
                 z_in=round(float(za), 2), z_out=round(float(min(za, zb)), 2), crest=round(float(crest), 2),
                 max_cut_m=round(float(cut.max()), 2), dug_m3=round(float(cut.sum()) * res * res, 1),
                 reversed_line=flipped, cells=[[int(i), int(j)] for i, j in cells]))

    # 3. unmapped embankments, a few passes because one breach can feed another
    seen = set()
    for _ in range(6):
        f = priority_flood(z, 0.0, True)
        dep = np.nan_to_num(f - z)
        lab, nl = ndimage.label(dep > 0.01)
        if not nl:
            break
        idx = np.arange(1, nl + 1)
        vol = ndimage.sum(dep, lab, idx) * res * res
        dmax = ndimage.maximum(dep, lab, idx)
        acc = accumulate(d8(priority_flood(z, 1e-5)))
        amax = ndimage.maximum(acc, lab, idx) * res * res / 1e4
        work = [q for q in idx if vol[q - 1] >= MIN_VOL and dmax[q - 1] >= MIN_DEPTH]
        slices = ndimage.find_objects(lab)
        changed = 0
        for q in work:
            s = slices[q - 1]
            sub = np.where(lab[s] == q, z[s], np.inf)
            p = np.unravel_index(np.argmin(sub), sub.shape)
            pit = (s[0].start + int(p[0]), s[1].start + int(p[1]))
            if pit in seen:
                continue
            seen.add(pit)
            x, y = tr * (pit[1] + 0.5, pit[0] + 0.5)
            pts = np.argwhere(lab[s] == q)
            hull = shapely.MultiPoint([tr * (s[1].start + b + 0.5, s[0].start + a + 0.5) for a, b in pts[:: max(len(pts) // 400, 1)]]).convex_hull
            pond = [ponds[k] for k in ptree.query(hull, predicate="intersects")]
            rec = dict(pit=[round(x, 1), round(y, 1)], z_pit=round(float(z[pit]), 2), spill=round(float(f[pit]), 2),
                       depth_m=round(float(dmax[q - 1]), 2), volume_m3=round(float(vol[q - 1])),
                       area_m2=int((lab[s] == q).sum() * res * res), drains_ha=round(float(amax[q - 1]), 1))
            main = amax[q - 1] >= MAIN_HA
            path = least_cost_breach(z, pit[0], pit[1], int((MAIN_SEARCH if main else SEARCH) / res), True)
            why = None
            if pond and not main:
                why = "mapped pond or basin"
                rec["name"] = pond[0]["name"]
            elif not path:
                why = f"no lower ground within {MAIN_SEARCH if main else SEARCH:.0f} m"
            else:
                line, near, names, bl = describe(path)
                cutmax = max(z[c] for c in path) - z[pit]
                basin = rec["depth_m"] >= BASIN_DEPTH and rec["volume_m3"] >= BASIN_VOL
                if bl and amax[q - 1] < BLOCK_HA:
                    why = "the only way out would be under a building"
                elif amax[q - 1] < MIN_HA:
                    why = "small roadside hollow"
                elif cutmax > MAX_CUT:
                    why = "breach would be deeper than 12 m"
                elif not near and amax[q - 1] < STREAM_HA:
                    why = "hollow or basin off the stream network"
                elif not near and basin and not main:
                    why = "looks like an unmapped detention basin"
            if keep is not None and not main and keep[s][lab[s] == q].any():
                why = "kept on the 2 m grid"
            if why:
                log["kept"].append(dict(rec, why=why))
                continue
            zo = z[path[-1]]
            cut, crest = _dig(z, path, float(z[pit]), float(zo) if not np.isnan(zo) else float(z[pit]) - 0.01)
            changed += 1
            log["openings"].append(
                dict(kind="unmapped, inferred" if near else "unmapped, on stream", stream=None, osm=None, crosses=names,
                     under_buildings=[b["id"] for b in bl], length_m=round(line.length, 1),
                     inlet=rec["pit"], outlet=[round(v, 1) for v in tr * (path[-1][1] + 0.5, path[-1][0] + 0.5)],
                     z_in=rec["z_pit"], z_out=round(float(zo), 2), crest=round(float(crest), 2),
                     max_cut_m=round(float(cut.max()), 2), dug_m3=round(float(cut.sum()) * res * res, 1),
                     released_m3=rec["volume_m3"], drains_ha=rec["drains_ha"], cells=[[int(i), int(j)] for i, j in path]))
        if not changed:
            break
    return z, log
