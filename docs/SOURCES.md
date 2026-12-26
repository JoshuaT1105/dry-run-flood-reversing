# Sources

The numbers from outside the project that Dry Run uses, and where they came from.

How to read the last column: **opened** means the file itself was downloaded and read. **extract** means the
number was read in a search engine's extract of that page, because the site could not be reached from the
machine the project was built on. Extracts were cross-checked against a second source where one exists.

## The floods

| Fact | Value used | Source | Read as |
|---|---|---|---|
| Peak flows, 30 July 2016 | Hudson 77.9, Tiber 59.5, New Cut 94.0 m³/s, each ±25% | [USGS slides, Maryland DNR](https://dnr.maryland.gov/streams/Documents/MWMC/PotomacRiver_NGWOS-Overview.pdf); [McCormick Taylor study, Table 2.7](https://www.lakeroland.org/wp-content/uploads/2022/12/Ellicott-City-Hydrology-Hydraulic-Study-and-Concept-Mitigation-Analysis.pdf) | extract |
| Peak flows, 27 May 2018 | Hudson 84.95, Tiber 76.45, New Cut 174.43 m³/s | [Viterbo et al. 2020, J. Hydrometeorology](https://journals.ametsoc.org/view/journals/hydr/21/3/jhm-d-19-0125.1.xml); ratios to 2016 match [USGS Fact Sheet 2021-3025](https://pubs.usgs.gov/fs/2021/3025/fs20213025.pdf) | extract |
| Stream gauge at Rogers Avenue | bank 258 ft, peaks 261.02 ft (2016) and 261.06 ft (2018, 5:53 pm) | [NOAA gauge ECHM2](https://water.noaa.gov/gauges/echm2); [NWS 2018 report](https://www.weather.gov/lwx/EllicottCityFlood2018) | extract |
| Rain at the Ellicott City gauge, 2016 | 5.92 in in two hours, 6.50 in in all, and the nested 1 to 90 minute maxima | [WTOP quoting the NWS](https://wtop.com/), [NWS HDSC analysis](https://hdsc.nws.noaa.gov/pub/hdsc/data/aep/201607_Ellicott_City/AEP_Ellicott_City_July2016.pdf). Sources differ by up to 0.2 in at three hours | extract |
| How rare, 2016 | 1 in 1,000 or less in any year at that gauge, for every span from 5 minutes to 3 hours | [NWS event page](https://www.weather.gov/lwx/EllicottCityFlood2016), [NWS HDSC analysis](https://hdsc.nws.noaa.gov/pub/hdsc/data/aep/201607_Ellicott_City/AEP_Ellicott_City_July2016.pdf) | extract |
| How rare, 2018 | about 1 in 1,000 in any year for three hours of rain, a first estimate | [Washington Post quoting the NWS](https://www.washingtonpost.com/news/capital-weather-gang/wp/2018/05/30/weather-service-determines-sundays-ellicott-city-rainstorm-was-indeed-1-in-1000/) | extract |
| Rain, 2018 | 6.56 in from 3:15 to 6:15 pm | [USGS Fact Sheet 2021-3025](https://pubs.usgs.gov/fs/2021/3025/fs20213025.pdf) | extract |
| Water depths at ten addresses, 2016 | see `src/town/records.ts` | [Howard County Office of Emergency Management case study](https://www.howardcountymd.gov/sites/default/files/2021-08/2016%20Ellicott%20City%20Case%20Study%204.15.17.pdf); address points from Overture Maps | extract |
| Property damage | $22.4 million (2016), $10.5 million (2018) | NWS Storm Data [July 2016](https://www.weather.gov/media/lwx/stormdata/2016/July16.pdf), [May 2018](https://www.weather.gov/media/lwx/stormdata/May2018.pdf) | extract |
| Lives lost | two in July 2016, one in May 2018 | same | extract |
| Drainage area | 3.68 sq mi at the meeting of the branches | [USGS Fact Sheet 2021-3025](https://pubs.usgs.gov/fs/2021/3025/fs20213025.pdf), Table 1 | extract |

## What Howard County is doing

| Fact | Value used | Source | Read as |
|---|---|---|---|
| H-7 pond, finished 2022 | 13 acre-feet, $5.44 million | [county news](https://www.howardcountymd.gov/News101722), [financial report](https://cc.howardcountymd.gov/sites/default/files/2026-02/Q3%20FY2026%20Safe%20and%20Sound%20Financial%20Report.pdf) | extract |
| Quaker Mill pond, opened 2023 | 10 acre-feet, $3.55 million | [county news](https://www.howardcountymd.gov/News021323b), same report | extract |
| H-4 pond, opened September 2025 | 15.6 acre-feet; cost reported between $4.3 and $9.1 million | [county news](https://www.howardcountymd.gov/News091025b) | extract |
| T-1 and NC-3 ponds, in design | 70 acre-feet, $40.9 million; 63 (or 44) acre-feet, $18.4 million | [county project list](https://www.howardcountymd.gov/county-executive/flood-mitigation-projects) | extract |
| North Tunnel, being dug | 18 ft wide, 26,000 gallons (98 m³) a second; water goes in at the 8800 block of Frederick Road, by Papillon Drive, and at Parking Lot F, by Ellicott Mills Drive | [county news](https://www.howardcountymd.gov/News032521c), [council update, April 2023](https://cc.howardcountymd.gov/sites/default/files/2023-05/2023-04-26%20Council%20Presentation.pdf) | extract |
| What the North Tunnel costs | more than $250 million: we read two figures, $252 and $261 million | [county financial report, February 2026](https://cc.howardcountymd.gov/sites/default/files/2026-02/Q3%20FY2026%20Safe%20and%20Sound%20Financial%20Report.pdf) | extract |
| What the 2017 study found | without tunnels at least 4 to 6 ft of water stays on lower Main Street | [SGH review of the study](http://www.preservationmaryland.org/wp-content/uploads/2018/10/2018-10-04-181502-Ellicott-City-Flood-Mitigation-Review-Report.pdf) | extract |

## Ground, buildings, rain

| Data | Used for | Source and licence |
|---|---|---|
| 1 m bare-earth elevation and lidar points, surveyed December 2018 | ground, roof heights, stream bed, trees in the 3D view | U.S. Geological Survey 3D Elevation Program, public domain. "Elevation and lidar courtesy of the U.S. Geological Survey" |
| Buildings, roads, streams, addresses, release 2026-12-16 | walls, roads, culverts, streets in the 3D view | [Overture Maps Foundation](https://overturemaps.org) and © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. Some footprints in it come from Microsoft ML Buildings (ODbL) and Esri Community Maps (CC BY 4.0). Files made from them (`buildings.json`, `roads.json`, `sim-*.gzb`, `town.json`) are shared under the ODbL too |
| Land cover, 10 m | how fast rain soaks in, roughness, colours of the ground in the 3D view | © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium, CC BY 4.0 |
| Weather radar KLWX, Level II | where and when the rain fell | NOAA NEXRAD on AWS, public domain |
| Town names for the search box | any-town mode | [GeoNames](https://www.geonames.org), CC BY 4.0, by way of the `all-the-cities` package |
| Terrain tiles, worldwide | any-town mode | [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/): Mapzen, with 3DEP, SRTM, GMTED2010, ETOPO1 and national sources. [Full list of credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) |

## Typeface and voice

- The lettering in the app is [Overpass](https://github.com/RedHatOfficial/Overpass), SIL Open Font License 1.1.
- The voice in the video is a computer voice. It was spoken by [Pocket TTS](https://github.com/kyutai-labs/pocket-tts) (Kyutai, CC BY 4.0) in a stock voice of [Supertonic 3](https://github.com/supertone-inc/supertonic) (Supertone, OpenRAIL-M), then made a little lower and slower.

## Money

| Fact | Value used | Source | Read as |
|---|---|---|---|
| Share of a home lost at each depth, building plus contents | two storeys, no basement | US Army Corps of Engineers EGM 01-03, from [go-consequences](https://github.com/USACE/go-consequences) (MIT) | opened |
| The same for shops | US Army Corps of Engineers Galveston District average retail curve, building plus contents | [go-consequences](https://github.com/USACE/go-consequences) (MIT) | opened |
| Replacement cost per square metre | Hazus 6.1 | FEMA Hazus Inventory Technical Manual | opened |
| Building costs from 2022 to 2026 | times 1.10 | ENR Construction Cost Index: 13,006.84 (2022), 14,303.10 (2026) | extract |
| Dry pond storage | $330 per m³ | from two finished county ponds, H-7 ($339 per m³) and Quaker Mill ($288). The third, H-4, works out between $223 and $473 per m³, because its reported cost runs from $4.3 to $9.1 million | extract |
| Permeable paving | $202 per m², holding 212 mm of water | $169 per square yard in [Fairfax County's 2026 unit price list](https://www.fairfaxcounty.gov/landdevelopment/sites/landdevelopment/files/assets/documents/pdf/publications/unit-price-schedule.pdf); default design in the [EPA National Stormwater Calculator](https://www.epa.gov/water-research/national-stormwater-calculator) | extract |
| What a town drainage study costs | about $75,000 to $1 million | awards and budgets in [Virginia's flood fund](https://www.dcr.virginia.gov/flood-resilience/dsfpm-cfpf-awards-round5), Norfolk VA, Statesboro GA and Wayne ME. A handful of examples, not a survey | extract |
| Earth in the dam | $75 per m³ | [Maryland State Highway Administration price index 2025 and 2026](https://roads.maryland.gov/ohd/MDOT_SHA_PriceIndex_January2026.pdf), $52 to $77 per m³ | extract |

## Ground and weather settings

| Fact | Value used | Source | Read as |
|---|---|---|---|
| How fast soil takes in water | 2.5 to 5.5 mm/h on open ground, 2 in built-up yards, 0.6 in wetland, 0 on roads, roofs and car parks; then times 3 (tuned on 2016) | [USDA TR-55, appendix A](https://kula.geol.wwu.edu/rjmitch/hydro_soil_groups.pdf), with the soil mix in the [2014 McCormick Taylor study](https://www.howardcountymd.gov/sites/default/files/media/2015-12/Ellicott%20City%20Flood%20Study-4-3-14.pdf). Which rate goes with which cover is judgement | extract |
| Roughness of each kind of ground | Manning n, listed in `data-pipeline/sources.json` | [HEC-RAS land cover table](https://www.hec.usace.army.mil/confluence/rasdocs/rmum/6.6/land-classification-layers); several values are judgement, and the file says which | extract |
| More rain in warmer air | about 7% for each degree Celsius | [Fowler et al. 2021, Nature Reviews Earth & Environment](https://doi.org/10.1038/s43017-020-00128-6) | extract |

## Methods

- Bates, Horritt and Fewtrell 2010, *J. Hydrology*: simple flood equations with half-implicit friction. [doi](https://doi.org/10.1016/j.jhydrol.2010.03.027)
- de Almeida, Bates, Freer and Souvignet 2012, *Water Resources Research*: weighting that keeps them steady. The code has it as an option, but it is switched off in every result here. [doi](https://doi.org/10.1029/2011WR011570)
- Stelling and Duinmeijer 2003, *Int. J. Numerical Methods in Fluids*: staggered shallow-water scheme for fast flow.
- Leijnse et al. 2021, *Coastal Engineering* (SFINCS): capped upwind advection term. [doi](https://doi.org/10.1016/j.coastaleng.2020.103796)
- Barnes, Lehman and Mulla 2014, *Computers & Geosciences*: priority flood, for finding which way water drains.
- Lindsay and Dhun 2015, *Int. J. Geographical Information Science*: breaching false dams at least cost.
- Hunter et al. 2005, *Advances in Water Resources*, and Stoker 1957 (dam break onto shallow water): exact solutions used as tests.

## Work this builds on

The backward run is not a new idea, and neither is asking which rain causes the flood. What we have not found
anywhere is the two together in a browser, priced in dollars for every cell of a real town.

- **Which part of a town makes the flood.** Saghafian and Khosroshahi 2005 switched rain off one area at a time.
  [Vercruysse et al. 2019](https://eprints.whiterose.ac.uk/id/eprint/149868/17/SourceToImpact_accepted_V1.pdf) and
  [Dawson et al. 2020](https://royalsocietypublishing.org/doi/pdf/10.1098/rsta.2019.0205) did it for 37 squares of
  Newcastle with 37 model runs. [Iliadis, Glenis and Kilsby 2024](https://arxiv.org/pdf/2311.00420) added building
  damage and costs.
- **Backward (adjoint) shallow-water models.** Sanders and Katopodes 2000 used one to choose where to draw flood
  water off. [DassFlow](https://hal.archives-ouvertes.fr/inria-00070264) is the best known.
  [Pujol et al. 2024](https://doi.org/10.1016/j.jhydrol.2024.131885) mapped sensitivities for an urban flood, and
  [2025](https://www.sciencedirect.com/science/article/abs/pii/S0309170825000922) added rain.
  [DiffSWE2d](https://arxiv.org/abs/2609.11426), [Hydrograd](https://arxiv.org/abs/2611.11540) and
  [Inunda](https://arxiv.org/abs/2607.09614) are recent ones outside the browser.
- **Backward runs that run away.** [Lea, Allen and Haine 2000](https://doi.org/10.3402/tellusa.v52i5.12283) showed with a
  small climate model that where small changes grow, the exact backward run gives answers far too big. Ours did the same on
  steep streets. The limiter we use against it is our own. We did not search widely for others like it, so we do not say it
  is new.
- **Flood models in a browser.** [Deluge](https://github.com/rkottomt/deluge-flood-sim) (which has an Ellicott City
  scene), [HydroSim Web](https://github.com/Yoy0o/hydrosim-web), [Flood a Street](https://github.com/dylandchand/flood-a-street),
  [WebFlood](https://github.com/aeplay/WebFlood) from 2015 and others.
- **Choosing works under a budget.** [DrainGraph](https://github.com/Sohamkhrt/draingraph) in a browser with a simpler
  flow rule; [Ur Rehman et al. 2024](https://doi.org/10.1016/j.jhydrol.2024.131571) with a genetic algorithm;
  [Tasseff, Bent and Van Hentenryck 2019](https://arxiv.org/pdf/1803.00457) for barriers.

The search for earlier work was made on 24 December 2026. Several papers could only be read as abstracts.
