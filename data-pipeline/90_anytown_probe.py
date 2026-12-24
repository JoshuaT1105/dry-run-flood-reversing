"""Any-town mode: fetch and decode one tile of each open source the browser
would use, and report layers, fields, sizes and real ground resolution."""
import gzip
import io
import json
import math
import sys
from collections import Counter

import mapbox_vector_tile as mvt
import numpy as np
import requests
from PIL import Image
from pmtiles.reader import Reader

from common import *

S = requests.Session()
S.verify = CA
S.headers["Origin"] = "https://example.org"
TERRARIUM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
EXTRAS = "https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com"


def tile(lon, lat, z):
    n = 2**z
    return int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)


def latest():
    t = S.get(f"{EXTRAS}/?list-type=2&delimiter=/&prefix=tiles/", timeout=60).text
    return sorted(p.split("/")[1] for p in t.split("<Prefix>") if p.startswith("tiles/2"))[-1]


def terrain(name, lon, lat):
    for z in (13, 14, 15):
        x, y = tile(lon, lat, z)
        r = S.get(TERRARIUM.format(z=z, x=x, y=y), timeout=60)
        if r.status_code != 200:
            print(f"  z{z} {r.status_code}")
            continue
        a = np.asarray(Image.open(io.BytesIO(r.content)).convert("RGB")).astype(float)
        h = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
        px = 40075016.686 * math.cos(math.radians(lat)) / 2**z / 256
        # Detail test: how much is lost by halving and doubling again. Near zero
        # means that the tile was only interpolated from something coarser.
        half = h.reshape(128, 2, 128, 2).mean((1, 3)).repeat(2, 0).repeat(2, 1)
        rough = np.abs(np.diff(h, 2, axis=1)).mean()
        print(f"  z{z}/{x}/{y} {a.shape[0]} px, {px:.2f} m/px, {len(r.content)} bytes, {h.min():.2f}..{h.max():.2f} m, "
              f"2nd-difference {rough:.3f} m, sources {r.headers.get('x-amz-meta-x-imagery-sources')}")


def main():
    lon, lat = -76.798, 39.267
    print("terrain tiles")
    for n, a, b in (("Ellicott City", lon, lat), ("Lisbon", -9.139, 38.713), ("Nairobi", -1.0 * -36.82, -1.286), ("Dhaka", 90.40, 23.72), ("Boulder", -105.28, 40.015)):
        print(" ", n)
        terrain(n, a, b)
    rel = latest()
    print("newest Overture tiles release:", rel)
    for theme in ("buildings", "transportation", "base"):
        url = f"{EXTRAS}/tiles/{rel}/{theme}.pmtiles"
        got = []

        def get(off, n):
            r = S.get(url, headers={"Range": f"bytes={off}-{off+n-1}"}, timeout=120)
            assert r.status_code == 206
            got.append(len(r.content))
            return r.content

        rd = Reader(get)
        h, meta = rd.header(), rd.metadata()
        print(f"\n{theme}: zoom {h['min_zoom']}-{h['max_zoom']}, type {h['tile_type']}, compression {h['tile_compression']}, attribution {meta.get('attribution')!r}")
        print("  metadata keys", [k for k in meta if k != "vector_layers"], "| layers", [(v["id"], v.get("minzoom"), v.get("maxzoom")) for v in meta.get("vector_layers", [])])
        for z in (h["max_zoom"], h["max_zoom"] - 1):
            x, y = tile(lon, lat, z)
            got.clear()
            raw = rd.get(z, x, y)
            if raw is None:
                print(f"  z{z}/{x}/{y} missing")
                continue
            data = gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw
            t = mvt.decode(data)
            print(f"  z{z}/{x}/{y}: {len(raw)} bytes stored, {len(data)} decoded, {len(got)} range requests, {sum(got)} bytes in all")
            for name, l in t.items():
                keys = Counter(k for f in l["features"] for k in f["properties"])
                print(f"    {name}: {len(l['features'])} features, extent {l['extent']}, {Counter(f['geometry']['type'] for f in l['features'])}")
                print("      fields", dict(keys.most_common(40)))
                if z == h["max_zoom"] and l["features"]:
                    print("      sample", json.dumps(l["features"][0]["properties"])[:500])


if __name__ == "__main__":
    main()
