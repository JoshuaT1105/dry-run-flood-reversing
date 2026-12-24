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

## The solution

Dry Run is a web page with six chapters.

1. **Flood.** It replays the 2016 storm on the real ground, in 3D, minute by minute.
2. **Rewind.** It runs the flood model backwards, from the damaged buildings to the hilltops. When it reaches the
   start of the storm, every patch of ground has a price: the damage done by one more bucket of rain landing there.
3. **Catch.** It uses those prices to look for small dry dams within a budget. Then it builds each choice in the model
   and runs the whole storm again to check.
4. **Build.** You set your own dams, change the storm and run the flood model yourself, in the browser.
5. **Anywhere.** Type a town's name and it builds a rough model of that place from open maps, and does it all again.
6. **Proof.** It shows its results next to what was measured in both floods, including where it is wrong.

## The result

⟨RESULT⟩

## Innovation and creativity

Running a flood backwards sounds like a trick. It is exact arithmetic. A flood model is a long chain of small steps:
⟨STEPS⟩ steps on ⟨CELLS⟩ cells. Dry Run differentiates that chain, from the last step to the first. Engineers call
this a discrete adjoint. One run forward and one run back give the price of rain on every cell at once. Testing the cells
one by one would take ⟨CELLS⟩ flood runs.

To our knowledge (search made on 24 December 2026), Dry Run is the first tool to run the discrete adjoint of a 2D
shallow-water flood model in a web browser and use it to map the marginal flood damage of rain landing on every cell of a
real town. Browser flood models exist, and so do adjoint flood models. Earlier studies of where a flood comes from ran the
model again for each part of town: 37 runs for 37 squares in Newcastle. `docs/SOURCES.md` lists the work this builds on.

## Technical implementation

- **The flood model** solves the full shallow-water equations on lidar ground, with ⟨BUILDINGS⟩ buildings as solid blocks.
  Rain comes from weather radar, matched to the town's rain gauge.
- **It runs on the visitor's graphics card** in WebGL 2. There is no server, so there is nothing to pay for, and no data
  about the visitor leaves the computer.
- **It is written three times**: in plain double precision to be read, in WebGL 2 for browsers and in C for long
  searches. Tests hold the three together.
- **The dam search** tries each promising change by building it and running the full storm again: ⟨FLOODS⟩ floods.

⟨CHECKS⟩

## Engineering feasibility

The dams are ordinary ones: earth banks 3 to 7 m high across a stream, with a pipe at the bottom. They stay dry until a big
storm. Howard County has built three storage ponds above Ellicott City since 2022, and our cost rule comes from two of
them. Each site is checked against the real ground, buildings and roads, and a plan may not make the flood worse for
anyone downstream by more than a set limit.

What it leaves out: storm drains, blocked culverts, moving soil, land ownership, dam safety rules and what neighbours
want. It is a student screening tool. It says where to look first; an engineer has to do the rest. Nothing here says what
the county should have done.

## Sustainability and societal impact

- **It keeps the stream.** A dry dam is empty almost all year. The stream runs through the pipe and the valley behind it
  stays a valley, with no concrete channel.
- **It is free for towns that cannot pay for a study.** Real town drainage studies we found cost from about $75,000 to
  $1 million. Dry Run does not replace one. It gives a town a first look, and a short list to take to an engineer.
- **It shows that a flood on Main Street starts on the hills**, which is something residents, students and planners
  can see for themselves and argue about with numbers.
- **It is ready for heavier rain.** Warmer air holds about 7% more water for each degree Celsius. One slider adds it.

## Real-world applications

- A town decides where to put its first storage pond.
- A county checks whether a new car park sits on ground where rain is cheap or expensive.
- A school or a residents' group tests its own ideas before a public meeting.
- An engineer uses the price map to choose which sites deserve a proper study.

## What we learned

- **An early plan looked brilliant and was nonsense.** The program had put its dams inside road culverts, because that
  is where a valley is narrowest. We only saw it by flying up to each dam in 3D. Now every dam needs a natural slope at
  both ends, away from roads and houses, and there are fewer places to choose from.
- **A price is not a promise.** The backward run gives the cost of the *next* bucket. Adding up those prices for a whole
  dam promised about one and a half times what the dam really saved. So prices only decide where to look, and every
  number we quote comes from running the whole storm again.
- **Cell size matters more than we expected.** The same storm does $16.6 million of damage on 8 m cells and $25.2 million
  on 4 m cells. We search on the coarse grid and check on the fine one, and we say which is which.
⟨RULES⟩

## Built with

TypeScript, WebGL 2, PlayCanvas Engine, Vite, C, Python. Data: USGS 3DEP lidar, NOAA NEXRAD radar, Overture Maps,
OpenStreetMap, ESA WorldCover, FEMA Hazus, US Army Corps of Engineers depth-damage curves, GeoNames.

## What was made for this hackathon, and what was not

The flood solver, its backward run, the dam finder, the 3D app and the data pipeline were all written for this hackathon.
Not ours: the PlayCanvas engine that draws the 3D view, the libraries listed in `package.json` and
`data-pipeline/requirements.txt`, the Overpass typeface, and the open data above. Every source is in `docs/SOURCES.md`.

**Use of AI.** This project was built with Claude Code, an AI coding assistant, working from the entrant's instructions. It
wrote most of the code and the text, looked up the sources and ran the checks. The voice in the video is a computer voice
(Kokoro, an open model). The numbers do not come from a language model: they come from the flood model and the sources
listed, and anyone can run the checks again with the commands in `README.md`.
