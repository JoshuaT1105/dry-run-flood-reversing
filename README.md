# Dry Run

**Rehearse the flood before the rain does.**

[Open the live demo](https://joshuat1105.github.io/dry-run-flood-reversing/). It needs a browser with WebGL 2. There is
nothing to install.

![Dry Run. The flooded main street of Ellicott City in the storm, with the price of the water climbing the streams in pink](docs/images/cover.jpg)

A flood map shows where the water ends up. Dry Run asks where extra rain does the most damage. It replays a real flash
flood on the real ground, then runs the flood model backwards, from the damaged buildings to the hilltops. When it gets
back to the start of the storm, every patch of land has a price: the damage done by one more bucket of rain (10 litres)
landing there. In our model of the 2016 storm the costliest rain did not fall on lower Main Street, where the shops
flooded: almost all of the worst ground is more than a mile (1.6 km) away, up the valley, though only 62% of all the
land is.

It uses those prices to look for small dry dams that would help (banks of earth that hold a storm back and let it out
slowly through a pipe), and checks each choice by running the whole storm again.

It is a web page. There is no server of ours, no account and no tracking. Only the Anywhere chapter contacts anyone
else: it asks two public map archives for the square you choose. The flood model runs on the visitor's own graphics card
through WebGL 2. Build and Anywhere run it live. Flood, Rewind and Catch play runs made beforehand with the C version of
the same model on finer 4 m cells.

The case study is Ellicott City, Maryland, which flooded in July 2016 and again in May 2018. The model was tuned on 2016
and tested on 2018, where its peak flows are 27% to 57% too low. The 2018 test is also not fully blind, and the Proof
chapter says why.

## What it found

**What about $19 million would buy.** Damage avoided in the 2016 storm, out of $25.2 million in the model:

- Dry Run's nine dams: $2.7 million (11%)
- cheapest storage first, the best of the simple rules: $2.1 million
- dams on the biggest streams: $0.8 million
- dams where the flood map is deepest: $0.5 million

So following the flood map buys about a fifth as much. The first eight of our dams already beat the best rule for less
money: they avoid $2.6 million for $18.3 million, and the rule costs $18.9 million. The lead over that rule is not
large: choosing from an earlier and coarser list of dams, it avoided $2.4 million for $17.7 million. The dollar totals
are rough: the same storm does $16.6 million of damage on 8 m cells and $25.2 million on the 4 m cells used here.

**What they would not do.** They would not have kept Main Street dry. In the middle of lower Main Street the water still
peaks at 2.5 m, instead of 2.9 m. All nine dams overflow in that storm. The model assumes they hold, but a real bank of
earth can wash out, and that could be worse than having no dam. It would take about 7 storms like it to avoid as much
damage as the dams cost, so this storm alone does not justify them. Smaller storms come more often and would add to the
saving, but we have not worked out what the dams save in an average year, so we cannot say that they would pay for
themselves. The Weather Service puts the chance of rain like that at the town's gauge at 1 in 1,000 or less in any year,
though a second such storm came 22 months later. In that 2018 storm the dams avoid only 2% of the damage. The tunnel the
county is digging does far more, and costs far more.

> **Please read this first.** Dry Run is a screening study made by a student. It is not an engineering design, not a
> flood warning and not a flood map to rely on. Do not use it for safety decisions. What it gets wrong is listed in
> the Proof chapter of the app and in [docs/METHODS.md](docs/METHODS.md).

## Run it on your own computer

```
npm install
npm run dev
```

Then open the address it prints. You need Node 22.18 or newer and a browser with WebGL 2 (a current Chrome, Edge,
Firefox or Safari). `npm run build` writes a site of plain files to `dist/` that any web host can serve.

## The six chapters

| Chapter | What happens |
|---|---|
| Flood | The 2016 storm, replayed in 3D, minute by minute, with the rain that fell and the water it left |
| Rewind | The backward run, and the map of what each bucket of rain costs |
| Catch | Dams for a budget you set, against simpler ways of spending the same money, and against the 2018 storm |
| Build | Place your own dams or start from Dry Run's plan, change the storm, run the model yourself, then send the result as a link or save the dams as a map file (GeoJSON) |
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
gcc -Ofast -march=native -fopenmp tools/native/flood.c -o tools/native/flood -lm
npx vitest run
```

runs the tests of the model against exact solutions, of the backward run against re-running, and of the C version
against the plain one. Without the first line the test of the C version is skipped. (Apple's own `gcc` has no OpenMP:
use one from Homebrew.) The browser version of the model and the page itself are tested in Chromium, so far only with
software graphics and not on a real graphics card. That needs Playwright:

```
PLAYWRIGHT=/path/to/playwright node tests/browser/run.mjs    # the model in the browser
PLAYWRIGHT=/path/to/playwright node tests/browser/app.mjs    # clicks through the page, with downloads that fail on purpose
```

## Making the data again

The files the page loads are kept in `public/data`, so none of this is needed to run the app. To make them from nothing,
follow [data-pipeline/README.md](data-pipeline/README.md) and build the C version as above, then:

```
mkdir -p out
node tools/export.ts town                                      # the ground, buildings and storms
node tools/export.ts flood 2016 --res 4                        # the flood film
node tools/export.ts back 2016 --res 4                         # the backward run and the bucket map
node tools/search.ts --budget 20 --minutes 360 --out plan.json # a dam search of your own; the plan shown is tools/ellicott-plan.json
node tools/present.ts --plan tools/ellicott-plan.json          # every step of the plan, run again for the app
node tools/tunnel.ts --plan tools/ellicott-plan.json           # the tunnel the county is digging, alone and with the dams
node tools/stress.ts --plan tools/ellicott-plan.json           # smaller storms, a changed model, blocked pipes
node tools/validate.ts --storm 2016 --res 4 --dump out/v16     # the model against the records
node tools/validate.ts --storm 2018 --res 4 --dump out/v18
PLAYWRIGHT=/path/to/playwright node tests/browser/run.mjs > out/gpu.txt
node tools/blocks.ts --res 4 --out out/blocks4.json            # the price map against more and less rain, block by block
node tools/blocks.ts --res 8 --out out/blocks8.json            # the same on 8 m cells, with and without the limiter
node tools/proof.ts --v16 out/v16 --v18 out/v18 --gpu out/gpu.txt --blocks4 out/blocks4.json --blocks8 out/blocks8.json  # the Proof chapter
node tools/places.ts                                           # town names for the search box
```

The technical report also uses two checks that the app does not show:

```
mkdir -p out
node tools/windows.ts --out out/windows.json                   # the price map patch by patch, on small pieces of the valley
PLAYWRIGHT=/path/to/playwright node tests/browser/live.mjs 25 65 out/live.json
node tools/livecheck.ts out/live.json 25 65                    # the live model against the C version
```

## Licence and credits

The code is under the MIT licence. The map files made from OpenStreetMap and Overture Maps (`buildings.json`,
`roads.json`, `town.json` and `sim-*.gzb` in `public/data`) are under the [Open Database
License](https://opendatacommons.org/licenses/odbl/1-0/).

© OpenStreetMap contributors, Overture Maps Foundation. Elevation and lidar courtesy of the U.S. Geological Survey. ©
ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium.
Weather radar from NOAA. Town names from GeoNames (CC BY 4.0). World terrain from Mapzen Terrain Tiles on AWS. The 3D
view is drawn with the [PlayCanvas](https://playcanvas.com) engine. The typeface is Overpass (SIL Open Font License
1.1). The licence texts of the engine, the libraries and the typeface are in [public/licences.txt](public/licences.txt).
Everything else is listed in [docs/SOURCES.md](docs/SOURCES.md).

This project was built with Claude Code, an AI coding assistant, working from the entrant's instructions. It wrote most
of the code and the text. The voice in the video is a computer voice, made with the open models Pocket TTS and
Supertonic 3.
