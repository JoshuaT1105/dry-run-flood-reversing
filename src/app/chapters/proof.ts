/** Chapter 6: model against record, checks of the backward run, limits, credits. */
import { type App, type Chapter, VIEWS } from '../app.ts';
import { REPO } from '../repo.ts';
import { agree, pairs } from '../ui/charts.ts';
import { h } from '../ui/dom.ts';

const link = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noopener' }, text);

export function proofChapter(app: App): Chapter {
  const { stage, player } = app, P = app.proof;
  player.flood = app.flood;
  player.stain = player.wave = null;
  player.reset();
  stage.showStain(0);
  stage.showWave(0);
  stage.showWater(1);
  app.bucket = null;
  app.timeline.root.hidden = false;
  app.timeline.set(app.timelineOf(app.flood));
  player.onTime = (m) => { app.timeline.at(m); app.showHurt(app.flood.head, m); };
  player.seek(app.peakMinute());
  void stage.rig.fly(VIEWS.street, 3);

  const flows = (year: number) => (P?.flows ?? []).filter((f) => f.year === year).map((f) => ({
    name: f.name, model: Math.round(f.model), seen: Math.round(f.seen), low: f.seen * 0.75, high: f.seen * 1.25,
    more: year === 2016 ? 'Grey band: 25%, the uncertainty the USGS gives for its estimate.' : 'Grey band: 25%, the uncertainty given for the 2016 estimates.',
  }));

  const B = P?.blocks, share = (v: number) => `${(100 * v).toFixed(v < 0.03 ? 1 : 0)}%`;
  return {
    body: [
      h('h2', {}, 'Where it is right, and where it is not.'),
      ...(P ? [
        ...(B ? [
          h('h3', {}, 'Does the price map match the model?'),
          h('p', {}, `We ran the whole storm ${2 * B.list.length} more times, with a little more and a little less rain on each part of the valley, and compared the damage with what the map says.`),
          agree(B.list.map((q, i) => ({ ...q, about: `Block ${i + 1}, which gets ${Math.round(q.water / 1000).toLocaleString('en-US')} million litres of rain. ${q.less.toFixed(1)} with less rain, ${q.more.toFixed(1)} with more.` })), 'Price of rain on each block of the valley, from the map and from running the storm again'),
          h('p', {}, `The map is ${share(B.off)} off on average${Math.abs(B.lean) >= 0.02 ? `, mostly too ${B.lean > 0 ? 'high' : 'low'}` : ''}. On the coarser 8 m cells of the live model it is ${share(B.coarse)} off. The line through a dot shows how much the price changes between less rain and more. This checks the backward run against the forward one. How well the model matches the real floods comes next.`),
          h('p', { class: 'small' }, `The valley was cut into ${B.list.length} blocks, ${B.wide} m wide. Each got 10% more rain in one run and 10% less in another.`),
          h('details', {}, h('summary', {}, 'The blocks as a table'),
            h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Block'), h('th', { class: 'n' }, 'Map'), h('th', { class: 'n' }, 'Less rain'), h('th', { class: 'n' }, 'More rain'))),
              h('tbody', {}, ...B.list.map((q, i) => h('tr', {}, h('td', {}, i + 1), ...[q.says, q.less, q.more].map((v) => h('td', { class: 'n' }, v.toFixed(1)))))))),
        ] : []),
        h('h3', {}, 'Peak flow, July 2016'),
        pairs(flows(2016), 'm³/s', 'Peak flow in 2016, model and record', 250, [0, 50, 100, 150, 200, 250]),
        h('h3', {}, 'Peak flow, May 2018, the test'),
        h('p', {}, 'The model was tuned on the 2016 flood only. The 2018 flood is the test, with the same settings.'),
        h('p', { class: 'small' }, 'Three things were set by looking at 2016: how fast open ground soaks up rain (three times the rate in the soil table), the width of the lower stream, and which buildings count towards the damage. The width was set after one early 2018 run had been seen, so 2018 is not a fully blind test.'),
        pairs(flows(2018), 'm³/s', 'Peak flow in 2018, model and record', 250, [0, 50, 100, 150, 200, 250]),
        h('p', {}, P.verdict2018),
        h('p', { class: 'small' }, 'The soil setting explains only part of it. With the soil table\'s own rate the model is still 17% to 52% too low. We do not know the rest.'),
        h('h3', {}, 'Water at the door, July 2016'),
        pairs(P.depths.map((d) => ({ name: d.place, model: +d.model.toFixed(1), seen: +d.seen.toFixed(1), more: `County record: ${d.note}.` })), 'm', 'Water depth at ten addresses, model and record', 4, [0, 1, 2, 3, 4]),
        h('p', { class: 'small' }, P.verdictDepths),
        h('h3', {}, 'Is the arithmetic right?'),
        h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Check'), h('th', { class: 'n' }, 'Result'))),
          h('tbody', {}, ...P.tests.map((t) => h('tr', {}, h('td', {}, t.name), h('td', { class: 'n' }, t.result))))),
        h('details', {}, h('summary', {}, 'All numbers as a table'),
          h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Place'), h('th', { class: 'n' }, 'Model'), h('th', { class: 'n' }, 'Recorded'))),
            h('tbody', {}, ...P.flows.map((f) => h('tr', {}, h('td', {}, `${f.name}, ${f.year}, m³/s`), h('td', { class: 'n' }, f.model.toFixed(0)), h('td', { class: 'n' }, f.seen.toFixed(0)))),
              ...P.depths.map((f) => h('tr', {}, h('td', {}, `${f.place}, 2016, m`), h('td', { class: 'n' }, f.model.toFixed(2)), h('td', { class: 'n' }, f.seen.toFixed(2)))),
              ...P.timing.map((f) => h('tr', {}, h('td', {}, f.what), h('td', { class: 'n' }, f.model), h('td', { class: 'n' }, f.seen)))))),
      ] : [h('p', { class: 'note' }, 'The table of checks did not load. Reload the page to try again.')]),
      ...(P?.totals ? [h('h3', {}, 'Is the dollar total right?'),
        h('p', {}, `The model's total for 2016 is $${P.totals.fine.toFixed(1)} million on 4 m cells and $${P.totals.coarse.toFixed(1)} million on 8 m cells. The National Weather Service recorded $22.4 million of property damage.`),
        h('p', { class: 'small' }, 'These are not the same measure. Ours is rebuilding cost plus contents in 2026 dollars. Trust the comparison between two plans more than the total.')] : []),
      h('h3', {}, 'What it leaves out'),
      h('ul', {},
        h('li', {}, 'Storm drains under the streets. Without them the model leaves puddles against houses on the hills that stayed dry. So damage is counted on the valley floor only: within 120 m of a stream and less than 4 m above it.'),
        h('li', {}, 'Real culverts. Their sizes were not in any open data we found, so each one is an open cut one grid cell wide (4 or 8 m), and wider on the lower stream. It has no roof to hold water back and never clogs. Most real culverts carry less.'),
        h('li', {}, 'Cars, debris and moving soil, which blocked bridges and dug holes in both floods.'),
        h('li', {}, 'What was built since. The ground is as surveyed in December 2018, after both floods. The county has since finished three storm ponds in this valley, and they are not in the model.'),
        h('li', {}, 'Dams that fail. In the model, water that tops a dam runs over it and the dam holds. A real bank of earth can wash out, and that could be worse than having no dam.'),
        h('li', {}, 'Dollar damage comes from building size and standard depth curves, not from claims. It is good for comparing plans, not for pricing one shop.'),
        h('li', {}, 'Building a dam also needs land, soil tests, a safety review and the consent of the people who live there.'),
        h('li', {}, 'The 3D view is a drawing. Heights are stretched, the ground 1.5 times and the buildings 1.35 times. Roof shapes, windows and colours are guesses, and trees are left out along the path of the flood so that the water can be seen. No number is read from the view.')),
      h('h3', {}, 'So what is it good for?'),
      h('p', {}, 'Trust it to show which ground matters more than other ground. Trust it less for dollar totals. Do not use it for safety decisions: it is a student project for exploring ideas.'),
      h('h3', {}, 'What the county is building'),
      h('p', { class: 'small' }, 'Howard County has its own flood plan for Ellicott City, with five ponds, wider culverts and a tunnel. Three of the ponds are finished and the tunnel is being dug. A review of the county’s 2017 study says that without tunnels at least 4 to 6 ft of water stays on lower Main Street, so dams are one part of an answer and not all of it. Nothing here says what the county should have done.'),
      h('h3', {}, 'Data and tools'),
      ...(REPO ? [h('p', {}, 'The ', link(REPO, 'code'), ', the ', link(`${REPO}/blob/main/docs/METHODS.md`, 'technical report'), ' and ', link(`${REPO}/blob/main/docs/SOURCES.md`, 'where every number came from'), ' are on GitHub.')] : []),
      h('p', { class: 'small' }, 'Elevation and lidar courtesy of the U.S. Geological Survey. Buildings, roads and streams ', link('https://www.openstreetmap.org/copyright', '© OpenStreetMap contributors'), ' and Overture Maps Foundation. Land cover © ESA WorldCover project 2021, contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium. Rain from the NOAA NEXRAD radar at Sterling, Virginia, matched to the Ellicott City gauge. For other towns: names from ', link('https://www.geonames.org', 'GeoNames'), ' (CC BY 4.0), ground from ', link('https://github.com/tilezen/joerd/blob/master/docs/attribution.md', 'Mapzen Terrain Tiles and its sources'), ' on AWS. 3D drawing by the ', link('https://playcanvas.com', 'PlayCanvas'), ' engine. Lettering: Overpass (SIL Open Font License). Licences of the code and the typeface: ', link('./licences.txt', 'licences.txt'), '.'),
    ],
    foot: [app.next('flood', 'Start again')],
    leave: () => app.playing(0),
  };
}
