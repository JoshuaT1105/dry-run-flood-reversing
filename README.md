# Dry Run

**Rehearse the flood before the rain does.**

A flood map shows where the water ends up. Dry Run asks where the damage *starts*. It replays a real flash flood on
the real ground, then runs the flood model backwards, from the damaged buildings to the hilltops. When it gets back
to the start of the storm, every patch of land has a price: the damage done by one more bucket of rain landing there.
It uses those prices to look for small dry dams that would help, and checks each choice by running the whole storm again.

It is a web page. There is no server and no account, and nothing about the visitor leaves the computer. The flood model
runs on the visitor's own graphics card through WebGL 2.

The case study is Ellicott City, Maryland, which flooded in July 2016 and again in May 2018. The model was tuned on the
first flood only and tested on the second.

> **Please read this first.** Dry Run is a screening study made by a student. It is not an engineering design, not a
> flood warning and not a flood map to rely on. Do not use it for safety decisions. What it gets wrong is listed in the
> Proof chapter of the app and in [docs/METHODS.md](docs/METHODS.md).

## Try it

```
npm install
npm run dev
```

Then open the address it prints. You need Node 22 or newer and a browser with WebGL 2 (a current Chrome, Edge, Firefox or Safari).
`npm run build` writes a site of plain files to `dist/` that any web host can serve.

## The six chapters

| Chapter | What happens |
|---|---|
| Flood | The 2016 storm, replayed in 3D, minute by minute |
| Rewind | The backward run, and the map of what each bucket of rain costs |
| Catch | Dams for a budget you set, against simpler ways of spending the same money, and against the 2018 storm |
| Build | Place your own dams, change the storm and run the model yourself |
| Anywhere | Name another town and build a rough model of it from open maps |
| Proof | The model next to what was measured, including where it is wrong |

## Where things are

| Folder | What is in it |
|---|---|
| `src/solver` | the flood model and its backward run: `reference.ts` is the one to read, `gpu.ts` the one that runs in the browser |
| `src/town` | the ground, the storms, the buildings and the damage curves |
| `src/plan` | where a dam fits, what it costs, what it might save |
| `src/app` | the 3D view, the chapters, the live model and any-town mode |
| `tools` | long jobs run on a computer: the C version of the model, the dam search, the checks, the films |
| `data-pipeline` | Python that turns open data into the model's maps |
| `docs` | [how it works](docs/METHODS.md) and [where every number came from](docs/SOURCES.md) |

## Checking it

```
npx vitest run
```

runs the tests of the model against exact solutions, of the backward run against re-running, and of the C version against
the plain one. The graphics card version is tested in a real browser. That needs Playwright:

```
npx vite --port 5199 &
PLAYWRIGHT=/path/to/playwright node tests/browser/run.mjs
```

## Making the data again

The files the page loads are kept in `public/data`, so none of this is needed to run the app. To make them from nothing,
follow [data-pipeline/README.md](data-pipeline/README.md), then:

```
gcc -Ofast -march=native -fopenmp tools/native/flood.c -o tools/native/flood -lm
node tools/export.ts town                                      # the ground, buildings and storms
node tools/export.ts flood 2016 --res 4                        # the flood film
node tools/export.ts back 2016 --res 4                         # the backward run and the bucket map
node tools/search.ts --budget 40 --minutes 80 --out plan.json  # the dam search
node tools/present.ts --plan plan.json                         # every step of the plan, run again on 4 m cells
node tools/proof.ts                                            # the numbers in the Proof chapter
node tools/places.ts                                           # town names for the search box
```

## Licence and credits

The code is under the MIT licence. The map files made from OpenStreetMap and Overture Maps (`buildings.json`, `town.json`
and `sim-*.gzb` in `public/data`) are under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).

© OpenStreetMap contributors, Overture Maps Foundation. Elevation and lidar courtesy of the U.S. Geological Survey.
© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium.
Weather radar from NOAA. Town names from GeoNames (CC BY 4.0). World terrain from Mapzen Terrain Tiles on AWS.
The 3D view is drawn with the [PlayCanvas](https://playcanvas.com) engine. The typeface is Overpass.
Everything else is listed in [docs/SOURCES.md](docs/SOURCES.md).
