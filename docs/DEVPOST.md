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

A flood map shows a town where the water ends up. It does not show which ground matters most: on which hillside, which car
park, which bend in the stream an extra bucket of rain does the most damage. Working out where to catch the water takes a
specialist study, and many small towns cannot pay for one.

## The solution

Dry Run is a web page with six chapters.

1. **Flood.** It replays the 2016 storm on the real ground, in 3D, minute by minute.
2. **Rewind.** It runs the flood model backwards, from the damaged buildings to the hilltops. When it reaches the
   start of the storm, every patch of ground has a price: the damage done by one more bucket of rain landing there. If this
   storm had been a little heavier, a tenth of the land would have caused almost a third of the extra damage.
3. **Catch.** It uses those prices to look for small dry dams within a budget. Then it builds each choice in the model
   and runs the whole storm again to check.
4. **Build.** You set your own dams, or start from Dry Run's plan, change the storm and run the flood model yourself, in the
   browser. A link carries your dams and your storm to anyone you send it to, and a button saves the dams as a map file
   (GeoJSON) for QGIS and other map programs.
5. **Anywhere.** Type a town's name and it builds a rough model of that place from open maps. Run a storm you choose over
   it, forwards and backwards. Then set dams there, or ask it to suggest some, and run the storm again.
6. **Proof.** It shows the model beside the records of both floods. In 2016, which it was tuned on, the peak flows are
   within 26% of the records. In 2018, which is the test, they are 27% to 57% too low.

## The result

⟨RESULT⟩

## Innovation and creativity

A flood model is a long chain of small steps:
⟨STEPS⟩ steps on ⟨CELLS⟩ cells. Dry Run differentiates that chain, from the last step to the first. Engineers call
this a discrete adjoint. One run forward and one run back give the price of rain on every cell at once. Testing the cells
one by one would take ⟨CELLS⟩ flood runs.

We searched for earlier work on 24 December 2026. We found flood models that run in a browser, and backward flood models
that do not. We found none that does both and puts a dollar price on the rain for every cell of a real town. To our
knowledge Dry Run is the first. Pujol and colleagues (2024, 2025) mapped the sensitivities of an urban flood with a backward
model. Most other studies of where a flood comes from ran the model again for each part of town: 37 runs for 37 squares in
Newcastle. [The sources](⟨REPO⟩/blob/main/docs/SOURCES.md) list the work this builds on.

## Technical implementation

The full method is in [the technical report](⟨REPO⟩/blob/main/docs/METHODS.md). In short:

- **The flood model** solves the full shallow-water equations on lidar ground, with ⟨BUILDINGS⟩ buildings as solid blocks.
  Rain comes from weather radar, matched to the town's rain gauge.
- **It runs on the visitor's graphics card** in WebGL 2. There is no server of ours, no account and no tracking. Build and
  Anywhere run it live. Flood, Rewind and Catch play runs made beforehand with the C version on finer 4 m cells.
- **It is written three times**: in plain double precision to be read, in WebGL 2 for browsers and in C for long
  searches. Tests hold the three together.
- **The dam search** starts from ⟨DAMS⟩ dams that would fit. One backward run estimates how much damage each of them would
  avoid, all at once. Only the promising ones are then tested with a full flood. In all it took ⟨FLOODS⟩ full floods,
  including putting the dams in order and testing simpler rules.

⟨CHECKS⟩

## Engineering feasibility

The dams are earth banks 3 to 7 m high across a stream, with a pipe at the bottom. They stay dry until a big storm. A real
one also needs a safe way for water to pass over or around it. Each site is checked against the real ground, buildings and
roads. The search rejects any plan that causes more than $50,000 of new damage in all, and the app shows how much new
damage is left.

Our cost rule is $330 per m³ of storage plus the earth in the dam. It comes from two finished ponds above Ellicott City,
which cost about $290 and $340 per m³. Reports on a third disagree, from about $220 to $470.

**What the county is doing.** Howard County has built three storage ponds above the town since 2022. Its full plan has five
ponds, wider culverts and a tunnel, which is being dug now. A review of the county's 2017 study says that without tunnels at
least 4 to 6 ft of water stays on lower Main Street.

We put the tunnel in the model too. Taking its stated 98 m³ a second out of the stream, at the two places where the county says
the water will go in, cuts the damage in the 2016 storm from $25.2 million to $15.3 million. That is far more than our small
dams do. It also costs far more: over $250 million in the county's report of February 2026. With the tunnel and the dams
together the damage falls to ⟨BOTH⟩. So dams are one part of an answer, and the app says so.

**Would the dams pay for themselves?** We cannot say. The Weather Service puts the chance of rain like that of July 2016 at
this gauge at 1 in 1,000 or less in any year, and a second such storm came 22 months later. We tested those two storms. We
have not worked out what the dams would save in smaller, more common ones, or how often those come.

What it leaves out: storm drains, blocked culverts, moving soil, land ownership, dam safety rules and what neighbours
want. In the model, water that tops a dam runs over it and the dam holds; a real bank of earth can wash out, and that could
be worse than having no dam. The ground is as surveyed in December 2018, after both floods. The three ponds the county has
finished since are not in the model, so part of this saving may already be made.

It is a student screening tool. It says where to look first, and an engineer has to do the rest. Nothing here says what the
county should have done.

## Sustainability and societal impact

- **It keeps the stream.** A dry dam is empty almost all year. The stream runs through the pipe and the valley behind it
  stays a valley, with no concrete channel.
- **It is free for towns that cannot pay for a study.** Real town drainage studies we found cost from about $75,000 to
  $1 million. Dry Run does not replace one. It gives a town a first look and some places to ask an engineer about. For other
  towns the cells are 10 m wide, so the dams it suggests there are only a starting point.
- **It compares dams with green paving.** In our test, rebuilding the best half hectare of car park with permeable paving costs
  $1.0 million and avoids $39,000 to $106,000 of damage in the 2016 storm. That is 4 to 11 cents for each dollar. Paving
  also cleans the water and works in every small shower, which this sum leaves out.
- **You can test it with heavier rain.** Warmer air holds about 7% more water for each degree Celsius. By the price map, 1%
  more rain in the 2016 storm adds about $250,000 of damage, which is also about 1%. A slider in Build adds rain to either
  storm. We have not searched for dams that suit a heavier storm.

## Real-world applications

- A town makes a first list of places to ask an engineer about.
- A county compares the ground above a town: where would catching or soaking up the rain do the most, and where hardly
  anything?
- A school or a residents' group tests its own ideas before a public meeting, and sends the others a link to them.
- An engineer uses the price map to choose which sites deserve a proper study, and opens the dams in their own map program
  with the place, height, storage, pipe and rough cost of each.

## What we learned

- **An early plan looked brilliant and was nonsense.** The program had put its dams inside road culverts, because that
  is where a valley is narrowest. It only showed when we flew up to each dam in 3D. Now every dam needs a natural slope at
  both ends, away from roads and houses, and there are fewer places to choose from.
- **A price is not a promise.** The backward run gives the cost of the *next* bucket. ⟨ESTIMATE⟩ So prices only
  decide where to look, and every saving we quote comes from running the whole storm again.
- **The exact answer was not the useful one.** Our first fine map priced one hillside at 59 cents a bucket, and a few cells far
  beyond any sense. The arithmetic had passed every test. But when we ran the whole storm again with more rain on that
  hillside, almost nothing changed. Small ripples in fast water grow and then stop, and a backward run only sees them grow, so
  the price ran away. Now a price may not move far from the prices around it. We then checked the new map against full runs.
  ⟨BLOCKS⟩
- **Search on the grid you trust.** To save time, our first dam search ran on coarse 8 m cells. Its plan looked strong there,
  taking 20% off the damage. On the 4 m cells whose results we show, the same dams took off 10.5%, no better for the money
  than simply buying the cheapest storage. We threw the plan away and searched again on 4 m cells, which took all night. We have no
  finer run, so we cannot say the answer has settled at 4 m.
⟨RULES⟩

## Built with

TypeScript, WebGL 2, PlayCanvas Engine, Vite, C, Python. Data: USGS 3DEP lidar, NOAA NEXRAD radar, Overture Maps,
OpenStreetMap, ESA WorldCover, FEMA Hazus, US Army Corps of Engineers depth-damage curves, GeoNames, Mapzen Terrain Tiles.

## What was made for this hackathon, and what was not

The flood solver, its backward run, the dam finder, the 3D app and the data pipeline were all written for this hackathon.
Not ours: the PlayCanvas engine that draws the 3D view, the libraries listed in `package.json` and
`data-pipeline/requirements.txt`, the Overpass typeface, and the open data above. Every source is in
[docs/SOURCES.md](⟨REPO⟩/blob/main/docs/SOURCES.md).

**Use of AI.** This project was built with Claude Code, an AI coding assistant, working from the entrant's instructions. It
wrote most of the code and the text, looked up the sources and ran the checks. The voice in the video is a computer voice
(Kokoro, an open model). The numbers do not come from a language model: they come from the flood model and the sources
listed, and anyone can run the checks again with the commands in the [README](⟨REPO⟩#readme).
