"""Vector and raster loading helpers shared by the pipeline steps."""
import numpy as np
import pyarrow.parquet as pq
import rasterio
import shapely
from pyproj import Transformer
from rasterio.enums import Resampling
from rasterio.merge import merge
from rasterio.transform import from_origin

from common import *

_T = Transformer.from_crs(4326, EPSG, always_xy=True)
_TI = Transformer.from_crs(EPSG, 4326, always_xy=True)


def project(g):
    return shapely.transform(g, lambda p: np.column_stack(_T.transform(p[:, 0], p[:, 1])))


def to_lonlat(x, y):
    return _TI.transform(x, y)


def load_dem(bounds, res=1):
    """Mosaic of the 1 m tiles, averaged to `res`; float64 with NaN for no data."""
    ds = [rasterio.open(dem_path(t)) for t in DEM_TILES]
    a, _ = merge(ds, bounds=bounds, res=1, resampling=Resampling.nearest)
    for d in ds:
        d.close()
    z = a[0].astype("f8")
    z[z < -1000] = np.nan
    z = block_mean(z, res)
    return z, from_origin(bounds[0], bounds[3], res, res)


def block_mean(z, k):
    if k == 1:
        return z
    n, m = z.shape
    return np.nanmean(z.reshape(n // k, k, m // k, k), axis=(1, 3))


def features(kind, bounds):
    """Overture features (projected geometry added as 'g') that touch bounds."""
    box = shapely.box(*bounds)
    for r in pq.read_table(RAW / "overture" / f"{kind}.parquet").to_pylist():
        r["g"] = project(shapely.from_wkb(r.pop("geometry")))
        r["tags"] = dict(r.get("source_tags") or [])
        r["name"] = (r.get("names") or {}).get("primary")
        if r["g"].intersects(box):
            yield r


def waterways(bounds):
    """Mapped waterway centre lines, digitised downstream, with a tunnel flag."""
    out = []
    for r in features("water", bounds):
        if r["g"].geom_type not in ("LineString", "MultiLineString"):
            continue
        for p in shapely.get_parts(r["g"]):
            r2 = dict(r, g=p, tunnel=r["tags"].get("tunnel") in ("yes", "culvert") or (r["level"] or 0) < 0)
            out.append(r2)
    return out
