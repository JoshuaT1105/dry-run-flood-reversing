/** Chapter 5: model against record, checks of the backward run, limits, credits. */
import { type App, type Chapter, VIEWS } from '../app.ts';
import { pairs } from '../ui/charts.ts';
import { h, usd } from '../ui/dom.ts';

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
    more: 'Grey band: the uncertainty of 25% that the USGS gives for its estimate.',
  }));

  return {
    body: [
      h('h2', {}, 'Where it is right, and where it is not.'),
      h('p', {}, 'The model was tuned on the 2016 flood only. The 2018 flood is the test: same settings, and nothing was changed to make it fit.'),
      ...(P ? [
        h('h3', {}, 'Peak flow, July 2016'),
        pairs(flows(2016), 'm³/s', 'Peak flow in 2016, model and record', 200, [0, 50, 100, 150, 200]),
        h('h3', {}, 'Peak flow, May 2018, the test'),
        pairs(flows(2018), 'm³/s', 'Peak flow in 2018, model and record', 200, [0, 50, 100, 150, 200]),
        h('p', {}, P.verdict2018),
        h('h3', {}, 'Water at the door, July 2016'),
        pairs(P.depths.map((d) => ({ name: d.place, model: +d.model.toFixed(1), seen: +d.seen.toFixed(1), more: `County record: ${d.note}.` })), 'm', 'Water depth at ten addresses, model and record', 4, [0, 1, 2, 3, 4]),
        h('p', { class: 'small' }, P.verdictDepths),
        h('h3', {}, 'Is the backward run exact?'),
        h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Check'), h('th', { class: 'n' }, 'Result'))),
          h('tbody', {}, ...P.tests.map((t) => h('tr', {}, h('td', {}, t.name), h('td', { class: 'n' }, t.result))))),
        h('details', {}, h('summary', {}, 'All numbers as a table'),
          h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Place'), h('th', { class: 'n' }, 'Model'), h('th', { class: 'n' }, 'Recorded'))),
            h('tbody', {}, ...P.flows.map((f) => h('tr', {}, h('td', {}, `${f.name}, ${f.year}, m³/s`), h('td', { class: 'n' }, f.model.toFixed(0)), h('td', { class: 'n' }, f.seen.toFixed(0)))),
              ...P.depths.map((f) => h('tr', {}, h('td', {}, `${f.place}, 2016, m`), h('td', { class: 'n' }, f.model.toFixed(2)), h('td', { class: 'n' }, f.seen.toFixed(2)))),
              ...P.timing.map((f) => h('tr', {}, h('td', {}, f.what), h('td', { class: 'n' }, f.model), h('td', { class: 'n' }, f.seen)))))),
      ] : [h('p', { class: 'note' }, 'The table of checks did not load. Reload the page to try again.')]),
      h('h3', {}, 'What it leaves out'),
      h('ul', {},
        h('li', {}, 'Storm drains under the streets. Culverts are cut open to their measured or assumed width, and they never clog.'),
        h('li', {}, 'Cars, debris and moving soil, which blocked bridges and dug holes in both floods.'),
        h('li', {}, 'One setting, the width of the lower stream, was corrected to fit 2016 after an early 2018 run had been seen. No other setting was.'),
        h('li', {}, `The ground was surveyed in December 2018, after both floods. Some of it had changed.`),
        h('li', {}, 'Dollar damage comes from building size and standard depth curves, not from claims. It is good for comparing plans, not for pricing one shop.'),
        h('li', {}, 'Building a dam also needs land, soil tests, a safety review and the consent of the people who live there.')),
      h('p', {}, 'Dry Run is a student project for exploring ideas. Do not use it for safety decisions.'),
      h('h3', {}, 'What was here before'),
      h('p', { class: 'small' }, 'Howard County has its own flood plan for Ellicott City, with five ponds, wider culverts and a tunnel, and parts of it are already built. Nothing here says what the county should have done.'),
      h('h3', {}, 'Data and tools'),
      h('p', { class: 'small' }, 'Elevation and lidar courtesy of the U.S. Geological Survey. Buildings, roads and streams © OpenStreetMap contributors and Overture Maps Foundation. Land cover © ESA WorldCover project 2021, contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium. Rain from the NOAA NEXRAD radar at Sterling, Virginia, matched to the Ellicott City gauge. 3D drawing by the ', link('https://playcanvas.com', 'PlayCanvas'), ' engine. Lettering: Overpass.'),
      h('p', { class: 'small' }, `Model total for 2016: ${usd(app.flood.head.damage)}. The National Weather Service recorded $22.4 million of property damage.`),
    ],
    foot: [app.next('flood', 'Start again')],
    leave: () => app.playing(0),
  };
}
