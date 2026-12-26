# Dry Run

**Rehearse the flood before the rain does.**

Tracks: Civil & Structural Engineering (main), Smart Cities & Urban Planning

- Live demo: https://joshuat1105.github.io/dry-run-flood-reversing/ (needs a browser with WebGL 2; nothing to install,
  no account)
- Code: https://github.com/JoshuaT1105/dry-run-flood-reversing
- Built with: TypeScript, WebGL 2, PlayCanvas Engine, Vite, C, Python

## Inspiration

On 30 July 2016, six inches of rain fell on Ellicott City, Maryland, in two hours. Three small streams burst onto Main
Street. Two people died, and the Weather Service recorded $22.4 million of property damage. In May 2018 it happened
again, and one more person died.

A flood map shows a town **where the water ends up**. It does not show **where to catch it**. Finding that out takes a
specialist study: the town drainage studies we found cost from about $75,000 to $1 million, and many small towns cannot
pay for one.

So we asked a different question. What if you could run the flood backwards, from the damaged buildings to the hills,
and see where the trouble started to add up?

## What it does

Dry Run is a web page. It replays a real flood in 3D on the real ground, then runs it backwards. Pink dye starts at the
damaged buildings, climbs the streams and leaves a price on every patch of land: how much damage a little extra rain
would do if it fell there.

![The valley above Ellicott City. The darker the ground, the more damage a little extra rain does there](https://raw.githubusercontent.com/JoshuaT1105/dry-run-flood-reversing/main/docs/images/price-map.jpg)

In our model of the 2016 storm, the costliest rain did not fall on lower Main Street, where the shops flooded. Of the
tenth of the land where extra rain costs most, **96% is more than a mile (1.6 km) away**, though only 62% of all the
land is. One more 10-litre bucket of rain does about 4 cents of damage close to lower Main Street, and about 25 cents
two to three kilometres up the valley.

The page has six chapters:

- **Flood** replays the storm, minute by minute.
- **Rewind** runs it backwards and draws the price map.
- **Catch** spends a budget you set on dry dams, and shows what they avoid. A dry dam is a bank of earth across a stream
  with a pipe at the bottom. It stays empty until a storm brings more water than the pipe can carry.
- **Build** lets you place your own dams, add more rain, and run the flood model yourself in the browser. A link sends
  your dams to someone else, and a button saves them as a map file for engineers.
- **Anywhere** builds a rough model of another town from open maps. Type its name.
- **Proof** puts the model beside the records of both floods and shows where it is wrong.

![The storm of 30 July 2016 on lower Main Street. Damaged buildings turn pink](https://raw.githubusercontent.com/JoshuaT1105/dry-run-flood-reversing/main/docs/images/flood.jpg)

**What about $19 million would buy.** Damage avoided in the 2016 storm, out of $25.2 million in the model:

- Dry Run's nine dams: **$2.7 million (11%)**
- cheapest storage first, the best of the simple rules: $2.1 million
- dams on the biggest streams: $0.8 million
- dams where the flood map is deepest: $0.5 million

![Dams on the price map, with the budget and the damage they avoid](https://raw.githubusercontent.com/JoshuaT1105/dry-run-flood-reversing/main/docs/images/dams.jpg)

**What the dams would not do.** They would not have kept Main Street dry. In the middle of lower Main Street the water
still peaks at 2.5 m, instead of 2.9 m. Of the 140 buildings that lose more than 1% of their value, 137 still do, though
130 of those lose less than before. All nine dams overflow in that storm. The model assumes they hold, but a real bank
of earth can wash out, and that could be worse than having no dam. In the 2018 storm they avoid only 2% of the damage.

**Why dry dams.** They are empty almost all year, so the valley stays a valley, with no concrete channel. In the 2016
storm the nine dams avoid 14 cents of damage for each dollar. Rebuilding the best half hectare of car park with
permeable paving avoids 4 to 11 cents, though paving also cleans the water and works in every small shower. Warmer air
holds about 7% more water for each degree Celsius, so a slider in Build adds rain to either storm.

## How we built it

**The flood model** solves the full shallow-water equations on lidar ground, with the valley's 2,900 or so buildings as
solid blocks. Rain comes from weather radar, matched to the town's rain gauge. The dollars come from the deepest water
at each wall of a building, read against US Army Corps of Engineers depth-damage curves and FEMA building costs.

**The backward run** is the heart of it. A flood model is a long chain of small steps: 41,088 of them, on 605,141 cells.
Each step turns the state of the water, x, into the next one:

$$ x(n+1) = F(x(n)) $$

Dry Run takes that chain from the last step to the first. It starts from the damage, D, and at every step works out how
much D would change if the water at that moment changed a little:

$$ \lambda(n) = \left( \frac{\partial F}{\partial x} \right)^{T} \lambda(n+1) $$

Engineers call this a discrete adjoint. When it reaches the start of the storm, it gives the price of a bucket (0.01
cubic metres) on every cell, where V is the rain, in cubic metres, that falls on that cell:

$$ \text{price of a bucket} = 0.01 \frac{\partial D}{\partial V} $$

One run forward and one run back price every cell at once. Testing the cells one by one would take 605,141 floods.

**The dam search** starts from 572 dams that would fit the real ground, away from roads and buildings. One backward run
estimates what each would avoid. The promising ones are then tested with full floods, at least 109 in all, and any plan
that causes more than $50,000 of new damage is rejected. The cost rule is $330 for each cubic metre of storage plus the
earth in the dam. It comes from two finished ponds above Ellicott City, which cost about $290 and $340. Most of our dams
are smaller, so they would probably cost more, and the safe overflow that a real dam needs is not included.

**The page** is TypeScript and WebGL 2, with the PlayCanvas engine for the 3D view. Build and Anywhere run the flood on
the visitor's own graphics card. The other chapters play runs made beforehand with a C version on finer 4 m cells. There
is no server of ours, no account and no tracking. The 3D view uses the same data: lidar ground, measured building
heights and trees where the lidar found them. Roof shapes and windows are guesses.

![A dam set by hand in Build, after the flood model ran in the browser](https://raw.githubusercontent.com/JoshuaT1105/dry-run-flood-reversing/main/docs/images/build.jpg)

You can run the checks yourself:

```bash
npm install
npx vitest run
```

The full method is in [the technical
report](https://github.com/JoshuaT1105/dry-run-flood-reversing/blob/main/docs/METHODS.md).

**What is ours and what is not.** The flood solver, its backward run, the dam finder, the 3D app and the data pipeline
were all written for this hackathon. Not ours: the PlayCanvas engine, the libraries listed in `package.json` and
`data-pipeline/requirements.txt`, the Overpass typeface, and the open data: © OpenStreetMap contributors and Overture
Maps Foundation (ODbL), elevation and lidar courtesy of the U.S. Geological Survey, © ESA WorldCover project 2021 /
contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium (CC BY 4.0), weather radar from
NOAA, town names from GeoNames (CC BY 4.0) and world terrain from Mapzen Terrain Tiles. Every source is in [our
list](https://github.com/JoshuaT1105/dry-run-flood-reversing/blob/main/docs/SOURCES.md).

**Use of AI.** This project was built with Claude Code, an AI coding assistant, working from the entrant's instructions.
It wrote most of the code and the text, looked up the sources and ran the checks. The voice in the video is a computer
voice (made with two open models, Pocket TTS and Supertonic 3). The numbers do not come from a language model: they come
from the flood model and the sources listed, and anyone can run the checks again.

## Challenges we ran into

- **A plan that looked brilliant and was nonsense.** The program had put its dams inside road culverts, because that is
  where a valley is narrowest. It only showed when we flew up to each dam in 3D. Now every dam needs a natural slope at
  both ends, away from roads and houses.
- **The exact answer was not the useful one.** Our first fine map priced one hillside at 59 cents a bucket. The
  arithmetic had passed every test, but when we ran the storm again with more rain on that hillside, almost nothing
  changed. Small ripples in fast water grow and then stop, and a backward run only sees them grow. Now a price may not
  move far from the prices around it, and we checked the new map against full runs.
- **Running backwards needs the whole past.** Storing every moment of the storm would take about 80 GB, even on the
  coarse grid. So we save the water every 512 steps and run each stretch again when the backward run needs it.
- **The coarse grid flattered us.** Our first search ran on 8 m cells, where its plan avoided 20% of the damage. On 4 m
  cells the same dams avoid 10.5%. So we searched again on the 4 m cells whose results we show.
- **We had no graphics card to test with.** The browser drew in software on our computer, so a run in Build took about
  five minutes, and longer in the film. A real card should be faster.

## Accomplishments that we're proud of

- **It seems to be new.** We searched for earlier work on 24 December 2026. We found flood models that run in a browser,
  and backward flood models that do not. The closest is Deluge, another student project: it runs a flood in the browser,
  puts a dollar figure on damaged buildings and has an Ellicott City scene, but we found no backward run in it. To our
  knowledge, Dry Run is the first to do both and price the rain for every cell of a real town.
- **The price map holds up.** We ran the storm 62 more times, with more and with less rain on each of 31 blocks of the
  valley. The map was **1.7% off on average**. On patches only about 50 m wide it was 7% off, and 20% off on the slope
  behind lower Main Street, so trust it for a block of land more than for a single cell.
- **The plan holds up too.** We made the ground rougher, let the soil soak up half as much, and added a fifth more rain.
  On the same budget it stayed ahead of the best simple rule each time. The lead is not large: with an earlier list of
  dams, that rule avoided $2.4 million for $17.7 million.
- **It shows its own mistakes.** In the 2016 flood, which the model was tuned on, two of its three peak flows are inside
  the 25% uncertainty of the records and the third is just outside. In 2018, the test, they are 27% to 57% too low. The
  app says so, and says why that test is not fully blind.

## What we learned

- **Where the water ends up is not where to catch it.** Dams placed where the flood map is deepest avoid about a fifth
  as much as ours for the same money.
- **A price is not a plan.** Buying dams straight from the backward run avoided $1.7 million, less than the $2.1 million
  from buying the cheapest storage. The price is right for the next bucket, but these dams hold more than five million
  buckets together, and two dams on one stream share the same water. The best plan came from using the prices to choose
  where to look, and a full flood to test each choice.
- **Small dams are one part of an answer.** Howard County has built three storage ponds above the town since 2022 and is
  digging a tunnel. In our model the tunnel cuts the damage from $25.2 million to $15.3 million, far more than our dams
  do. It also costs far more, over $250 million. With both, it falls to $13.7 million.
- **Trust the comparison more than the total.** The same storm does $16.6 million of damage on 8 m cells and $25.2
  million on 4 m cells, and we have no finer run to show where it settles.

## What's next for Dry Run

Nobody outside this project has used it yet. These are the uses we have in mind:

- a town makes a first list of places to ask an engineer about
- a school or a residents' group tests its own ideas before a public meeting, and sends the others a link
- an engineer uses the price map to choose which sites deserve a proper study

And this is what we would do next:

- **Test it on real graphics cards and phones, and in Safari and Firefox.** So far it has only run in Chromium.
- **Work out an average year.** It would take about 7 storms like 2016 to avoid as much damage as the dams cost. Smaller
  storms come more often, but we have not added them up, so we cannot say that the dams would pay for themselves.
- **Add what is missing:** storm drains, blocked culverts, moving soil, a safe overflow on every dam, and what happens
  if one fails.
- **Use newer ground.** Ours was surveyed in December 2018, before the county's three new ponds. Two of our nine dams
  stand close to them, and without those two the plan avoids $1.6 million.
- **Check a second town against a real flood.** Outside Ellicott City the cells are 10 m wide and nothing has been
  checked yet.

Dry Run is a student screening tool. It says where to look first, and an engineer has to do the rest. Nothing here says
what the county should have done.
