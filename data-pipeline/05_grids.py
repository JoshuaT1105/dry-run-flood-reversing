"""Step 5. Model-ready grids at 2, 4 and 8 m, the openings list, and the
manifest. Row 0 is the northern edge, column 0 the western edge."""
import gzip
import json

import numpy as np
import rasterio
import shapely
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject
from scipy import ndimage

from common import *
from condition import condition
from geo import block_mean, features, load_dem, to_lonlat, waterways
from hydro import DI, DJ, cells_on_line, loop_erase, priority_flood

WX, WY = 341000, 4351200  # origin of the wide 2 m grid from step 3
STREAM_M2 = 30000  # drainage area at which a flow path counts as a stream
BLOCK_HA = 20  # buildings never block a stream draining more than this

# --- surface classes ---------------------------------------------------------
# Manning n for flow deep enough to matter, and for thin overland sheets, plus
# constant infiltration capacity (mm/h) and the share of the cell that is paved.
# Sources are listed in the manifest under "lookup_sources".
SOIL = dict(low=2.5, mid=4.0, high=5.5)  # mm/h, see lookup_sources.infiltration
SURFACES = {
    # code: (name, n_deep, n_sheet, infiltration mm/h, impervious share)
    0: ("no data", 0.05, 0.05, 0.0, 0.0),
    1: ("open water", 0.030, 0.030, 0.0, 1.0),
    2: ("building", 0.020, 0.011, 0.0, 1.0),
    3: ("road", 0.016, 0.011, 0.0, 1.0),
    4: ("parking and paved lots", 0.016, 0.011, 0.0, 1.0),
    5: ("built-up, mixed yards and paving", 0.050, 0.050, 0.5 * SOIL["mid"], 0.5),
    6: ("grass and lawn", 0.035, 0.150, SOIL["mid"], 0.0),
    7: ("crop and pasture", 0.040, 0.170, SOIL["mid"], 0.0),
    8: ("woodland", 0.120, 0.400, SOIL["high"], 0.0),
    9: ("shrub", 0.080, 0.240, SOIL["mid"], 0.0),
    10: ("bare ground", 0.030, 0.050, SOIL["low"], 0.0),
    11: ("wetland", 0.070, 0.240, 0.6, 0.0),
    12: ("railway ballast", 0.035, 0.050, SOIL["low"], 0.0),
    13: ("stream channel", 0.045, 0.045, 0.0, 0.0),
}
# Full paved widths (m) assumed where the source gives none; carriageways of
# divided roads are mapped separately, so these are per mapped line.
WIDTH = dict(motorway=11.0, trunk=11.0, primary=11.0, secondary=9.0, tertiary=8.0, residential=7.5, unclassified=7.0,
             unknown=5.0, living_street=6.0, service=5.0, track=3.0, footway=1.8, path=1.8, steps=1.8, cycleway=2.5, pedestrian=4.0)
SUBWIDTH = dict(link=6.0, driveway=3.5, parking_aisle=6.0, alley=4.0)
ROAD_CODE = dict(motorway=1, trunk=1, primary=2, secondary=3, tertiary=4, residential=5, unclassified=5, living_street=5,
                 service=6, unknown=6, track=7, footway=8, path=8, steps=8, cycleway=8, pedestrian=8)


def frac(geoms, res, tr1, shape1, sub=1):
    """Share of each cell covered, from a 1 m rasterisation."""
    if not geoms:
        return np.zeros((shape1[0] // res, shape1[1] // res), "f4")
    a = rasterize(geoms, shape1, transform=tr1, dtype="u1", all_touched=False)
    return a.reshape(shape1[0] // res, res, shape1[1] // res, res).mean((1, 3), dtype="f4")


def majority_id(ids1, res):
    """Building id covering most of each cell, 0 where under half is built."""
    n, m = ids1.shape[0] // res, ids1.shape[1] // res
    b = ids1.reshape(n, res, m, res).transpose(0, 2, 1, 3).reshape(n * m, res * res)
    out = np.zeros(n * m, "u2")
    for k in np.flatnonzero((b > 0).mean(1) >= 0.5):
        v, c = np.unique(b[k][b[k] > 0], return_counts=True)
        out[k] = v[np.argmax(c)]
    return out.reshape(n, m)


def coarse_paths(zc2, d2, acc2, wide_open, res, zraw):
    """Bed elevation to enforce per coarse cell: the lowest conditioned 2 m bed on
    a stream or opening inside it, kept connected through cell faces."""
    k = res // 2
    bed = np.full(zraw.shape, np.inf)
    s = acc2 * 4 >= STREAM_M2
    for o in wide_open:
        for i, j in o:
            if 0 <= i < s.shape[0] and 0 <= j < s.shape[1]:
                s[i, j] = True
    ii, jj = np.nonzero(s)
    np.minimum.at(bed, (ii // k, jj // k), zc2[ii, jj])
    corners = []
    steps = [(i, j, i + DI[q], j + DJ[q]) for i, j in zip(ii, jj) if (q := d2[i, j]) >= 0]
    for o in wide_open:
        steps += [(a[0], a[1], b[0], b[1]) for a, b in zip(o[:-1], o[1:])]
    n, m = zraw.shape
    for i, j, a, b in steps:
        P, Q = (i // k, j // k), (a // k, b // k)
        if P[0] != Q[0] and P[1] != Q[1] and max(P[0], Q[0]) < n and max(P[1], Q[1]) < m and min(*P, *Q) >= 0:
            c1, c2 = (P[0], Q[1]), (Q[0], P[1])
            if min(bed[c1], bed[c2]) < np.inf:
                continue
            c = c1 if zraw[c1] < zraw[c2] else c2
            corners.append((c, max(bed[P], bed[Q])))
    for c, v in corners:
        if np.isfinite(v):
            bed[c] = min(bed[c], v)
    return bed


def save(path, a, gz=True):
    """Little-endian bytes, gzip-compressed. The .gzb ending keeps web servers
    from adding a Content-Encoding header and decompressing on their own."""
    raw = np.ascontiguousarray(a).astype(a.dtype.newbyteorder("<")).tobytes()
    if gz:
        path = path.with_name(path.name.replace(".bin", ".gzb"))
        with open(path, "wb") as f, gzip.GzipFile(filename="", mode="wb", fileobj=f, mtime=0, compresslevel=9) as g:
            g.write(raw)
    else:
        path.write_bytes(raw)
    return dict(file=str(path.relative_to(OUT)), dtype=str(a.dtype), shape=list(a.shape), bytes=path.stat().st_size, raw_bytes=len(raw), gzip=gz)


def main():
    x0, y0, x1, y1 = DOMAIN
    H1 = (y1 - y0, x1 - x0)
    tr1 = from_origin(x0, y1, 1, 1)
    w = np.load(RAW / "work" / "wide2m.npz")
    oi, oj = (WY - y1) // 2, (x0 - WX) // 2
    win = (slice(oi, oi + H1[0] // 2), slice(oj, oj + H1[1] // 2))
    zc2, d2, acc2, shed2 = (w[k][win] for k in ("zc", "d", "acc", "w"))
    zc2 = zc2.astype("f8")
    log = json.loads((RAW / "work" / "wide_openings.json").read_text())
    shed = json.loads((RAW / "work" / "watershed.json").read_text())
    dem1, _ = load_dem(DOMAIN, 1)
    miss = np.isnan(dem1)
    if miss.any():  # none expected; nearest neighbour if a tile has holes
        dem1 = dem1[tuple(ndimage.distance_transform_edt(miss, return_distances=False, return_indices=True))]

    # openings inside the domain, in domain cells of the 2 m grid
    box = shapely.box(*DOMAIN)
    ops = []
    for o in log["openings"]:
        cells = [(i - oi, j - oj) for i, j in o["cells"]]
        cells = [c for c in cells if 0 <= c[0] < zc2.shape[0] and 0 <= c[1] < zc2.shape[1]]
        if cells and box.contains(shapely.Point(o["inlet"])):
            ops.append(dict(o, cells=cells))
    main_ch = json.loads((RAW / "work" / "main_channel.json").read_text())

    for ch in main_ch:  # stretches of open stream that the DEM covers over
        run = []
        for st in ch["stations"] + [None]:
            if st and not st["tunnel"] and st["hidden"]:
                run.append(st)
                continue
            if len(run) >= 4:
                cells = loop_erase(cells_on_line([(v["x"], v["y"]) for v in run], from_origin(x0, y1, 2, 2)))
                ops.append(dict(kind="stream bed from lidar returns", stream=ch["stream"], osm=None, crosses=[], under_buildings=sorted({v["building"] for v in run if v["building"]}),
                                length_m=float(len(run)), inlet=[run[0]["x"], run[0]["y"]], outlet=[run[-1]["x"], run[-1]["y"]], z_in=run[0]["bed"], z_out=run[-1]["bed"],
                                crest=max(v["dem"] for v in run), max_cut_m=round(max(v["dem"] - v["bed"] for v in run), 2), reversed_line=False, cells=cells))
            run = []

    # --- vector layers -------------------------------------------------------
    blds = json.loads((RAW / "work" / "buildings.json").read_text())["rows"]
    stood = [b for b in blds if b["status"] != "not there in Dec 2018"]
    ids1 = rasterize([(shapely.from_wkt(b["wkt"]), k + 1) for k, b in enumerate(stood)], H1, transform=tr1, dtype="i4")
    roads = [r for r in features("segment", DOMAIN) if r["subtype"] == "road"]
    rails = [r["g"].buffer(2.5, cap_style="flat") for r in features("segment", DOMAIN) if r["subtype"] == "rail" and r["class"] != "unknown"]
    tunnel_road = lambda r: any("is_tunnel" in f["values"] for f in (r["road_flags"] or []))
    rpoly = []
    for r in roads:
        width = SUBWIDTH.get(r["subclass"]) or WIDTH.get(r["class"], 5.0)
        if not tunnel_road(r):
            rpoly.append((r["g"].buffer(width / 2, cap_style="flat"), ROAD_CODE.get(r["class"], 6)))
    rpoly.sort(key=lambda t: -t[1])  # bigger roads painted last
    road1 = rasterize(rpoly, H1, transform=tr1, dtype="u1")
    parking = [r["g"] for r in features("infrastructure", DOMAIN) if r["class"] == "parking" and "Polygon" in r["g"].geom_type]
    water = [r["g"] for r in features("water", DOMAIN) if "Polygon" in r["g"].geom_type and r["class"] not in ("swimming_pool", "basin")
             and r["name"] != "Quaker Mill Flood Mitigation Pond"]
    river = [r["g"] for r in features("water", DOMAIN) if r["name"] == "Patapsco River" and "Polygon" in r["g"].geom_type]
    aisles = [r["g"].buffer(8.5) for r in roads if r["subclass"] == "parking_aisle"]  # aisle plus a row of stalls each side
    lines = [r["g"].buffer(1.5) for r in waterways(DOMAIN) if not r["tunnel"] and r["class"] in ("stream", "river", "canal")]
    grass, crop, shops = [], [], []
    for r in features("land_use", DOMAIN):
        if "Polygon" not in r["g"].geom_type:
            continue
        if r["class"] in ("grass", "park", "recreation_ground", "pitch", "golf_course", "village_green", "garden", "cemetery", "playground", "fairway", "green", "tee"):
            grass.append(r["g"])
        elif r["class"] in ("meadow", "farmland", "orchard", "vineyard"):
            crop.append(r["g"])
        elif r["class"] in ("retail", "commercial", "industrial"):
            shops.append(r["g"])

    # --- canopy from the point cloud (December, leaves off) ------------------
    L = np.load(RAW / "work" / "lidar_domain.npz")
    top = np.where(np.isfinite(L["top"]), L["top"].astype("f8") - dem1, 0)
    near_b = ndimage.binary_dilation(ids1 > 0, iterations=2)
    top[near_b | (top < 2.5) | (top > 60)] = 0
    canopy2 = np.minimum(np.nan_to_num(ndimage.median_filter(top.reshape(H1[0] // 2, 2, H1[1] // 2, 2).max((1, 3)), 3)), 51)
    # Woodland = canopy at least about 12 m across; lone yard trees stay lawn.
    disk = np.hypot(*np.mgrid[-3:4, -3:4]) <= 3
    closed = ndimage.binary_closing(np.pad(canopy2 > 0, 4), disk)[4:-4, 4:-4]
    wood2 = ndimage.binary_opening(closed, disk)

    wc = np.zeros((H1[0] // 2, H1[1] // 2), "u1")
    with rasterio.open(RAW / "worldcover" / WORLDCOVER.rsplit("/", 1)[1]) as d:
        reproject(rasterio.band(d, 1), wc, dst_transform=from_origin(x0, y1, 2, 2), dst_crs=f"EPSG:{EPSG}", resampling=Resampling.nearest)

    # 2 m surface class; coarser grids take the most common class per cell
    ras2 = lambda g: rasterize(g, wc.shape, transform=from_origin(x0, y1, 2, 2), dtype="u1") > 0 if g else np.zeros(wc.shape, bool)
    sfc = np.full(wc.shape, 6, "u1")
    for code, cls in ((20, 9), (30, 6), (40, 7), (50, 5), (60, 10), (80, 6), (90, 11), (10, 6)):
        sfc[wc == code] = cls
    sfc[ras2(crop)] = 7
    sfc[ras2(grass)] = 6
    sfc[wood2] = 8
    sfc[ras2(lines) & (acc2 * 4 >= STREAM_M2 / 3)] = 13
    sfc[(acc2 * 4 >= 200000)] = 13
    f2 = lambda a, t: a.reshape(H1[0] // 2, 2, H1[1] // 2, 2).mean((1, 3)) >= t
    sfc[ras2(shops) & (wc == 50) & ~wood2] = 4
    sfc[ras2(aisles) & ~wood2] = 4
    sfc[ras2(parking)] = 4
    sfc[f2(road1 == 8, 0.75)] = 4
    sfc[f2((road1 > 0) & (road1 < 7), 0.5)] = 3
    sfc[ras2(rails)] = 12
    sfc[ras2(water)] = 1
    bid2 = majority_id(ids1, 2)

    manifest = dict(
        name="Ellicott City, Maryland: Tiber-Hudson watershed",
        made_by="data-pipeline/05_grids.py", crs=f"EPSG:{EPSG}", vertical="NAVD88 metres (GEOID12B)",
        domain=dict(xmin=x0, ymin=y0, xmax=x1, ymax=y1, width_m=H1[1], height_m=H1[0],
                    corners_lonlat={k: [round(v, 6) for v in to_lonlat(*c)] for k, c in
                                    dict(sw=(x0, y0), se=(x1, y0), ne=(x1, y1), nw=(x0, y1)).items()}),
        order="gzip-compressed little-endian arrays, row-major, row 0 = north, column 0 = west; cell (r, c) centre is x = xmin + (c + 0.5) * res, y = ymax - (r + 0.5) * res",
        state="ground surveyed 3 and 7 December 2018; buildings as they stood then",
        surfaces={str(k): dict(name=v[0], n_deep=v[1], n_sheet=v[2], infiltration_mm_h=round(v[3], 2), impervious=v[4]) for k, v in SURFACES.items()},
        road_codes={"0": "none", "1": "motorway or trunk", "2": "primary", "3": "secondary", "4": "tertiary", "5": "residential", "6": "service, driveway, other", "7": "track", "8": "path, footway, steps"},
        water_codes={"0": "dry", "1": "Patapsco River", "2": "pond or lake", "3": "stream channel"},
        passage_codes={"0": "none", "1": "culvert, bridge or breach: ground carved to the channel bed", "2": "same, and a building stands over it: treat as open to flow although building > 0"},
        assumed_road_widths_m=dict(WIDTH, **SUBWIDTH),
        watershed=shed, grids={}, kept_storage=[], sources=json.loads((HERE / "sources.json").read_text()) if (HERE / "sources.json").exists() else None,
    )

    openings = []
    for q, o in enumerate(ops):
        openings.append({k: v for k, v in o.items() if k not in ("cells", "under_buildings")} | dict(id=q, cells={}, raw_z={}))
    bybld = {b["overture"]: k + 1 for k, b in enumerate(stood) if b["overture"]}
    for q, o in enumerate(ops):
        openings[q]["buildings_above"] = [bybld[i] for i in o["under_buildings"] if i in bybld]

    kept = [k for k in log["kept"] if box.contains(shapely.Point(k["pit"]))]
    f2full = priority_flood(zc2, 0.0, True)
    dep2 = np.nan_to_num(f2full - zc2)
    lab2, _ = ndimage.label(dep2 > 0.01)
    keep_ids = {lab2[int((y1 - k["pit"][1]) / 2), int((k["pit"][0] - x0) / 2)] for k in kept} - {0}
    keep2 = np.isin(lab2, list(keep_ids))
    inshed = lambda p: bool(shed2[min(max(int((y1 - p[1]) / 2), 0), shed2.shape[0] - 1), min(max(int((p[0] - x0) / 2), 0), shed2.shape[1] - 1)])
    manifest["kept_storage"] = [dict({a: b for a, b in k.items()}, in_watershed=inshed(k["pit"])) for k in sorted(kept, key=lambda k: -k["volume_m3"]) if k["volume_m3"] >= 300]

    zmin = float(np.floor(zc2.min() - 1))
    step = float(np.ceil((np.nanmax(dem1) + 1 - zmin) / 65000 * 2000) / 2000)  # 0.5 mm multiples
    for res in (2, 4, 8):
        k = res // 2
        tr = from_origin(x0, y1, res, res)
        zraw = block_mean(dem1, res)
        n, m = zraw.shape
        if res == 2:
            z = zc2.copy()
            extra = dict(openings=[], kept=[])
        else:
            bed = coarse_paths(zc2, d2, acc2, [o["cells"] for o in ops], res, zraw)
            z = np.minimum(zraw, bed)
            keep = keep2.reshape(n, k, m, k).any((1, 3))
            z, extra = condition(DOMAIN, res, z, tr, tunnels=False, keep=keep)
        # residual ponding on the finished surface, for the record
        fz = priority_flood(z, 0.0, True)
        dep = fz - z
        accm = acc2.reshape(n, k, m, k).max((1, 3)) * 4 / 1e4  # ha

        bid = bid2 if res == 2 else majority_id(ids1, res)
        s = sfc if res == 2 else None
        if s is None:
            blk = sfc.reshape(n, k, m, k)
            cnt = np.stack([(blk == c).sum((1, 3)) for c in range(14)])
            cnt[13] *= 4  # keep thin channels
            cnt[3] *= 2  # and roads
            s = cnt.argmax(0).astype("u1")
        s = s.copy()
        s[bid > 0] = 2
        road = np.zeros((n, m), "u1")
        for code in range(8, 0, -1):
            road[(road1 == code).reshape(n, res, m, res).mean((1, 3)) >= (0.5 if code < 7 else 0.6)] = code
        rv = frac([(g, 1) for g in river], res, tr1, H1) >= 0.5
        pw = frac([(g, 1) for g in water], res, tr1, H1) >= 0.5
        wat = np.where(rv, 1, np.where(pw, 2, np.where((accm >= 20) & ~rv, 3, 0))).astype("u1")

        pas = np.zeros((n, m), "u1")
        cut = zraw - z
        for q, o in enumerate(ops):
            walk = []
            for i, j in o["cells"]:
                c = (i // k, j // k)
                if walk and walk[-1][0] != c[0] and walk[-1][1] != c[1]:
                    a, b = (walk[-1][0], c[1]), (c[0], walk[-1][1])
                    walk.append(a if z[a] <= z[b] else b)
                walk.append(c)
            chain = loop_erase(walk)
            side = sorted(set(walk) - set(chain))
            for c in walk:
                pas[c] = 1
            for key, cc in (("cells", chain), ("side", side)):
                openings[q].setdefault(key, {})[str(res)] = [int(c[0] * m + c[1]) for c in cc]
            openings[q]["raw_z"][str(res)] = [round(float(zraw[c]), 2) for c in chain + side]
            if o["kind"] == "stream bed from lidar returns":  # the bed is about 4 m wide
                for c in walk:
                    sl = (slice(c[0] - 1, c[0] + 2), slice(c[1] - 1, c[1] + 2))
                    pas[sl] = np.where(cut[sl] > 1, 1, pas[sl])
        on_main = accm >= BLOCK_HA
        pas[on_main & (bid > 0)] = 1
        # a stream that steps diagonally past a building corner still needs an open face
        for i, j in np.argwhere(acc2 * 4 >= BLOCK_HA * 1e4):
            q = d2[i, j]
            if q < 0:
                continue
            P, Q = (i // k, j // k), ((i + DI[q]) // k, (j + DJ[q]) // k)
            if P[0] != Q[0] and P[1] != Q[1] and max(Q) < max(n, m) and min(Q) >= 0 and Q[0] < n and Q[1] < m:
                c1, c2 = (P[0], Q[1]), (Q[0], P[1])
                lip = max(z[P], z[Q]) + 0.15
                if not any(z[c] <= lip and (not bid[c] or pas[c]) for c in (c1, c2)):
                    pas[c1 if z[c1] <= z[c2] else c2] = 1
        pas[(pas > 0) & (bid > 0)] = 2

        shed_c = shed2.reshape(n, k, m, k).mean((1, 3)) >= 0.5
        canopy = canopy2 if res == 2 else canopy2.reshape(n, k, m, k).mean((1, 3))
        nd = np.array([SURFACES[c][1] for c in range(14)], "f4")[s]
        inf = np.array([SURFACES[c][3] for c in range(14)], "f4")[s]
        inf[shed_c & (pas == 1) & (s != 1)] = np.minimum(inf[shed_c & (pas == 1) & (s != 1)], SOIL["mid"])

        d = OUT / f"{res}m"
        d.mkdir(parents=True, exist_ok=True)
        for old in d.iterdir():
            old.unlink()
        gz = True
        zq = np.round((z - zmin) / step)
        assert zq.min() >= 0 and zq.max() <= 65535
        L_ = {}
        L_["z"] = dict(save(d / "z.f32.bin", z.astype("f4"), gz), unit="m", web=False)
        L_["z16"] = dict(save(d / "z.u16.bin", zq.astype("u2"), gz), unit="m", decode=dict(scale=step, offset=zmin), web=True)
        L_["building"] = dict(save(d / "building.u16.bin", bid.astype("u2"), gz), meaning="0 = none, else 1-based index into buildings.json", web=True)
        L_["surface"] = dict(save(d / "surface.u8.bin", s, gz), meaning="see surfaces", web=True)
        L_["road"] = dict(save(d / "road.u8.bin", road, gz), meaning="see road_codes", web=False)
        L_["water"] = dict(save(d / "water.u8.bin", wat, gz), meaning="see water_codes", web=False)
        L_["passage"] = dict(save(d / "passage.u8.bin", pas, gz), meaning="see passage_codes", web=True)
        L_["watershed"] = dict(save(d / "watershed.u8.bin", shed_c.astype("u1"), gz), meaning="1 inside", web=False)
        L_["canopy"] = dict(save(d / "canopy.u8.bin", np.round(canopy * 5).astype("u1"), gz), unit="m", decode=dict(scale=0.2, offset=0), web=True)
        L_["manning"] = dict(save(d / "manning.f32.bin", nd, True), meaning="n_deep of the surface class", web=False)
        L_["infiltration"] = dict(save(d / "infiltration.f32.bin", inf, True), unit="mm/h", web=False)
        resid = [dict(v, res=res) for v in extra["openings"]]
        for v in resid:
            v.pop("cells")
        manifest["grids"][str(res)] = dict(
            res=res, rows=n, cols=m, layers=L_, z_min=round(float(z.min()), 2), z_max=round(float(z.max()), 2),
            building_cells=int((bid > 0).sum()), watershed_km2=round(float(shed_c.sum()) * res * res / 1e6, 3),
            passage_cells=int((pas > 0).sum()), passage_under_buildings=int((pas == 2).sum()),
            cells_lowered_over_10cm=int((cut > 0.1).sum()), extra_breaches=len(resid),
            ponding_left_m3=round(float(dep[shed_c].sum()) * res * res), web_bytes=sum(v["bytes"] for v in L_.values() if v["web"]), web_raw_bytes=sum(v["raw_bytes"] for v in L_.values() if v["web"]))
        np.savez_compressed(RAW / "work" / f"grid{res}.npz", z=z, zraw=zraw, bid=bid, s=s, road=road, wat=wat, pas=pas, shed=shed_c, canopy=canopy, acc=accm, dep=dep)
        (RAW / "work" / f"extra{res}.json").write_text(json.dumps(resid, indent=1))
        g = manifest["grids"][str(res)]
        print(res, {a: b for a, b in g.items() if a != "layers"})
        print("   surface share in watershed:", {SURFACES[c][0]: round(float((s[shed_c] == c).mean()), 3) for c in range(14) if (s[shed_c] == c).any()})

    for o in openings:
        o["in_watershed"] = inshed(o["inlet"])
    (OUT / "openings.json").write_text(json.dumps(dict(
        note="Every place where the lidar ground was lowered to let water through. cells are row*cols+col indices per grid, ordered from inlet to outlet, side holds any other cells lowered; raw_z is the untouched ground of cells then side, so an opening can be closed again or replaced by a capacity-limited culvert.",
        openings=openings,
        only_on_one_grid=[dict(v) for r in (4, 8) for v in json.loads((RAW / "work" / f"extra{r}.json").read_text())]), separators=(",", ":")))
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=1))


if __name__ == "__main__":
    main()
