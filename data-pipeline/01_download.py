"""Download the raw inputs: USGS 3DEP 1 m DEM tiles, Overture Maps features
inside a lon/lat box, and the ESA WorldCover 10 m window.

Overture is read straight from its public GeoParquet with HTTP range requests:
the STAC index picks the files whose bbox touches ours, Parquet row-group
statistics on bbox.* pick the row groups, and only those are downloaded.
(duckdb's httpfs does the same job where its extension server is reachable.)
"""
import io
import json
import sys
from concurrent.futures import ThreadPoolExecutor

import pyarrow.compute as pc
import pyarrow.parquet as pq
import pyarrow as pa
import requests

from common import *

S = requests.Session()
S.verify = CA


def download(url, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    head = S.head(url, timeout=60)
    head.raise_for_status()
    size = int(head.headers["Content-Length"])
    if path.exists() and path.stat().st_size == size:
        print("have", path.name)
        return
    tmp = path.with_suffix(".part")
    with S.get(url, stream=True, timeout=300) as r, open(tmp, "wb") as f:
        r.raise_for_status()
        for chunk in r.iter_content(1 << 20):
            f.write(chunk)
    tmp.rename(path)
    print("got ", path.name, size)


class RangeFile(io.RawIOBase):
    """Minimal seekable file over HTTP range requests."""

    def __init__(self, url):
        self.url, self.pos, self.fetched = url, 0, 0
        r = S.head(url, timeout=60)
        r.raise_for_status()
        self.size = int(r.headers["Content-Length"])

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, off, whence=0):
        self.pos = {0: 0, 1: self.pos, 2: self.size}[whence] + off
        return self.pos

    def readinto(self, b):
        n = min(len(b), self.size - self.pos)
        if n <= 0:
            return 0
        h = {"Range": f"bytes={self.pos}-{self.pos + n - 1}"}
        for attempt in range(4):
            r = S.get(self.url, headers=h, timeout=300)
            if r.status_code == 206 and len(r.content) == n:
                break
        else:
            raise IOError(f"{r.status_code} for {self.url}")
        b[:n] = r.content
        self.pos += n
        self.fetched += n
        return n


def hits(b, box):
    return b[0] <= box[2] and b[2] >= box[0] and b[1] <= box[3] and b[3] >= box[1]


def overture(kind, box):
    index = pq.read_table(RAW / "overture" / "collections.parquet")
    files = [
        r["assets"]["aws"]["href"]
        for r in index.to_pylist()
        if r["collection"] == kind
        and hits([r["bbox"][k] for k in ("xmin", "ymin", "xmax", "ymax")], box)
    ]

    def one(url):
        raw = RangeFile(url)
        f = pq.ParquetFile(io.BufferedReader(raw, 1 << 16), pre_buffer=False)
        cols = {f.schema.column(i).path: i for i in range(len(f.schema))}
        keep = []
        for g in range(f.num_row_groups):
            rg = f.metadata.row_group(g)
            st = {k: rg.column(cols["bbox." + k]).statistics for k in ("xmin", "xmax", "ymin", "ymax")}
            b = (st["xmin"].min, st["ymin"].min, st["xmax"].max, st["ymax"].max)
            if hits(b, box):
                keep.append(g)
        parts = []
        for g in keep:
            t = f.read_row_group(g)
            bb = t["bbox"].combine_chunks()
            m = pc.and_(
                pc.and_(pc.less_equal(bb.field("xmin"), box[2]), pc.greater_equal(bb.field("xmax"), box[0])),
                pc.and_(pc.less_equal(bb.field("ymin"), box[3]), pc.greater_equal(bb.field("ymax"), box[1])),
            )
            parts.append(t.filter(m))
        return parts, raw.fetched, len(keep)

    with ThreadPoolExecutor(4) as ex:
        res = list(ex.map(one, files))
    parts = [p for r in res for p in r[0]]
    t = pa.concat_tables(parts, promote_options="permissive")
    pq.write_table(t, RAW / "overture" / f"{kind}.parquet")
    print(f"{kind}: {t.num_rows} rows from {len(files)} files, {sum(r[1] for r in res)/1e6:.1f} MB read")
    return t.num_rows


def main():
    for t in DEM_TILES:
        download(dem_url(t), dem_path(t))
    download(OVERTURE_STAC, RAW / "overture" / "collections.parquet")
    download(WORLDCOVER, RAW / "worldcover" / WORLDCOVER.rsplit("/", 1)[1])
    counts = {}
    for k in ("building", "building_part", "segment", "connector", "water", "land_use", "land",
              "land_cover", "infrastructure", "place", "division", "division_area"):
        if "--force" not in sys.argv and (RAW / "overture" / f"{k}.parquet").exists():
            print("have", k)
            continue
        counts[k] = overture(k, FETCH_BBOX)
    print(json.dumps(counts))


if __name__ == "__main__":
    main()
