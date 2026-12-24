"""Shared paths and constants for the Dry Run data pipeline.

Raw downloads never go in the repository: set DRYRUN_RAW to any scratch folder.
"""
import os
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "out"
RAW = Path(os.environ.get("DRYRUN_RAW", HERE / ".raw")).resolve()

# requests uses this if set; needed only behind a TLS-inspecting proxy.
CA = os.environ.get("REQUESTS_CA_BUNDLE") or os.environ.get("SSL_CERT_FILE") or True

EPSG = 26918  # NAD83 / UTM zone 18N, metres

# --- sources -----------------------------------------------------------------
TNM = "https://prd-tnm.s3.amazonaws.com"
DEM_PROJECT = "VA_UpperMiddleNeck_2018_D18"  # holds the QL1 "Ellicott City" work unit
DEM_TILES = ["x34y435", "x34y436"]
OVERTURE_RELEASE = "2026-12-16.0"
OVERTURE_STAC = (
    "https://overturemaps-extras-us-west-2.s3.amazonaws.com/stac/"
    f"{OVERTURE_RELEASE}/collections.parquet"
)
WORLDCOVER = (
    "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/"
    "ESA_WorldCover_10m_2021_v200_N39W078_Map.tif"
)

# lon/lat box used to pull vector data (a little larger than any model domain)
FETCH_BBOX = (-76.880, 39.225, -76.755, 39.315)


def dem_url(tile):
    return (
        f"{TNM}/StagedProducts/Elevation/1m/Projects/{DEM_PROJECT}/TIFF/"
        f"USGS_1M_18_{tile}_{DEM_PROJECT}.tif"
    )


def dem_path(tile):
    return RAW / "dem" / f"USGS_1M_18_{tile}_{DEM_PROJECT}.tif"

# --- model domain ------------------------------------------------------------
# UTM 18N metres (xmin, ymin, xmax, ymax): 4096 x 6144 m, i.e. 1024 x 1536 cells
# at 4 m. Holds the whole watershed with about 200 m to spare on every side and
# the reach of the Patapsco it drains into.
DOMAIN = (341824, 4344712, 345920, 4350856)
MAIN_ST = (344500, 4347650, 345350, 4348400)  # denser lidar for lower Main Street

EPT = "https://s3-us-west-2.amazonaws.com/usgs-lidar-public/VA_UpperMiddleNeckQL1_B1_2018"
