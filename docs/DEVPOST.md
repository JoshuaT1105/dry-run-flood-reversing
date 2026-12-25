# Dry Run

**Rehearse the flood before the rain does.**

Tracks: Civil & Structural Engineering (main), Smart Cities & Urban Planning

- Live demo: https://joshuat1105.github.io/hackathon-project-completion/ (needs a browser with WebGL 2; nothing to
  install, no account)
- Code: https://github.com/JoshuaT1105/hackathon-project-completion

When a town floods, the rain that does the most damage may have fallen somewhere else. Dry Run finds out where, by
running the flood backwards.

We tried it on the flash flood that hit Ellicott City, Maryland, on 30 July 2016. In our model the costliest rain did
not fall on lower Main Street, where the shops flooded. Of the tenth of the land where extra rain costs most, 96% is
more than a mile (1.6 km) away, though only 62% of all the land is. Most of it is near the US 29 highway. If the storm
had been a little heavier, that tenth of the land would have caused about 31% of the extra damage. One more 10-litre
bucket of rain does about 4 cents of damage close to lower Main Street, and about 25 cents two to three kilometres up
the valley. Two likely reasons, which we have not tested apart: rain that falls near the street has run off before the
streams peak, and it passes fewer damaged buildings on its way. That is the price of the next bucket, not a share of the
blame for the whole flood.

![The valley above Ellicott City. The darker the ground, the more damage one more bucket of rain does there](https://raw.githubusercontent.com/JoshuaT1105/hackathon-project-completion/main/docs/images/price-map.jpg)

## What it found

**What about $19 million would buy.** Damage avoided in the 2016 storm, out of $25.2 million in the model:

- Dry Run's nine dams: $2.7 million (11%)
- cheapest storage first, the best of the simple rules: $2.1 million
- dams on the biggest streams: $0.8 million
- dams where the flood map is deepest: $0.5 million

So following the flood map buys about a fifth as much. The first eight of our dams already beat the best rule for less
money: they avoid $2.6 million for $18.3 million, and the rule costs $18.9 million. The lead over that rule is not
large: choosing from an earlier and coarser list of dams, it avoided $2.4 million for $17.7 million. The dollar totals
are rough: the same storm does $16.6 million of damage on 8 m cells and $25.2 million on the 4 m cells used here, and we
have no finer run to show where it settles.

**Does the answer hold?** We changed the model three ways: rougher ground, soil that soaks up half as much, and a fifth
more rain. On the same budget the plan stayed ahead of that rule each time. In copies of the storm scaled down to 3, 4
and 5 inches of rain, the dams avoid 13% to 14% of the damage, and at 2 inches 7%. The model was never checked on storms
that small.

**What they would not do.** They would not have kept Main Street dry. In the middle of lower Main Street the water still
peaks at 2.5 m, instead of 2.9 m. All nine dams overflow in that storm. The model assumes they hold, but a real bank of
earth can wash out, and that could be worse than having no dam. It would take about 7 storms like it to avoid as much
damage as the dams cost, so this storm alone does not justify them. Smaller storms come more often and would add to the
saving, but we have not worked out what the dams save in an average year, so we cannot say that they would pay for
themselves. The Weather Service puts the chance of rain like that at the town's gauge at 1 in 1,000 or less in any year,
though a second such storm came 22 months later. In that 2018 storm the dams avoid only 2% of the damage. The tunnel the
county is digging does far more, and costs far more.

## Innovation and creativity: what is new

A flood model is a long chain of small steps: 41,088 of them, on 605,141 cells. Dry Run differentiates that chain from
the last step to the first. Engineers call this a discrete adjoint. One run forward and one run back give the price of
rain on every cell at once. Testing the cells one by one would take 605,141 flood runs. Most studies of where a flood
comes from do run the model again for each part of town: a study of Newcastle took 37 runs for 37 squares. And Dry Run
shows its work, because the backward run is the film you watch.

We searched for earlier work on 24 December 2026. We found flood models that run in a browser, and backward flood models
that do not. The closest is Deluge, another student project: it runs a flood in the browser, puts a dollar figure on
damaged buildings and has an Ellicott City scene, but we found no backward run in it. We found none that does both and
puts a dollar price on the rain for every cell of a real town. To our knowledge Dry Run is the first. [The
sources](https://github.com/JoshuaT1105/hackathon-project-completion/blob/main/docs/SOURCES.md) list the work it builds
on.

## The problem

In July 2016 six inches of rain fell on Ellicott City in two hours, and three small streams burst onto Main Street. Two
people died, and the Weather Service recorded $22.4 million of property damage. In May 2018 it happened again, and one
more person died.

A flood map shows a town where the water ends up. It does not show where to catch it. Finding that out takes a
specialist study, and many small towns cannot pay for one.

## The solution

Dry Run is a web page. **Flood and Rewind** replay the 2016 storm in 3D on the real ground, minute by minute, and then
run it backwards. Pink dye starts at the damaged buildings, climbs the streams and leaves a price on every patch of
land.

![The storm of 30 July 2016 on lower Main Street. Damaged buildings turn pink](https://raw.githubusercontent.com/JoshuaT1105/hackathon-project-completion/main/docs/images/flood.jpg)

![Dams on the price map, with the budget and the damage they avoid](https://raw.githubusercontent.com/JoshuaT1105/hackathon-project-completion/main/docs/images/dams.jpg)

**Catch and Build** turn the prices into dry dams: banks of earth across a stream, with a pipe at the bottom, that stay
empty until a storm brings more water than the pipe can carry. The prices say where to look, and a full run of the storm
decides. Set a budget and see which dams it buys, what they avoid, and how they compare with simpler ways of spending
the same money. Then set your own, change the storm, and run the flood model yourself in the browser. A link carries
your dams to anyone you send it to, and a button saves them as a map file for QGIS.

![A dam set by hand in Build, after the flood model ran in the browser](https://raw.githubusercontent.com/JoshuaT1105/hackathon-project-completion/main/docs/images/build.jpg)

**Anywhere and Proof** open it up. Type a town's name and Dry Run builds a rough model of it from open maps, ready for
the same questions. Proof puts the model beside the records of both floods and shows where it is wrong. In the 2016
flood, which it was tuned on, two of its three peak flows are inside the 25% uncertainty of the records and the third is
just outside, and the water at ten doors on Main Street is 0.5 m off on average. In 2018, the test, its peak flows are
27% to 57% too low. That test is not fully blind, and Proof says why.

## Methodology and technical implementation

The full method is in [the technical
report](https://github.com/JoshuaT1105/hackathon-project-completion/blob/main/docs/METHODS.md). In short:

- **The flood model** solves the full shallow-water equations on lidar ground, with the valley's 2,900 or so buildings
  as solid blocks. Rain comes from weather radar, matched to the town's rain gauge.
- **The dollars** come from the deepest water at each wall of a building, read against US Army Corps of Engineers
  depth-damage curves and FEMA building costs. Only buildings on the valley floor count, because the model has no storm
  drains and would leave false puddles on the hills. The totals are good for comparing plans, not for pricing one shop.
- **It runs on the visitor's graphics card** in WebGL 2. There is no server of ours, no account and no tracking. Build
  and Anywhere run it live, Build on 8 m cells, which are good for exploring but not for choosing dams. The other
  chapters play runs made beforehand with the C version on finer 4 m cells. We had no graphics card to test with: the
  browser drew in software on our computer, so a run in Build took about five minutes, and longer in the film, with more
  running at once. A real card should be faster.
- **The 3D view** is drawn from the same data: lidar ground, measured building heights, trees where the lidar found them
  and the rain of each minute. Roof shapes and windows are guesses, and some trees are left out so that the water can be
  seen.
- **It is written three times**: in plain double precision to be read, in WebGL 2 for browsers and in C for long
  searches. Tests hold the three together.
- **The dam search** starts from 572 dams that would fit. One backward run estimates how much damage each would avoid,
  all at once. The promising ones are then tested with full floods: at least 109 in all, including putting the dams in
  order and testing simpler rules.

**The checks.** On a small made-up town, the backward run without its limiter matches running the flood again in single
cells to under 0.01%, and the browser version matches the slow double-precision code to under 0.01%. On the real valley
we ran the storm 62 more times, with more and with less rain on each of 31 blocks, and the price map was 1.7% off on
average. On patches only about 50 m wide, in eight test pieces cut out of the valley, the same method was 7% off, and
20% off on the slope behind lower Main Street. We picked half of those pieces because the backward run had trouble
there. So trust the map for a block of land more than for a single cell. Against the USGS estimates of the peak flows in
2016, the model is 6% high on Hudson Branch, 26% low on Tiber Branch and 23% high on New Cut Branch.

## Engineering feasibility

The dams are banks of earth 3 to 5 m high across a stream. The stream runs through a pipe at the bottom. Water stands
behind the dam only when more comes than the pipe can carry. Each site is checked against the real ground, buildings and
roads, and the search rejects any plan that causes more than $50,000 of new damage in all, counted wherever water ends
up more than 5 cm deeper. A real dam also needs a safe way for water to pass over or around it, which our cost does not
include.

The cost rule is $330 for each m³ of storage plus the earth in the dam. It comes from two finished ponds above Ellicott
City, which cost about $290 and $340 for each m³. Reports on a third disagree, from about $220 to $470. Most of our dams
are smaller than those ponds, so each m³ would probably cost more.

**What the county is doing.** Howard County has built three storage ponds above the town since 2022 and is digging a
tunnel. We put the tunnel in the model too. Taking its stated 98 m³ a second out of the stream, at the two places where
the county says the water will go in, cuts the model's damage in the 2016 storm from $25.2 million to $15.3 million.
That is far more than our small dams do. It also costs far more: over $250 million, by the county's February 2026
report. With both, the damage falls to $13.7 million. Small dams are one part of an answer, and the app says so.

**What it leaves out:** storm drains, blocked culverts, moving soil, land ownership, dam safety rules and what
neighbours want. The ground is as surveyed in December 2018, so the county's three new ponds are not in it and part of
this saving may already be made. Two of our nine dams stand close to those ponds. Without them the plan avoids $1.6
million. This is a student screening tool. It says where to look first, and an engineer has to do the rest. Nothing here
says what the county should have done.

## Sustainability and societal impact

- **Who it helps, and how much.** In the model 140 buildings lose more than 1% of their value in the 2016 storm. With
  the nine dams 137 still do, but 130 of those lose less than before. All the dams together hold 56 million litres,
  about 4% of the rain that fell on the valley, so they soften a flood like this and do not stop it.
- **It keeps the stream.** A dry dam is empty almost all year. The valley behind it stays a valley, with no concrete
  channel.
- **It is a free first look.** Town drainage studies we found cost from about $75,000 to $1 million. Dry Run does not
  replace one. It gives a town some places to ask an engineer about. Outside Ellicott City the cells are 10 m wide, so
  the dams it suggests there are only a starting point, and nothing there has been checked against a real flood.
- **It compares dams with green paving.** Rebuilding the best half hectare of car park with permeable paving avoids 4 to
  11 cents of damage for each dollar in the 2016 storm. The dams avoid 14, and the first one 28. Paving also cleans the
  water and works in every small shower, which this sum leaves out.
- **You can test it with heavier rain.** Warmer air holds about 7% more water for each degree Celsius. A slider in Build
  adds rain to either storm.

## Real-world applications

Nobody outside this project has used it yet. These are the uses we have in mind.

- A town makes a first list of places to ask an engineer about.
- A county compares the ground above a town: where would catching or soaking up the rain do the most, and where hardly
  anything?
- A school or a residents' group tests its own ideas before a public meeting, and sends the others a link to them.
- An engineer uses the price map to choose which sites deserve a proper study, and opens the dams in their own map
  program with the place, height, storage, pipe and rough cost of each.

## What we learned

- **An early plan looked brilliant and was nonsense.** The program had put its dams inside road culverts, because that
  is where a valley is narrowest. It only showed when we flew up to each dam in 3D. Now every dam needs a natural slope
  at both ends, away from roads and houses.
- **The exact answer was not the useful one.** Our first fine map priced one hillside at 59 cents a bucket. The
  arithmetic had passed every test, but when we ran the storm again with more rain on that hillside, almost nothing
  changed. Small ripples in fast water grow and then stop, and a backward run only sees them grow. Now a price may not
  move far from the prices around it, and we checked the new map against full runs. With 62 more runs, it is 1.7% off on
  average.
- **Search on the grid you trust.** Our first search ran on coarse 8 m cells, where its plan avoided $3.3 million, 20%
  of the damage. On the 4 m cells whose results we show, the same dams avoid $2.6 million, 10.5% of a larger total. So
  we searched again on 4 m cells for about four hours. The new plan is only a little better, 10.8% for $19.2 million
  instead of 10.5% for $19.4 million, but it was found and checked on the same ground.
- **A price is not a plan.** Buying dams straight from the backward run avoided $1.7 million with $19.2 million. That is
  less than the $2.1 million from buying the cheapest storage, though more than the other simple rules we tried. The
  price is right for the next bucket, but these dams hold more than five million buckets together, and two dams on one
  stream share the same water. The best plan came from using the prices to choose where to look and a full flood to test
  each choice.

## Built with

TypeScript, WebGL 2, PlayCanvas Engine, Vite, C, Python. Data: USGS 3DEP lidar, NOAA NEXRAD radar, Overture Maps,
OpenStreetMap, ESA WorldCover, FEMA Hazus, US Army Corps of Engineers depth-damage curves, GeoNames, Mapzen Terrain
Tiles.

## What was made for this hackathon, and what was not

The flood solver, its backward run, the dam finder, the 3D app and the data pipeline were all written for this
hackathon. Not ours: the PlayCanvas engine that draws the 3D view, the libraries listed in `package.json` and
`data-pipeline/requirements.txt`, the Overpass typeface, and the open data: © OpenStreetMap contributors and Overture
Maps Foundation (ODbL), elevation and lidar courtesy of the U.S. Geological Survey, © ESA WorldCover project 2021 /
contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium (CC BY 4.0), weather radar from
NOAA, town names from GeoNames (CC BY 4.0) and world terrain from Mapzen Terrain Tiles. Every source is in
[docs/SOURCES.md](https://github.com/JoshuaT1105/hackathon-project-completion/blob/main/docs/SOURCES.md).

**Use of AI.** This project was built with Claude Code, an AI coding assistant, working from the entrant's instructions.
It wrote most of the code and the text, looked up the sources and ran the checks. The voice in the video is a computer
voice (Kokoro, an open model). The numbers do not come from a language model: they come from the flood model and the
sources listed, and anyone can run the checks again with the commands in the
[README](https://github.com/JoshuaT1105/hackathon-project-completion#readme).
