/** Chapter 3: dams under a budget, chosen from the bucket map and checked by re-running the storm. */
import { type App, type Chapter, PLAY_SPEED, type PlansFile, VIEWS } from '../app.ts';
import { getBytes } from '../data.ts';
import { bars } from '../ui/charts.ts';
import { curve } from '../ui/curve.ts';
import { feet, h, usd } from '../ui/dom.ts';
import { DYE } from './rewind.ts';

const million = (v: number) => `$${(v / 1e6).toFixed(1)}M`, words = (v: number) => `$${(v / 1e6).toFixed(1)} million`;

const cents = (v: number) => `${Math.round(100 * v)} cents`;

export function catchChapter(app: App): Chapter {
  const { stage, player } = app, P = app.plans;
  let alive = true;
  if (!P) return { body: [h('h2', {}, 'Catch the water that does the harm.'), h('p', {}, 'The plans file did not load. Reload the page to try again.')], foot: [app.next('build', 'Build your own')] };

  stage.showWave(0);
  stage.showStain(0);
  app.bucket = null;
  player.flood = player.stain = player.wave = null;
  player.reset();
  app.timeline.root.hidden = true;
  const base = P.steps[0], ground = stage.groundFor(P.grid);
  let at = P.best, filming = 0;

  const dams = h('dd', {}), left = h('dd', {}), deep = h('dd', {}), cost = h('output', {});
  // The slider is money. The plan is the longest run of dams, in building order, that the money pays for.
  const most = Math.ceil(P.steps[P.best].cost / 1e6) * 1e6, afford = (m: number) => P.steps.reduce((a, q, i) => (i <= P.best && q.cost <= m + 1 ? i : a), 0);
  const slider = h('input', { type: 'range', min: 0, max: most / 1e6, step: 0.1, value: most / 1e6, id: 'budget' });
  const money = curve(P.steps.slice(0, P.best + 1).map((q) => ({ cost: q.cost, saved: base.damage - q.damage, count: q.count })), most);
  const spend = () => { const m = Number(slider.value) * 1e6; cost.textContent = m ? words(m) : 'nothing'; money.mark(at, m); return m; };

  const bedWith = (n: number) => {
    const z = ground.slice();
    for (const p of P.ponds.slice(0, n)) for (const k of p.cells) z[k] = Math.max(z[k], p.crest);
    return z;
  };
  const show = async () => {
    const n = at, step = P.steps[n], cut = Math.round(100 * (1 - step.damage / base.damage));
    slider.setAttribute('aria-valuetext', `${words(spend())}, ${step.count} dams, ${cut}% less damage`);
    dams.replaceChildren(String(step.count), h('small', {}, step.count ? `${words(step.cost)}, holding ${Math.round(step.storage / 1000).toLocaleString('en-US')} million litres` : 'none built'));
    left.replaceChildren(words(step.damage), h('small', {}, n ? `${cut}% less than ${words(base.damage)}` : 'with no dams'));
    deep.replaceChildren(`${step.depth.toFixed(1)} m`, h('small', {}, `${feet(step.depth)}${n ? `, was ${feet(base.depth)}` : ''}`));
    stage.setDams(P.ponds.slice(0, step.count).map((p) => ({ line: p.line, crest: p.crest })));
    const share = new Float32Array(app.town.buildings.length);
    for (const b in step.hurt) share[+b] = step.hurt[b] / 100;
    app.showShares(share, 1);
    let peak: Uint8Array;
    try { peak = await getBytes(step.peak); } catch {
      if (alive) note.replaceChildren(h('p', { class: 'note' }, 'The water for this budget did not download. Check the connection and move the slider again.'));
      return;
    }
    if (!alive || at !== n || player.flood) return; // a film may have started meanwhile
    note.replaceChildren();
    stage.setBed(P.grid, bedWith(step.count));
    stage.setWater(P.grid, peak, peak, -100 - n, -100 - n, 0);
    stage.showWater(1);
  };
  slider.addEventListener('input', () => {
    const n = afford(Number(slider.value) * 1e6), same = n === at && !player.flood;
    at = n;
    if (same) { spend(); return; } // more money, but not enough for the next dam
    stopFilm();
    void show();
  });

  const stopFilm = () => {
    filming++;
    app.playing(0);
    player.flood = null;
    player.reset();
    app.timeline.root.hidden = true;
    watch.disabled = false;
    watch.textContent = WATCH;
  };
  const WATCH = 'Play the storm with these dams';
  const watch = h('button', { type: 'button', class: 'btn', onclick: () => void playFilm() }, WATCH), note = h('div', { role: 'status' });
  const playFilm = async () => {
    if (player.flood) { stopFilm(); void show(); return; }
    const me = ++filming;
    at = P.best;
    slider.value = String(most / 1e6);
    watch.disabled = true;
    note.replaceChildren();
    try {
      await show();
      const film = await app.film(P.film);
      if (!alive || me !== filming) return; // the visitor moved on while it loaded
      watch.textContent = 'Back to the deepest water';
      player.flood = film;
      player.bed = bedWith(P.steps[at].count);
      player.reset();
      app.timeline.root.hidden = false;
      app.timeline.set(app.timelineOf(app.flood, film));
      player.onTime = (m) => { app.timeline.at(m); app.showHurt(film.head, m); };
      player.seek(20);
      app.playing(app.slow ? 0 : PLAY_SPEED);
    } catch {
      note.replaceChildren(h('p', { class: 'note' }, 'The recording did not download. Check the connection and press the button again.'));
    } finally {
      if (me === filming) watch.disabled = false;
    }
  };

  const T = P.test, spent = P.steps[P.best], saved = base.damage - spent.damage;
  const extra = (o: { cost: number; storage: number; count: number; worse: number }) => `${o.count} dams, ${million(o.cost)}, ${Math.round(o.storage / 1000)} million litres. ${o.worse > 10000 ? `Makes ${usd(o.worse)} of new damage somewhere else.` : 'Makes no new damage elsewhere.'}`;
  const rows = [{ name: 'Dry Run', value: saved, strong: true, more: `Found by search: ${P.floods} trial floods. ${extra(spent)}` },
    ...P.others.map((o) => ({ name: o.name, value: base.damage - o.damage, strong: false, more: `${o.note} ${extra(o)}` }))].sort((a, b) => b.value - a.value);
  const next = rows.filter((q) => !q.strong)[0], lead = saved - next.value;
  const verdict = lead > 5e4 ? `Dry Run avoids ${words(lead)} more than the next best way of spending the same money.` : lead < -5e4 ? `Here a simpler rule did better: "${next.name}" avoids ${words(-lead)} more for the same money.` : `"${next.name}" does about as well as Dry Run here.`;
  const change = Math.round(100 * (1 - T.after / T.before));
  const test = change >= 1 ? `cut the model's damage by ${change}%, from ${words(T.before)} to ${words(T.after)}` : change <= -1 ? `made the model's damage ${-change}% worse` : 'made almost no difference';
  const thin = app.proof?.flows.filter((f) => f.year === 2018 && f.model < 0.75 * f.seen).length;

  void show();
  if (!app.touched) void stage.rig.fly(VIEWS.all, 3);
  void DYE;

  return {
    body: [
      h('h2', {}, 'Catch the water that does the harm.'),
      h('p', {}, 'A dry dam stays empty until a storm. Then it holds water back and lets it out slowly through a pipe. Set a budget.'),
      h('div', { class: 'field' }, h('label', { for: 'budget' }, 'Budget', cost), slider, money.root),
      h('dl', { class: 'facts' }, h('div', {}, h('dt', {}, 'Damage'), left), h('div', {}, h('dt', {}, 'Dams'), dams), h('div', {}, h('dt', {}, 'Lower Main Street'), deep)),
      watch, note,
      h('h3', {}, 'How it chose them'),
      h('p', {}, `Dry Run found ${P.dams} dams that would fit, at ${P.places} places on these streams. One backward run prices them all. It then built the promising ones in the model and ran the whole storm again to check each change: ${P.floods} full floods.`),
      h('h3', {}, 'Would a simpler rule do as well?'),
      h('p', { class: 'small' }, `Damage avoided in the 2016 storm when about ${million(spent.cost)} is spent each way. Every plan gets pipes sized by the backward run.`),
      bars(rows.map((q) => ({ name: q.name, value: Math.max(0, q.value), text: q.value < 0 ? 'none' : million(q.value), strong: q.strong, more: q.more })), 'Damage avoided by each way of spending the money'),
      h('p', {}, verdict),
      ...(P.soak ? [
        h('h3', {}, 'Or let the car parks soak it up?'),
        h('p', {}, `The same backward run also prices the ground itself. The best ${(P.soak.area / 1e4).toFixed(1)} hectares of car park, rebuilt with permeable paving for ${words(P.soak.cost)}, would avoid ${usd(P.soak.saved)} of damage in this storm. That is ${cents(P.soak.saved / P.soak.cost)} for each dollar. The first dam avoids ${cents((base.damage - P.steps[1].damage) / P.steps[1].cost)}.`),
        h('p', { class: 'small' }, 'Permeable paving also cleans the water and works in every small shower, which this sum leaves out.'),
      ] : []),
      h('h3', {}, 'Does it work on a storm it never saw?'),
      h('p', {}, `The dams were chosen on the 2016 storm only. In the storm of 27 May 2018 they ${test}.${thin ? ' The model carries too little water in that storm, so take this as a rough answer.' : ''}`),
      h('h3', {}, 'Is it worth the money?'),
      h('p', {}, `In this one storm the dams avoid ${words(saved)} of damage and cost ${words(spent.cost)}. They would still be there for the next one, and lives are not in this sum.`),
      h('p', { class: 'small' }, 'This is a screening study by a student, not an engineering design. Land ownership, soils, dam safety and what the town wants are not in it. The ground is as surveyed in December 2018. Since then the county has finished three storm ponds in this valley, and they are not in the model.'),
    ],
    foot: [app.next('build', 'Build your own')],
    leave: () => {
      alive = false;
      app.playing(0);
      filming++;
      player.bed = null;
      app.timeline.root.hidden = false;
      stage.setDams([]);
    },
  };
}
export type { PlansFile };
