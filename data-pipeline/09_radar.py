"""Step 9. Where and when the rain fell, from raw weather radar.

Reads every volume scan of the Sterling, Virginia radar (KLWX, 67 km away) that covers the two
storms, from the public NEXRAD Level II archive, and turns the lowest beam's reflectivity into rain
rates over the watershed with the tropical relation Z = 250 R^1.2, capped at 53 dBZ (hail).

Radar gets the pattern and timing right but not the amount, so nothing here is used as an amount:
step 10 rescales it to the rain gauge. Output: out/radar.json, rain rate on a 500 m grid per scan."""
import json
import re
import sys
import urllib.request
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from functools import partial
from datetime import datetime, timedelta, timezone
from io import BytesIO

import numpy as np
from metpy.io import Level2File
from pyproj import Geod, Transformer

from common import OUT, RAW

BUCKET = "https://unidata-nexrad-level2.s3.amazonaws.com"
X0, Y0, W, H, STEP = 341824, 4344712, 4096, 6144, 512
WINDOWS = {"2016": (datetime(2016, 7, 30, 22, 30), datetime(2016, 7, 31, 1, 50)),
           "2018": (datetime(2018, 5, 27, 19, 0), datetime(2018, 5, 27, 22, 30))}
EPOCH = datetime(1970, 1, 1)


def listing(day):
    url = f"{BUCKET}/?list-type=2&prefix={day:%Y/%m/%d}/KLWX/"
    text = urllib.request.urlopen(url, timeout=60).read().decode()
    return [k for k in re.findall(r"<Key>([^<]+)</Key>", text) if not k.endswith("_MDM")]


def fetch(key):
    path = RAW / "radar" / key.rsplit("/", 1)[1]
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(urllib.request.urlopen(f"{BUCKET}/{key}", timeout=120).read())
    return path


def scans(path, pts):
    """Yields (time, reflectivity at each point) for every lowest-angle sweep in a volume."""
    f = Level2File(BytesIO(path.read_bytes()) if not path.name.endswith(".gz") else str(path))
    lat0, lon0 = f.sweeps[0][0][1].lat, f.sweeps[0][0][1].lon
    az, _, dist = Geod(ellps="WGS84").inv(np.full(len(pts), lon0), np.full(len(pts), lat0), pts[:, 0], pts[:, 1])
    az %= 360
    for sweep in f.sweeps:
        el = np.median([ray[0].el_angle for ray in sweep])
        if el > 0.7 or b"REF" not in sweep[0][4]:
            continue
        ang = np.array([ray[0].az_angle for ray in sweep])
        hdr = sweep[0][4][b"REF"][0]
        if len(sweep[0][4][b"REF"][1]) < 300:
            continue
        ref = np.array([ray[4][b"REF"][1] for ray in sweep], dtype="f8")
        order = np.argsort(ang)
        ang, ref = ang[order], np.nan_to_num(ref[order], nan=-20.0)
        g = (dist / 1000 - hdr.first_gate) / hdr.gate_width
        g0 = np.floor(g).astype(int)
        k = np.searchsorted(ang, az) % len(ang)
        k0 = (k - 1) % len(ang)
        span = (ang[k] - ang[k0]) % 360
        wa = np.where(span > 0, ((az - ang[k0]) % 360) / np.maximum(span, 1e-6), 0)
        lin = lambda a, b: 10 ** (ref[a, b] / 10)  # interpolate in Z, not dBZ
        wg = g - g0
        z = (1 - wa) * ((1 - wg) * lin(k0, g0) + wg * lin(k0, g0 + 1)) + wa * ((1 - wg) * lin(k, g0) + wg * lin(k, g0 + 1))
        mid = sweep[len(sweep) // 2][0]
        t = EPOCH + timedelta(days=int(mid.date) - 1, milliseconds=int(mid.time_ms))
        yield t, 10 * np.log10(z), dist


def rates(path, pts):
    found = []
    for t, dbz, _ in scans(path, pts):
        rate = (10 ** (np.minimum(dbz, 53) / 10) / 250) ** (1 / 1.2)
        rate[dbz < 15] = 0
        found.append((t, rate))
    return found


def main():
    xs = np.arange(STEP / 2, W, STEP)
    ys = np.arange(STEP / 2, H, STEP)
    to_ll = Transformer.from_crs(26918, 4326, always_xy=True)
    gx, gy = np.meshgrid(xs, ys)
    lon, lat = to_ll.transform(gx.ravel() + X0, gy.ravel() + Y0)
    pts = np.c_[lon, lat]
    pts = np.vstack([pts, [-76.80444, 39.27333]])  # last point: the rain gauge
    out = {"note": "rate: mm/h by scan, on a grid of 512 m cells; row 0 = south, column 0 = west; gauge: rate at the rain gauge",
           "source": "NEXRAD Level II, KLWX, unidata-nexrad-level2 on AWS (NOAA, public domain); Z = 250 R^1.2, capped at 53 dBZ",
           "x": xs.tolist(), "y": ys.tolist(), "storms": {}}
    for name, (a, b) in WINDOWS.items():
        keys = listing(a) + (listing(b) if b.date() != a.date() else [])
        stamp = lambda k: datetime.strptime("".join(re.search(r"KLWX(\d{8})_(\d{6})", k).groups()), "%Y%m%d%H%M%S")
        keys = [k for k in keys if a - timedelta(minutes=7) <= stamp(k) <= b]
        with ThreadPoolExecutor(8) as ex:
            files = list(ex.map(fetch, keys))
        with ProcessPoolExecutor() as ex:
            rows = {t: rate for part in ex.map(partial(rates, pts=pts), files) for t, rate in part}
        times = sorted(t for t in rows if a <= t <= b)
        R = np.array([rows[t] for t in times])
        out["storms"][name] = dict(
            times_utc=[t.strftime("%Y-%m-%dT%H:%M:%S") for t in times],
            gauge=[round(float(v), 1) for v in R[:, -1]],
            rate=[[round(float(v), 1) for v in r[:-1]] for r in R])
        mins = np.array([(t - times[0]).total_seconds() / 60 for t in times])
        tot = np.trapezoid(R, mins / 60, axis=0)
        print(name, len(files), "volumes,", len(times), "low scans, radar total at gauge", tot[-1].round(0), "mm")
        print((tot[:-1].reshape(gx.shape)[::-1] / tot[-1]).round(2))
    (OUT / "radar.json").write_text(json.dumps(out))


if __name__ == "__main__":
    sys.exit(main())
