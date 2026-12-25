# How Dry Run works

This is the technical report behind the app. It is written to be checked: the commands that make most of its numbers
again are in the [README](../README.md).

## 1. The question

A flood map says where water ends up. It does not say which rain did the damage, and that is what you need to know
before deciding where to catch it. The usual way to find out is to switch the rain off in one part of town at a time and
run the flood again. A study of Newcastle did this for 37 squares with 37 model runs ([Vercruysse et al.
2019](https://eprints.whiterose.ac.uk/id/eprint/149868/17/SourceToImpact_accepted_V1.pdf)).

Dry Run gets an answer for every cell of the map from one forward run and one backward run. The answer is a price: the
dollars of extra damage caused by one more bucket (10 litres) of rain landing on that cell.

## 2. The flood model

**Equations.** Full two-dimensional shallow-water equations on a square grid. Water depth sits in the cells and flow on
the faces between them (Bates et al. 2010), with an upwind advection term capped at 5 m/s² (after SFINCS, Leijnse et al.
2021) and friction taken half-implicitly. Flow is limited to Froude number 2. The step length follows the fastest wave:
0.5 of the grid limit for the live model and every 4 m result, 0.7 for the search and the whole-valley checks on the 8 m
grid.

**Rain.** Weather radar gives where and when. The town's rain gauge gives how much. The storm is stored as two maps with
one rate each, `a(t) A(x) + b(t) B(x)`, so it fits in two numbers per step. This keeps about 90% of the rain field (by
sum of squares) and smooths its sharpest bursts. In the gauge's wettest half hour of 2016 the model has 2.9 inches where
3.2 were measured, and in its wettest two hours 5.6 where 5.9 were measured. The runs for the dams and the price map
stop after 145 minutes (2016) or 200 minutes (2018), when the deepest water has passed. In 2016 that leaves out the last
25 minutes of rain, about 7% of the total. Run to the end without dams, the damage is the same to within $2,400 (0.01%)
in 2016 and to the dollar in 2018.

**Ground.** USGS lidar at 1 m, flown in December 2018, averaged to 4 m and 8 m. Culverts and covered streams are cut
open along their mapped lines. Where a stream or a hollow is blocked by a road or railway bank and no culvert is mapped,
the pipeline infers one: 68 of the 111 openings in the watershed. Buildings are solid blocks: water goes around them.

**Edges and roughness.** Water leaves the model freely at the edge of the watershed and where the stream meets the
Patapsco River. Each kind of ground has one Manning roughness, for example 0.016 on roads, 0.035 on grass, 0.045 in
streams and 0.12 in woods.

**Damage.** For every wall that a building shows to open ground, the deepest water beside it is read against US Army
Corps of Engineers depth-damage curves and multiplied by that wall's share of the building's value (Hazus 6.1
replacement costs carried to 2026). The curves ([which ones](SOURCES.md#money)) include contents, so a deeply flooded
shop can lose more than the building is worth. A home's first floor is taken as 0.3 m above the ground, a shop's as
level with the street. Water less than 15 cm deep does no damage. Only buildings on the valley floor count: within 120 m
of a stream and less than 4 m above it. The model has no storm drains, so a puddle against an uphill house means
nothing.

**What was tuned.** Three things, on the 2016 flood only:

1. open ground soaks up water at three times the constant rate in the soil table, which stands in for the larger early
   losses of dry July soil;
2. the stream below the meeting of the Hudson and Tiber branches is 8 m wide (16 m on the coarse grid) instead of one
   cell;
3. the valley-floor rule above.

The second was changed after an early 2018 run had been seen. The reason was 2016: with a narrow slot the model left 2.5
m of water at shops that recorded 0.15 to 0.6 m. Still, the 2018 test is not perfectly blind, and we say so.

**Other towns.** The Anywhere chapter builds the same model on a 5.12 km square of 10 m cells, from open terrain tiles
and Overture Maps. Streams are cut through banks up to 9 m high that block them. The ground soaks up water at the soil
table's own rate, not three times it as in Ellicott City, and the rain is the same everywhere. Where the map gives no height
for a building it is taken as 3.2 m for each floor, or as 6 m (8 m above 900 m² of ground) if the floors are not known
either. The height sets how many floors of a home are counted in the damage. Nothing there has been checked against a
real flood.

## 3. The backward run

The model is a long chain of simple steps. If one step takes the state `x` to `F(x)`, then a small change `dx` becomes
`F'(x) dx`. The backward run multiplies by the transpose of every `F'`, from the last step to the first. It starts from
the slope of the damage curves at the deepest water beside each wall, and ends with the change in total damage for a
small change in rain on every cell. This is the discrete adjoint: the derivative of the program itself, not of the
equations on paper, so it can be checked to many digits. The step lengths are held as the forward run chose them.

The forward run has to be known at every step of the way back. Storing all of it would take about 80 GB on the coarse
grid. So the state is saved every 512 steps, and each stretch is run again when the backward run needs it, first saving
every 32 steps and then every one. The price is computing each forward step three times.

The solver is written three times: in plain double precision to be easy to read (`src/solver/reference.ts`), in WebGL 2
for graphics cards (`src/solver/gpu.ts`) and in C for long searches (`tools/native/flood.c`). Tests hold the three
together.

**Keeping prices in bounds.** On steep real ground the exact derivative is not good enough. Fast shallow water on a
slope is unstable: ripples grow, and then they stop growing. The exact backward run sees them grow and never sees them
stop, so a price can double again and again on its way back. The effect is known from climate models ([Lea et al.
2000](https://doi.org/10.3402/tellusa.v52i5.12283)). On the 4 m grid this showed first as 149 cells with prices above
$200 per m³, some far beyond any sense. It also spoilt the slopes above them without looking wrong. On one hillside
behind lower Main Street the map said $59 per m³. Running the storm again with 40% more rain there gave -$3, and with
40% less $2. With only 1% more or less the answer jumps between -$13 and $70, so there the exact price holds for the
tiniest changes and for nothing a town could do.

So the backward run has a limiter, like the ones many flood models use going forward. Water moves less than one cell in
a step, so its price should be some mix of the prices around it one step later. Where the exact step gives a price well
outside the lowest and the highest found within two cells (as far as one step of the scheme reaches), it is blended with
a plain mix that cannot leave them: the price of the cells the water is flowing to. It is blended just enough to come
back, and the prices of momentum on the faces of that cell are scaled down by the same share. "Well outside" means more
than a tenth of the range.

That tenth was chosen by trying nine values on the 8 m tests in section 5, so those tests are not blind to it. On the
whole valley the map is off by 1.5% to 3% for any value from 0.03 to 0.5, and by 6% with no slack at all. On single
streets it is a compromise: more slack makes most of them better and one of them worse, and at 1 the prices run away
again. The 4 m re-runs in section 5 were not used to choose it.

Our first try only cut each price off at the lowest and highest nearby. It passed on small pieces of the valley and
failed on the whole of it: momentum prices kept growing in the big streams and pushed the highest price outward until
every cell had it. With the limiter the hillside above gives $0.20 per m³. All three versions of the solver have it, and
the exact form is kept for the tests that need it. Section 5 shows what it does to the errors.

**What the price means.** It is a marginal price: the cost of the *next* bucket. That bucket is spread over the storm in
step with the rain that fell on the cell. A dam holds hundreds of thousands of buckets or more, and each one it stops
makes the next one a little cheaper. So the price is used to decide where to look, and every plan is then checked by
running the whole storm again.

**What the map shows.** In the 2016 storm the costliest rain does not fall beside lower Main Street, where the shops
flooded. Take the tenth of the land where one more bucket costs most: 96% of it is more than a mile from the middle of
lower Main Street, though only 62% of all the land is. Within 400 m of that point a bucket costs about 4 cents on
average. Two to three kilometres away it costs about 25 cents. Two likely reasons, which we have not tested apart: rain
near the street has run off before the streams peak, and it passes fewer damaged buildings on its way.

## 4. Finding the dams

1. **Where one fits.** At 40 m steps along every stream that drains 15 hectares or more, the program tries dams 3 to 7 m
   high in four directions. Both ends must run into a natural slope. A site is dropped if the dam would stand in a
   culvert, on or against a road bank, or beside a building, if water would stand more than 15 cm deep against a
   building that counts for damage (small sheds and garages do not), if the pool would cover more than three road cells,
   or if the dam would be more than 200 m long.
2. **What it costs.** $330 per m³ of storage, from two of Howard County's finished ponds, plus $75 per m³ of earth in
   the dam. Those two ponds hold about 12,000 and 16,000 m³. Seven of the nine dams in the plan hold 2,000 to 5,000 m³.
   Small works usually cost more for each m³, so the real price is probably higher. That counts more against our plan
   than against the best simple rule, which buys fewer and mostly larger dams.
3. **What it might save.** The backward run records the price of water at each site at every moment. The flow recorded
   there is routed through the pond and its pipe; flow held back is credited at the price of that moment, and flow let
   out later is charged at the later price. One backward run prices every site.
4. **Search.** Build up one dam at a time. A backward run through the plan so far prices every site left. The most
   promising are built in the model, the whole storm is run again for each, and the one that saves most per dollar
   stays, with others nearly as good that neither sit above it nor below it. Then try to beat the plan: add a dam, drop
   one, swap one, change a height or a pipe, each with a full run. A change is kept only if the run is better and causes
   no more than $50,000 of new damage in all, counted wherever water ends up more than 5 cm deeper. A dam must save at
   least 5 cents in this one storm for every dollar it costs when it is added, or the money is left unspent. Last, the
   dams are put in building order, those missed most per dollar first, so that a smaller budget pays for the first few.
   The search was not run again for each smaller budget. What counts is what is lost when a dam is taken out of the full
   plan, so a dam can do little until later ones stand. The sixth is such a case: when it is built it avoids only
   $22,000 for its $1.7 million, but taking it out of the full plan would add about $215,000 of damage.
5. **Learning from failure.** The first version of the search kept trying dams on one stretch of stream where the
   estimate was high and every full run showed no saving. Now each trial corrects the estimate for dams of a like size
   within a few hundred metres, so a stretch where dams fail is soon left alone.
6. **Check.** Every step of the finished plan, and every simpler rule, is run once more with the shorter time step of
   all our results. Those runs are the ones shown. They report the new damage for every budget. The full plan is also
   run on the 2018 storm.

**Search on the grid you trust.** The first search ran on 8 m cells, because a flood there takes about an eighth of the
time. Two searches from different starts met at nearly the same answer: 15 dams for $20 million, 12 of them the same,
which avoided $3.3 million, 20% of the damage on that grid. Built on 4 m cells, the same dams avoided $2.6 million,
10.5% of a larger total. So the search now runs on 4 m cells from the start, on the dams that fit that ground. The plan
it found is only a little better: 10.8% for $19.2 million, against 10.5% for $19.4 million.

**Where the plan came from.** One search on 4 m cells was not enough either. Runs from different starts ended at plans
of nearly the same worth with quite different dams. So we put 24 more starting plans together from dams that had done
well in the trials, ran each, and let the search go on from the best. That gave the plan shown, which is kept in
`tools/ellicott-plan.json`. The best plans we found all leave about $22.5 million of damage. Running the search command
again gives a plan of its own, which may differ from this one.

**The simpler rules** get the same money, the same list of possible dams and pipes sized by one backward run. Dry Run
has two advantages: it chose its dams with full floods of this same storm, and it adjusted its pipes the same way. We
did not run the rules on the 2018 storm. The plans do not cost exactly the same, so each rule is compared with the part
of the plan that costs no more than the rule does. An earlier run of the cheapest-storage rule chose from the dams that
fit the 8 m ground. Built on 4 m cells, its dams avoided $2.4 million for $17.7 million, so the plan's lead is not
large.

**Dams that overflow.** In the model, water that tops a dam runs over it and the dam holds. A real bank of earth can
wash out, and that could be worse than having no dam. In the 2016 storm all nine are topped, by 0.1 to 0.9 m of water.
The Catch chapter gives the depth for each dam.

**The county's tunnel.** `tools/tunnel.ts` puts the North Tunnel in the model, alone and with the dams. The county says
it will carry 26,000 gallons (98 m³) a second and take water in by Frederick Road at Papillon Drive and at Parking Lot
F. The real inlets are not in any open data we found, so each is a pit 20 m square and 4 m deep in the stream bed, from
which water leaves the model. The two share the 98 m³ a second by the land that drains to each. The water is not added
to the Patapsco River. In the 2016 storm this cuts the damage from $25.2 million to $15.3 million. An earlier try that
let each pit take 98 m³ a second gave $13.4 million, which was too kind to the tunnel.

**Smaller storms and a changed model.** `tools/stress.ts` runs the finished plan on 2016 rain scaled down to 2, 3, 4 and
5 inches in two hours at the town's gauge. It also runs the plan and the best simple rule, on the same budget, with 20%
rougher ground, with ground that soaks up half as much, and with 20% more rain, to see whether the plan only wins under
the exact settings it was found with. Last, it blocks every pipe. With all the dams, damage falls like this: 2 inches,
from $2.4 million to $2.2 million; 3 inches, from $8.9 million to $7.6 million; 4 inches, from $15.5 million to $13.5
million; 5 inches, from $21.1 million to $18.2 million. On the same budget the plan avoids more than the rule each time:
$2.5 million against $2.1 million with the ground a fifth rougher, $2.3 million against $1.7 million with soil that
soaks up half as much and $1.8 million against $1.3 million with a fifth more rain. With every pipe blocked the damage
in the 2016 storm is $23.4 million, against $22.5 million with the pipes open. The model was never checked on storms as
small as 2 to 5 inches. It has no storm drains, so it may count too much damage in them.

**Car parks.** The backward run also gives the price of letting the ground soak up more water. The app takes the car
park cells where that is worth most, up to a million dollars at $202 per m², and runs the storm again. A real gravel bed
would take the first 212 mm as fast as it came and then be full. The model has no such memory, so it is run twice: once
with the bed filling at a steady 88 mm an hour, and once taking in up to 250 mm an hour for as long as water comes.

**How good the estimate is.** In the searches on 4 m cells that led to this plan, 48 trials added one dam to a plan and
ran the whole storm again. They are the `taught` list in `tools/ellicott-plan.json`: dam, estimate, saving found. The
estimate from the backward run followed the real saving closely (correlation 0.93, or 0.84 by rank), but in total it
promised 2.0 times the saving that the floods showed. That is why the estimate only chooses what to test. Dams bought on
the estimate alone avoid $1.7 million with $19.2 million, less than the $2.1 million of the best simple rule.

## 5. Is the arithmetic right?

| Check | Pass mark | Where |
|---|---|---|
| Still water over rough ground stays still | movement below 1e-9 | `tests/benchmarks.test.ts` |
| No water is made or lost (small made-up town, closed edges, no soaking) | 1 part in 10 billion | same |
| Rain on a slope against the kinematic wave | error below 3% of the peak | same |
| Steady flow settles at the Manning depth | within 2% | same |
| Flood wave over dry ground (Hunter et al. 2005) | within 2 mm behind the front, and the front converges | same |
| Dam break onto shallow water (Stoker 1957) | error below 4% of the starting depth | same |
| Backward run against re-running, 12 single cells of the same made-up town, without the limiter | within 0.2% | `tests/adjoint.test.ts` |
| Taylor test on that town, without the limiter: halve the change, the leftover falls 4 times | order above 1.8 | same |
| The price map of the real valley against more and less rain on parts of it | see below | `tools/blocks.ts`, `tools/windows.ts` |
| C code against plain double precision on a made-up town of that kind, forward and backward | 1 part in 1000 | `tests/native.test.ts` |
| Browser version (WebGL 2) against plain double precision on a made-up town of that kind | depths 0.2%, prices 2% | `tests/browser/run.mjs` |
| The live model in a browser against the C code, 25 minutes of the real storm on the whole town | depth within one step of the display scale, price within about 12% | `tools/livecheck.ts` |

**The price map of the real valley.** The valley was cut into 31 blocks, 640 m wide. Each block got 10% more rain in one
run of the whole storm and 10% less in another, and the change in damage was compared with the map. Weighted by rain,
the map is 1.7% off on 4 m cells, and 1.5% off on 8 m cells. Without the limiter the 8 m map is 5.9% off and 5.2% too
low.

**Smaller patches.** `tools/windows.ts` cuts eight pieces, 364 m wide, out of the valley on 4 m cells and makes a
backward run for each. Four are places where the backward run without the limiter had failed or looked doubtful. Four
were chosen for the building value in them, and one of those had no damage. Rain was raised and lowered by 10% on 343
patches about 52 m wide. Weighted by rain, the prices are 7% off over all of them, 1% off or less in the pieces chosen
by value, and 20% off on the slope behind lower Main Street, where the worst patch is wrong by 22 cents a bucket. No
stream water enters a piece from outside, so this tests the method and not the finished map. Trust the map for a block
of land more than for a single cell.

**The live model.** Every browser check ran in Chromium with the graphics drawn in software, on a computer without a
graphics card. We have not measured it on a real card, in Safari or in Firefox. Over those 25 minutes the browser gives
$1,902,841 of damage and the C code $1,902,844. The two are compared in the steps in which the app stores them. The
deepest water agrees within one step at all 27,483 wet cells (about 3 cm where the water is 2 m deep). The prices agree
within three steps (about 12%) at all but 29 of the 83,323 cells where a bucket costs more than 0.2 cents. Those 29 hold
0.06% of the total price.

**Step length.** On the 8 m grid the storm was run with steps of 0.7, 0.5, 0.35 and 0.2 of the limit. Damage was $16.6
million every time. Against the shortest step, peak depths differ by 1.3 cm (root mean square over wet cells) at 0.7 and
by 0.02 cm at 0.5. On the 4 m grid 0.7 and 0.5 differ by 0.5 cm, and damage is $25.2 million with both.

**Cell size.** This matters more. The same storm does $16.6 million of damage on 8 m cells and $25.2 million on 4 m
cells, probably because streets and gaps between buildings are drawn more truly. We have no finer run to show that the
total has settled at 4 m, so trust the comparison between plans more than the dollar total. The app quotes the 4 m
figures. The live model in the Build chapter uses 8 m, and there the app compares each run only with its own run without
dams.

## 6. Against the records

These are the 4 m runs. The model was tuned on 2016; 2018 is the test.

| Peak flow, m³/s | Model 2016 | Record 2016 | Model 2018 | Record 2018 |
|---|---|---|---|---|
| Hudson Branch | 83 | 78 | 62 | 85 |
| Tiber Branch | 44 | 60 | 33 | 76 |
| New Cut Branch | 115 | 94 | 94 | 174 |

The USGS gives 25% as the uncertainty of its 2016 estimates. The Hudson and New Cut branches are inside that, and the
Tiber is just outside.

**In 2018 the model carries too little water on every branch:** 27% low on the Hudson, 57% on the Tiber and 46% on New
Cut. One likely reason is the tuning itself. The ground was made to soak up three times the rate in the soil table to
match a July storm, and the same setting was kept for the May storm. It is not the whole reason: with the soil table's
own rate the peaks are still 17% to 52% too low (8 m cells). We do not know the rest. The timing is better: the highest
water at the Rogers Avenue gauge comes at 5:51 pm in the model and at 5:53 pm in the record, 261.2 ft against 261.1 ft.
In 2016 the model is a foot too high there: 262.0 ft against 261.0 ft.

**At the doors** of ten addresses on Main Street in 2016 the model is 0.5 m off on average, and 0.4 m too deep overall.
On the lower street it is about 0.7 m too deep. Nine of the ten records are measured from shop floors, the model from
the street outside. The worst is 8095 Main Street: 2.7 m in the model, about 1.5 m in the record.

## 7. What it leaves out

- Storm drains under the streets.
- The level of the Patapsco River. When it is high, water drains more slowly from the foot of Main Street.
- The real size of the culverts. Each one is an open cut one cell wide, wider on the lower stream. It has no roof to
  hold water back and never clogs. Most real culverts carry less.
- Cars, debris and moving soil, which blocked bridges and dug holes in both floods.
- What was built since the ground was surveyed in December 2018, including three storm ponds the county has finished.
- Dams that fail when water runs over them.
- Land, soil tests, safety reviews and the people who live there, all of which a real dam needs.

The dollars come from building size and standard depth curves, not from claims. They are good for comparing plans, not
for pricing one shop.

## 8. What is measured in the 3D view, and what is only drawn

The view is there to be looked at. No number in the app is read from it.

**From data or from the model:** the shape of the ground, the outline of every building and, in Ellicott City, its
height, where the streets run and their classes, the kind of land cover, where the lidar found tall plants, the depth
and extent of the water, how much of its value each building loses, the price of each patch, and when it rains. In the
price map the shade of pink is the price. Slopes shade it a little, so read the price itself by pointing at the ground.

**Only drawn:**

- Heights are stretched so that they can be seen: the ground 1.5 times, the buildings 1.35 times.
- The outline does not say what a roof looks like. Its shape is a guess from the size and use of the building. So are the
  windows, the chimneys and the colours.
- The width of a street is assumed from its class. Kerbs and painted lines are decoration.
- Buildings that would hang over the edge of the model are left out of the view. The flood model still has them.
- The rain is the average over the valley at that minute, the same everywhere and no heavier above 100 mm an hour. The
  timeline gives the true average. No rain is drawn over the price map or when the whole model is in view.
- A tree stands where the canopy is highest, and smaller ones around it until the canopy is covered. Trees are drawn at
  about half their height on the scale of the ground, and left out along the path of the 2016 flood, or they would hide
  the water. The price map is shown without trees. In other towns there is no measured canopy, so trees are scattered over the woods on the map.
- Ripples and foam show roughly how fast the water runs, from its depth and slope by Manning's rule. The model does not
  use them.
- The sun always stands in the same place, and clouds and their shadows are decoration.
