/** Chapter 4: place dams by hand, change the storm, and run the real model on this computer. */
import { type App, type Chapter, VIEWS } from '../app.ts';
import { h } from '../ui/dom.ts';
import { address, hashOf, type Plan, planIn } from '../link.ts';
import { inEllicott } from '../mapfile.ts';
import { bench, type BenchPlace } from './bench.ts';
import { DYE, dyeLegend } from './rewind.ts';

/** Kept between visits to the chapter. */
const kept: Pick<BenchPlace, 'dams' | 'bare'> = { dams: [], bare: new Map() };
let storm = '2016', scale = 1;
/** Dams asked for that are not set yet: the visitor may leave while the model starts, and come back. */
let due: Plan | null = null;

export function buildChapter(app: App): Chapter {
  const { stage, player, live } = app;
  app.bucket = null;
  player.play(0);
  player.stain = player.wave = null;
  player.onTime = null;
  app.timeline.root.hidden = true;
  stage.showWave(0);
  stage.showStain(0);
  stage.showDamage(0);

  // A link, or the Catch chapter, may ask for a storm and dams.
  const link = planIn(location.hash), broken = !app.ask && !link && location.hash.startsWith('#build/');
  if (app.ask) address(hashOf(app.ask));
  const asked = app.ask ?? link ?? due;
  app.ask = null;
  due = asked;
  if (asked) { storm = asked.storm; scale = asked.scale; }

  const scaleOut = h('output', {});
  const scaleIn = h('input', { type: 'range', id: 'rain', min: 0.6, max: 1.4, step: 0.02, value: scale, 'aria-describedby': 'rain-note' });
  const word = () => {
    const pc = Math.round(100 * (scale - 1));
    scaleOut.textContent = pc ? `${Math.abs(pc)}% ${pc > 0 ? 'more' : 'less'}` : 'as recorded';
  };
  scaleIn.addEventListener('input', () => { scale = Number(scaleIn.value); word(); });
  scaleIn.addEventListener('change', () => { b.moved(); guide(); });
  word();
  const pick = (id: string, name: string) => {
    const i = h('input', { type: 'radio', name: 'storm', value: id });
    i.checked = id === storm;
    i.addEventListener('change', () => { storm = id; b.moved(); guide(); });
    return h('label', {}, i, name);
  };

  // Until the first run, the recorded price map of the 2016 storm shows where to look.
  let alive = true, fresh = true;
  const guide = () => {
    if (!fresh) return;
    const on = storm === '2016' && Math.abs(scale - 1) < 0.005;
    hint.hidden = !on;
    if (!on) { stage.showStain(0); app.bucket = null; return; }
    void app.loadBucket().then((m) => {
      if (!alive || !fresh || hint.hidden) return;
      stage.setStain(m.grid, m.map, m.map, -10, -10, 0);
      stage.showStain(1, DYE.lo, DYE.hi);
      app.bucket = m;
    }, () => { hint.hidden = true; });
  };
  const hint = h('div', {}, h('p', {}, 'Dark ground is where rain costs most. Try a dam on the stream below it.'), dyeLegend());

  const b = bench(app, {
    dams1st: true, began: () => { fresh = false; hint.hidden = true; },
    stage, live, ...kept, tallest: 4, load: asked?.dams, lost: asked ? asked.lost : broken ? -1 : 0, loaded: () => { due = null; }, plan: app.plans?.live, whole: app.plans?.ponds.length, hash: (dams) => hashOf({ storm: storm as '2016' | '2018', scale, dams }),
    view: { x: 2150, y: 3400, dist: 5200, yaw: 290, pitch: 47 }, close: VIEWS.valley,
    at: inEllicott, town: 'Ellicott City, Maryland',
    street: { name: 'Lower Main Street', x: 3228, y: 3290 },
    storm: () => ({
      key: `${storm} ${scale.toFixed(2)}`, run: storm, scale, minutes: storm === '2016' ? 145 : 200, start: app.town.file.storms.storms[storm].start_minute,
      rain: app.meanRain(storm).map((v) => v * scale),
    }),
    streams: () => {
      // Streams running but still in their beds.
      player.flood = app.flood;
      player.reset();
      stage.showWater(1);
      player.seek(54);
    },
    controls: [
      h('div', { class: 'field' }, h('div', { class: 'choice', role: 'radiogroup', 'aria-label': 'Storm' }, pick('2016', 'July 2016'), pick('2018', 'May 2018'))),
      h('div', { class: 'field' }, h('label', { for: 'rain' }, 'Rain', scaleOut), scaleIn,
        h('p', { class: 'small', id: 'rain-note' }, 'Warmer air holds about 7% more water for each degree Celsius.')),
    ],
  });
  guide();
  if (!app.touched) void stage.rig.fly({ x: 2150, y: 3400, dist: 4300, yaw: 290, pitch: 47 }, 3);

  return {
    body: [
      h('h2', {}, 'Your turn. Where would you put them?'),
      h('p', {}, `${app.finger ? 'Tap a stream to see the dam that fits, tap again to build it' : 'Point at a stream to see the dam that fits, click to build it'}, then run the storm.`),
      hint,
      ...b.parts,
      h('p', { class: 'small' }, 'Dry Run picks the pipe of each dam you set: with the pool full, it lets through about a quarter of a rough 2016 peak flow from the land above.'),
      h('p', { class: 'small' }, 'Nothing here is recorded: the flood model runs on your own graphics card, on 8 m cells. The recorded runs and the first price map use 4 m cells, so the totals differ, and so can the answer to which dams work best: one set that took 20% off the damage on 8 m cells took only 10.5% off on 4 m cells. Use this to explore, not to choose.'),
    ],
    foot: [b.go, app.next('anywhere', 'Try another town', 'btn plain')],
    leave: () => { alive = false; b.leave(); app.timeline.root.hidden = false; },
  };
}
