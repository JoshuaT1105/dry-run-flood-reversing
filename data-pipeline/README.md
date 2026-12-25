# Data pipeline

Turns open data into the model grids and map layers for the Ellicott City case
study. Nothing here is hand-drawn: rerun it and you get the same files.
You need Python 3.12 or newer (we used 3.13).

```
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
export DRYRUN_RAW=/some/scratch/folder     # about 1 GB of downloads
python 01_download.py        # USGS 1 m terrain, Overture Maps, ESA WorldCover
python 02_lidar_points.py    # part of the December 2018 lidar point cloud
python 03_watershed.py       # hidden stream bed, culverts, watershed outline
python 04_buildings.py       # footprints with measured roof heights
python 05_grids.py           # grids at 2, 4 and 8 m, openings, manifest
python 06_vectors.py         # buildings, roads, streams, places as JSON
python 07_preview.py         # PNG previews in out/preview
python 08_check.py           # checks; exits non-zero if one fails
python 09_radar.py           # both storms from the Sterling weather radar
python 10_storms.py          # radar pattern scaled to the rain gauge, for the model
python 11_bake.py            # the ground picture and the shapes the app shows
python 12_trees.py           # trees and streets for the 3D view (reads plans.json and peak-plan-0.gzb in public/data)
python 90_anytown_probe.py   # decodes one tile of each any-town source
```

Only the 4 m and 8 m grids are kept in the repository. The 2 m grids are made by the
same command.

## Reading a grid

`out/manifest.json` lists every layer with its type, shape and codes. Files
ending in `.gzb` are gzip-compressed little-endian arrays, north row first:

```js
const buf = await (await fetch(url)).arrayBuffer()
const raw = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
const z16 = new Uint16Array(raw)          // z = offset + scale * z16[i]
```

The app needs six of them, on the 8 m grid: `z16`, `building`, `surface`, `passage`, `water` and `watershed`.
`tools/export.ts` copies them into `public/data`.

## What was done to the ground

The bare-earth terrain still has every road embankment, so streams look dammed
at each culvert. `condition.py` opens them in a fixed order and logs each one in
`out/openings.json` with the ground it replaced, so an opening can be closed
again or swapped for a culvert with a limited capacity:

1. waterways mapped as tunnels or culverts in OpenStreetMap;
2. the stream below lower Main Street, whose bed the terrain model misses by up
   to 6 m. `mainstreet.py` recovers it from the lowest lidar returns, and only
   where a return hit the bed or the gap adjoins a mapped tunnel;
3. other depressions behind a road or railway, or on a stream, by a least-cost
   breach. Ponds, basins and small hollows are kept and listed in the manifest.

Openings are one cell wide. Culvert sizes are not in any open source found, so
nothing here limits how much water one can carry.

## Licences

See `sources.json`. The outputs contain OpenStreetMap data and are offered under
the Open Database License 1.0. Credit line for the app:

> © OpenStreetMap contributors, Overture Maps Foundation · Elevation and lidar
> courtesy of the U.S. Geological Survey · © ESA WorldCover project 2021 /
> Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover
> consortium
