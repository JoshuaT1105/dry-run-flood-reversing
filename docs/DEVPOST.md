# Dry Run

**Rehearse the flood before the rain does.**

Tracks: Civil & Structural Engineering (main), Smart Cities & Urban Planning

Live demo: ⟨DEMO⟩ (needs a browser with WebGL 2; nothing to install, no account)
Code: ⟨REPO⟩
Video: ⟨VIDEO⟩

## The problem

On 30 July 2016 six inches of rain fell on Ellicott City, Maryland, in two hours. Three small streams came down
Main Street. Two people died, and the Weather Service recorded $22.4 million of property damage. In May 2018 it
happened again, and one more person died.

Towns like this know where the water ends up. A flood map shows that. What it does not show is where the damage
*starts*: which hillside, which car park, which bend in the stream. So a town with a limited budget has to guess
where to catch the water, or pay for hundreds of computer runs to find out.

## What Dry Run does

1. **Flood.** It replays the 2016 storm on the real ground, in 3D, minute by minute.
2. **Rewind.** It runs the flood model backwards, from the damaged buildings to the hilltops. When it reaches the
   start of the storm, every patch of ground has a price: the damage done by one more bucket of rain landing there.
3. **Catch.** It uses those prices to choose where small dry dams would do the most good for a given budget. Then it
   builds each choice in the model and runs the whole storm again to check.
4. **Build.** You can set your own dams, change the storm and run the full model yourself, in the browser.
5. **Anywhere.** Type a town's name and it builds a model of that place from open maps, and does it all again.
6. **Proof.** It shows its results next to what was measured in both floods, including where it is wrong.

## The result

⟨RESULT⟩

## How it works

The flood model solves the full shallow-water equations on real lidar ground, with ⟨BUILDINGS⟩ buildings as solid blocks and
rain from weather radar matched to the town's rain gauge.

The backward run is the new part. A flood model is a long chain of arithmetic: ⟨STEPS⟩ steps on ⟨CELLS⟩ cells. Dry Run
differentiates that chain exactly, from the last step to the first. Engineers call this a discrete adjoint. One run
forward and one run back give the price of rain on every cell at once. Testing the cells one by one would take ⟨CELLS⟩ flood runs.

All of it runs in WebGL 2 on an ordinary graphics card. There is no server, so there is nothing to pay for and nothing
to send away: a town can use it for free, and no data about the visitor leaves the computer.

## Is it new?

To our knowledge (search made on 24 December 2026), Dry Run is the first tool to run the discrete adjoint of a 2D
shallow-water flood model in a web browser and use it to map the marginal flood damage of rain landing on every cell of a
real town. Browser flood models exist, and so do adjoint flood models. Earlier studies of where a flood comes from ran the
model again for each part of town: 37 runs for 37 squares in Newcastle. `docs/SOURCES.md` lists the work this builds on.

## Does it hold up?

⟨CHECKS⟩

## Could it be built?

The dams are ordinary ones: earth banks 3 to 7 m high across a stream, with a pipe at the bottom. They stay dry until a big
storm. Howard County has built three storage ponds above Ellicott City since 2022, and our cost rule comes from two of
them. Each site is checked against the real ground, buildings and roads.

What it leaves out: storm drains, blocked culverts, moving soil, land ownership, dam safety rules and what neighbours
want. It is a student screening tool. It says where to look first; an engineer has to do the rest. Nothing here says what
the county should have done.

## Who it helps

- **Small towns** without a flood budget: a first look at where to spend money, for nothing.
- **Engineers**: a short list of sites worth a proper study, with the reasons shown.
- **Residents and students**: a way to see that a flood on Main Street starts on the hills, and to try their own ideas.
- **The stream itself**: a dry dam is empty almost all year. The stream keeps running through the pipe, and the valley
  behind it stays a valley, with no concrete channel.

## Built with

TypeScript, WebGL 2, PlayCanvas Engine, Vite, C, Python. Data: USGS 3DEP lidar, NOAA NEXRAD radar, Overture Maps,
OpenStreetMap, ESA WorldCover, FEMA Hazus, US Army Corps of Engineers depth-damage curves, GeoNames.

## What was made for this hackathon, and what was not

The flood solver, its backward run, the dam finder, the 3D app and the data pipeline were all written for this hackathon.
Not ours: the PlayCanvas engine that draws the 3D view, the libraries listed in `package.json` and
`data-pipeline/requirements.txt`, the Overpass typeface, and the open data above. Every source is in `docs/SOURCES.md`.

**Use of AI.** ⟨AI⟩
