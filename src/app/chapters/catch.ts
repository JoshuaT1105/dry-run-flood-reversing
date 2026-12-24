/** Chapter 3: dams under a budget, chosen from the bucket map and checked by re-running the storm. */
import { type App, type Chapter, PLAY_SPEED, type PlansFile, VIEWS } from '../app.ts';
import { getBytes } from '../data.ts';
import { bars } from '../ui/charts.ts';
import { feet, h, usd } from '../ui/dom.ts';
import { DYE } from './rewind.ts';

const million = (v: number) => `$${(v / 1e6).toFixed(v < 9.95e6 ? 1 : 0)}M`;

export function catchChapter(app: App): Chapter {
  const { stage, player } = app, P = app.plans;
  let alive = true;
  if (!P) return { body: [h('h2', {}, 'Catch the water that does the harm.'), h('p', {}, 'The plans file did not load. Reload the page to try again.')], foot: [app.next('build', 'Build your own')] };

  stage.showWave(0);
  stage.showStain(0);
  app.bucket = null;
  player.stain = player.wave = null;
  app.timeline.root.hidden = true;
  const base = P.steps[0], ground = stage.groundFor(P.grid);
  let at = P.best, mode: 'peak' | 'map' = 'peak';

  const dams = h('dd', {}), left = h('dd', {}), deep = h('dd', {}), cost = h('output', {});
  const slider = h('input', { type: 'range', min: 0, max: P.steps.length - 1, step: 1, value: at, id: 'budget', 'aria-describedby': 'budget-now' });

  const bedWith = (n: number) => {
    const z = ground.slice();
    for (const p of P.ponds.slice(0, n)) for (const k of p.cells) z[k] = Math.max(z[k], p.crest);
    return z;
  };
  const show = async () => {
    const n = at, step = P.steps[n], cut = Math.round(100 * (1 - step.damage / base.damage));
    cost.textContent = step.count ? usd(step.cost) : 'nothing built';
    slider.setAttribute('aria-valuetext', `${usd(step.cost)}, ${step.count} dams, ${cut}% less damage`);
    dams.replaceChildren(String(step.count), h('small', {}, `holding ${Math.round(step.storage / 1000).toLocaleString('en-US')} million litres`));
    left.replaceChildren(usd(step.damage), h('small', {}, n ? `${cut}% less than ${usd(base.damage)}` : 'with no dams'));
    deep.replaceChildren(`${step.depth.toFixed(1)} m`, h('small', {}, `${feet(step.depth)}${n ? `, was ${feet(base.depth)}` : ''}`));
    stage.setDams(P.ponds.slice(0, step.count).map((p) => ({ line: p.line, crest: p.crest })));
    const share = new Float32Array(app.town.buildings.length);
    for (const b in step.hurt) share[+b] = step.hurt[b] / 100;
    app.showShares(share, 1);
    const peak = await getBytes(step.peak);
    if (!alive || at !== n) return;
    if (mode === 'peak') {
      player.flood = null;
      player.reset();
      stage.setBed(P.grid, bedWith(step.count));
      stage.setWater(P.grid, peak, peak, -100 - n, -100 - n, 0);
      stage.showWater(1);
    }
  };
  slider.addEventListener('input', () => { at = Number(slider.value); stopFilm(); void show(); });

  const stopFilm = () => { app.playing(0); app.timeline.root.hidden = true; mode = 'peak'; watch.textContent = WATCH; };
  const WATCH = 'Play the storm with these dams';
  const watch = h('button', { type: 'button', class: 'btn', onclick: () => void playFilm() }, WATCH);
  const playFilm = async () => {
    if (!app.timeline.root.hidden) { stopFilm(); void show(); return; }
    at = P.best;
    slider.value = String(at);
    await show();
    watch.disabled = true;
    const film = await app.film(P.film);
    watch.disabled = false;
    if (!alive) return;
    watch.textContent = 'Back to the deepest water';
    player.flood = film;
    player.bed = bedWith(P.steps[at].count);
    player.reset();
    app.timeline.root.hidden = false;
    app.timeline.set(app.timelineOf(app.flood, film));
    player.onTime = (m) => { app.timeline.at(m); app.showHurt(film.head, m); };
    player.seek(20);
    app.playing(app.slow ? 0 : PLAY_SPEED);
  };

  const T = P.test, spent = P.steps[P.best];
  const rows = [{ name: 'Dry Run', value: base.damage - spent.damage, cost: spent.cost, storage: spent.storage, strong: true, note: 'Chosen from the backward run, then checked by re-running the storm.' },
    ...P.others.map((o) => ({ name: o.name, value: base.damage - o.damage, cost: o.cost, storage: o.storage, strong: false, note: o.note }))].sort((a, b) => b.value - a.value);

  void show();
  if (!app.touched) void stage.rig.fly(VIEWS.all, 3);
  void DYE;

  return {
    body: [
      h('h2', {}, 'Catch the water that does the harm.'),
      h('p', {}, `A dry dam holds storm water back and lets it out slowly through a pipe. Dry Run found ${P.sites.toLocaleString('en-US')} places on these streams where one would fit, priced them all from the one backward run, then re-ran the whole storm to check each choice.`),
      h('div', { class: 'field' }, h('label', { for: 'budget' }, 'Budget', h('span', { id: 'budget-now' }, cost)), slider),
      h('dl', { class: 'facts' }, h('div', {}, h('dt', {}, 'Damage'), left), h('div', {}, h('dt', {}, 'Dams'), dams), h('div', {}, h('dt', {}, 'Lower Main Street'), deep)),
      watch,
      h('h3', {}, 'Would a simpler rule do as well?'),
      h('p', { class: 'small' }, `Damage avoided in the 2016 storm when about ${million(spent.cost)} is spent by each rule.`),
      bars(rows.map((r) => ({ name: r.name, value: Math.max(0, r.value), text: million(Math.max(0, r.value)), strong: r.strong, more: `${r.note} ${million(r.cost)}, ${Math.round(r.storage / 1000)} million litres.` })), 'Damage avoided by each way of spending the money'),
      h('h3', {}, 'Does it work on a storm it never saw?'),
      h('p', {}, `The dams were chosen using the 2016 storm only. In the storm of 27 May 2018 they cut damage from ${usd(T.before)} to ${usd(T.after)}.`),
      h('p', { class: 'small' }, 'This is a screening study by a student, not an engineering design. Land ownership, soils, dam safety and what the town wants are not in it.'),
    ],
    foot: [app.next('build', 'Build your own')],
    leave: () => {
      alive = false;
      app.playing(0);
      player.bed = null;
      app.timeline.root.hidden = false;
      stage.setDams([]);
    },
  };
}
export type { PlansFile };
