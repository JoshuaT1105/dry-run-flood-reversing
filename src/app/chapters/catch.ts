/** Chapter 3: dams under a budget, chosen from the price map and checked by re-running the storm. */
import { type App, type Chapter, PLAY_SPEED, type PlansFile, VIEWS } from '../app.ts';
import { getBytes } from '../data.ts';
import { bars, stormLines } from '../ui/charts.ts';
import { curve } from '../ui/curve.ts';
import { against, count, feet, h, s, usd } from '../ui/dom.ts';
import { shorter } from './bench.ts';
import { DYE } from './rewind.ts';

const million = (v: number) => `$${(v / 1e6).toFixed(1)}M`, words = (v: number) => `$${(v / 1e6).toFixed(1)} million`;

/** a short piece of the line it explains */
const swatch = (dashed = false) => s('svg', { viewBox: '0 0 22 8', width: 22, height: 8, 'aria-hidden': 'true' }, s('line', { x1: 0, x2: 22, y1: 4, y2: 4, stroke: dashed ? '#5d6f74' : '#00739e', 'stroke-width': 2, ...(dashed && { 'stroke-dasharray': '5 3' }) }));

const cents = (v: number) => count(Math.max(0, Math.round(100 * v)), 'cent');
const fold = (title: string, ...kids: (Node | false | null | undefined)[]) => h('details', {}, h('summary', {}, title), ...kids.filter((k): k is Node => !!k));

/** What the best simple rule did on an earlier list of dams, those that fit the 8 m ground, built on 4 m cells: docs/METHODS.md, section 4. */
const EARLIER = { saved: 2.4e6, cost: 17.7e6 };

export function catchChapter(app: App): Chapter {
  const { stage, player } = app, P = app.plans;
  let alive = true;
  if (!P) return { body: [h('h2', {}, 'Catch the water that does the harm.'), h('p', {}, 'The plans file did not load. Reload the page to try again.')], foot: [app.next('build', 'Build your own')] };

  stage.showWave(0);
  app.bucket = null;
  player.flood = player.stain = player.wave = null;
  player.reset();
  app.timeline.root.hidden = true;
  const base = P.steps[0], ground = stage.groundFor(P.grid);
  let at = P.best, filming = 0, lost = -1;

  const dams = h('dd', {}), left = h('dd', {}), deep = h('dd', {}), cost = h('output', {});
  // The slider is money. The plan is the longest run of dams, in building order, that the money pays for.
  const most = Math.ceil(P.steps[P.best].cost / 1e6) * 1e6, afford = (m: number) => P.steps.reduce((a, q, i) => (i <= P.best && q.cost <= m + 1 ? i : a), 0);
  const slider = h('input', { type: 'range', min: 0, max: most / 1e6, step: 0.1, value: most / 1e6, id: 'budget' });
  const money = curve(P.steps.slice(0, P.best + 1).map((q) => ({ cost: q.cost, saved: base.damage - q.damage, count: q.count })), most, P.rival?.steps.map((q) => ({ cost: q.cost, saved: base.damage - q.damage, count: q.count })));
  const key = P.rival && h('div', { class: 'keys' }, h('span', {}, swatch(), 'Dry Run'), h('span', {}, swatch(true), P.rival.name));
  const spend = () => {
    const m = Number(slider.value) * 1e6, q = P.steps[at];
    cost.textContent = m ? words(m) : 'nothing';
    money.mark(at, m);
    slider.setAttribute('aria-valuetext', `${words(m)}, ${count(q.count, 'dam')}, damage ${against(q.damage, base.damage)} with no dams`);
  };

  const bedWith = (n: number) => {
    const z = ground.slice();
    for (const p of P.ponds.slice(0, n)) for (const k of p.cells) z[k] = Math.max(z[k], p.crest);
    return z;
  };

  // What lies on the ground: the price of rain that led to these places, or the damage and the deepest water.
  let priced = true, map: Awaited<ReturnType<App['loadBucket']>> | null = null;
  const fetchMap = () => app.loadBucket().then((m) => { map = m; if (note.textContent!.includes('price map')) note.replaceChildren(); if (alive) lay(); }, () => {
    priced = false;
    if (!alive) return;
    lay();
    note.replaceChildren(h('p', { class: 'note' }, 'The price map did not download. Check the connection, then choose "Price of rain" again.'));
  });
  const pick = (v: boolean) => h('input', { type: 'radio', name: 'ground', checked: v === priced, onchange: () => { priced = v; lay(); if (v && !map) void fetchMap(); } });
  const byPrice = pick(true), byWater = pick(false);
  const lay = () => {
    byPrice.checked = priced;
    byWater.checked = !priced;
    const on = priced && !!map;
    if (on) stage.setStain(map!.grid, map!.map, map!.map, -10, -10, 0);
    stage.showStain(on ? 1 : 0, DYE.lo, DYE.hi);
    stage.showDamage(on ? 0 : 1);
    app.bucket = on ? map : null;
  };
  const pins = (n: number) => stage.setDams(P.ponds.slice(0, n).map((p) => ({ line: p.line, crest: p.crest })));

  let landed = false;
  const show = async (drop = false) => {
    const n = at, step = P.steps[n];
    if (!drop) landed = true;
    lost = -1;
    spend();
    dams.replaceChildren(String(step.count), h('small', {}, step.count ? `${words(step.cost)}, holding ${Math.round(step.storage / 1000).toLocaleString('en-US')} million litres` : 'none built'));
    left.replaceChildren(words(step.damage), h('small', {}, n ? `${against(step.damage, base.damage)} ${words(base.damage)}${step.worse >= 1000 ? `, with ${usd(step.worse)} of new damage in other places` : ''}` : 'with no dams'));
    deep.replaceChildren(feet(step.depth), h('small', {}, `${step.depth.toFixed(1)} m${n ? `, was ${feet(base.depth)}` : ''}`));
    if (!drop) pins(step.count);
    const share = new Float32Array(app.town.buildings.length);
    for (const b in step.hurt) share[+b] = step.hurt[b] / 100;
    app.showShares(share, priced && map ? 0 : 1);
    let peak: Uint8Array;
    try { peak = await getBytes(step.peak); } catch {
      if (!alive || at !== n) return; // a late failure for a budget already left behind
      lost = n;
      note.replaceChildren(h('p', { class: 'note' }, 'The water for this budget did not download. Check the connection and move the slider again.'));
      return;
    }
    if (!alive || at !== n || player.flood) return; // a film may have started meanwhile
    note.replaceChildren();
    stage.setBed(P.grid, bedWith(step.count));
    stage.setWater(P.grid, peak, peak, -100 - n, -100 - n, 0);
    stage.showWater(1);
  };
  /** The dams come down on the price map one after another, in the order they would be built. */
  const arrive = async () => {
    await Promise.race([fetchMap(), new Promise((r) => setTimeout(r, 4000))]);
    if (!alive) return;
    const n = at;
    for (let i = 1; i <= n && alive && !landed; i++) {
      pins(i);
      if (!app.slow) await new Promise((r) => setTimeout(r, Math.min(450, 3600 / n)));
    }
  };
  slider.addEventListener('input', () => {
    const n = afford(Number(slider.value) * 1e6), same = n === at && n !== lost && !player.flood;
    at = n;
    if (same) { spend(); return; } // more money, but not enough for the next dam
    stopFilm();
    void show();
  });

  /** The film goes to two dams on the Tiber Branch, where the pools can be seen filling. */
  let near = false;
  const stopFilm = () => {
    filming++;
    if (near && !app.touched) void stage.rig.fly(VIEWS.all, 2.5);
    near = false;
    app.playing(0);
    player.flood = null;
    player.reset();
    app.timeline.root.hidden = true;
    watch.disabled = false;
    watch.textContent = WATCH;
  };
  const WATCH = 'Play the storm', CLOSE = 'Close the film';
  const watch = h('button', { type: 'button', class: 'btn plain', onclick: () => void playFilm() }, WATCH), note = h('div', { role: 'status' });
  /** An answer to the button at the foot, which may be far from the note. */
  const tell = (e: HTMLElement) => { note.replaceChildren(e); note.scrollIntoView({ block: 'nearest' }); };
  const playFilm = async () => {
    if (player.flood) { stopFilm(); void show(); return; }
    const me = ++filming, other = at !== P.best;
    at = P.best;
    slider.value = String(most / 1e6);
    watch.disabled = true;
    note.replaceChildren();
    priced = false;
    lay();
    try {
      await show();
      const film = await app.film(P.film);
      if (!alive || me !== filming) return; // the visitor moved on while it loaded
      watch.textContent = CLOSE;
      player.flood = film;
      player.bed = bedWith(P.steps[at].count);
      player.reset();
      app.timeline.root.hidden = false;
      app.timeline.set(app.timelineOf(app.flood, film));
      player.onTime = (m) => { app.timeline.at(m); app.showHurt(film.head, m, priced && map ? 0 : 1); };
      player.seek(app.slow ? app.peakMinute() : 20);
      if (!app.touched) { near = true; void stage.rig.fly({ ...VIEWS.pools, dist: matchMedia('(max-width: 860px)').matches ? 2100 : 1500 }, 3); }
      app.playing(app.slow ? 0 : PLAY_SPEED);
      const all = other ? `The recording is of all ${count(P.steps[P.best].count, 'dam')}, so the budget is back at ${words(most)}. ` : '';
      if (app.slow) tell(h('p', { class: 'small' }, `${all}This is the storm at its height. Press Play below the model to run it, or drag the time.`));
      else if (all) tell(h('p', { class: 'small' }, all));
    } catch {
      if (alive && me === filming) tell(h('p', { class: 'note' }, 'The recording did not download. Check the connection and press the button again.'));
    } finally {
      if (me === filming) watch.disabled = false;
    }
  };

  const T = P.test, spent = P.steps[P.best], saved = base.damage - spent.damage, Q = app.stress, W = app.tunnel;
  const extra = (o: { cost: number; storage: number; count: number; worse: number }) => `${count(o.count, 'dam')}, ${million(o.cost)}, ${Math.round(o.storage / 1000)} million litres. ${o.worse >= 500 ? `Adds ${usd(o.worse)} of new damage where water ends up more than 5 cm deeper.` : 'No new damage at any wall where water ends up more than 5 cm deeper.'}`;
  const rows = [{ name: `Dry Run, ${million(spent.cost)}`, value: saved, strong: true, more: `Found by search. ${extra(spent)}` },
    ...P.others.map((o) => ({ name: `${o.name}, ${million(o.cost)}`, value: base.damage - o.damage, strong: false, more: `${o.note} ${extra(o)}` }))].sort((a, b) => b.value - a.value);
  // On the fine grid no two plans cost quite the same. To call it better, the part of our plan that costs no more than
  // the rule has to win. To call the rule better, it has to beat the part of ours that costs at least as much.
  const under = (c: number) => P.steps[afford(c)].damage, over = (c: number) => (P.steps.find((q, i) => i <= P.best && q.cost >= c - 1) ?? spent).damage;
  const rival = P.others.map((o) => ({ name: o.name, lead: o.damage - under(o.cost), lag: over(o.cost) - o.damage })).sort((a, b) => a.lead - b.lead)[0];
  const verdict = rival.lead > 5e4 ? `With the full budget, for the same money or less, Dry Run avoids at least ${usd(rival.lead)} more than each of these rules.` : rival.lag > 5e4 ? `Here a simpler rule did better: "${rival.name}" avoids ${usd(rival.lag)} more for no more money.` : `"${rival.name}" does about as well as Dry Run here.`;
  // The same comparison with half the money, where choosing well matters more.
  const theirs = P.rival?.half, early = theirs ? ` With half the money, Dry Run avoids ${usd(base.damage - under(spent.cost / 2))} and "${P.rival!.name}" ${usd(Math.max(0, base.damage - theirs.damage))}.` : '';
  // Why the curve is flat for so long, and where the rule's line crosses it.
  const jump = P.steps.slice(1, P.best + 1).map((q, i) => ({ dam: i + 1, from: P.steps[i].cost, to: q.cost })).sort((a, b) => b.to - b.from - (a.to - a.from))[0];
  const bought = (l: { cost: number; damage: number }[], m: number) => l.filter((q) => q.cost <= m + 1).at(-1)!.damage, both = P.rival ? [...P.steps, ...P.rival.steps].map((q) => q.cost).filter((c) => c <= spent.cost).sort((a, b) => a - b) : [];
  const behind = both.flatMap((c, i) => (i + 1 < both.length && bought(P.rival!.steps, c) < bought(P.steps, c) - 1 ? [`${million(c)} to ${million(both[i + 1])}`] : []));
  const steps = `There is one plan here, made for the full budget. A smaller budget buys its first dams, and we did not search again for each amount.${jump.to - jump.from > 0.25 * spent.cost ? ` Dam ${jump.dam} alone costs ${million(jump.to - jump.from)}, so from ${million(jump.from)} to ${million(jump.to)} nothing more is bought.` : ''}${behind.length ? ` "${P.rival!.name}" is ahead from ${behind.join(' and from ')}.` : ''}`;
  const ahead = Q ? Q.hold.filter((q) => q.rule - q.plan > 5e4).length : 0;
  const held = Q && P.rival ? `We also changed the model and ran both again on the same budget, with ${Q.hold.map((q) => q.name).join(', ').replace(/, ([^,]*)$/, ' and with $1').replace(/, /g, ', with ')}. ${ahead === Q.hold.length ? `Dry Run stayed ahead of "${P.rival.name}" every time.` : ahead ? `Dry Run stayed ahead of "${P.rival.name}" in ${ahead} of ${Q.hold.length}.` : `Dry Run did not stay ahead of "${P.rival.name}".`}` : '';

  const change = Math.round(100 * (1 - T.after / T.before));
  const test = change >= 1 ? `cut the model's damage by ${change}%, from ${words(T.before)} to ${words(T.after)}` : change <= -1 ? `made the model's damage ${-change}% worse` : 'made almost no difference';
  const topped = (year: 2016 | 2018) => (tops(year) === P.ponds.length ? `all ${count(P.ponds.length, 'dam')}` : `${tops(year)} of the ${count(P.ponds.length, 'dam')}`);
  const tops = (year: 2016 | 2018) => P.ponds.filter((p) => p.over[year] > 0.05).length, high = P.ponds.map((p) => p.height), size = Math.min(...high) === Math.max(...high) ? `${high[0]} m` : `${Math.min(...high)} to ${Math.max(...high)} m`;
  const moved = (w: number) => (w >= 500 ? usd(w) : 'nothing');
  const thin = app.proof?.flows.filter((f) => f.year === 2018 && f.model < 0.75 * f.seen).length;

  // Is it worth it? The first dams that do most of the good, and how often such a storm would have to come.
  const most60 = P.steps.findIndex((q, i) => i > 0 && base.damage - q.damage >= 0.6 * saved), few = P.steps[most60];
  const bank = P.ponds.reduce((a, p) => a + p.cost - 330 * p.volume, 0), range = (perM3: number) => bank + perM3 * spent.storage;
  const avoided = (v: number) => ({ value: Math.max(0, base.damage - v), text: base.damage - v > 5e4 ? million(base.damage - v) : 'none' });
  const does = (gain: number, of: number) => (gain > 5e4 ? `avoid ${usd(gain)} of ${usd(of)}` : gain < -5e4 ? `add ${usd(-gain)} to ${usd(of)}` : `make almost no difference to ${usd(of)}`);
  /** The width of a round pipe that lets this much through, if six tenths of its opening count. */
  const pipe = (cda: number) => Math.sqrt((4 * cda) / 0.6 / Math.PI);
  const small = Q?.storms.filter((q) => q.before > 1e5).slice(0, 2) ?? [];

  void show(true);
  void arrive();
  if (!app.touched) void stage.rig.fly(VIEWS.all, 3);

  return {
    body: [
      h('h2', {}, 'Catch the water that does the harm.'),
      h('p', {}, `A dry dam is a bank of earth, here ${size} high, across a stream. In a storm it holds water back and lets it out slowly through a pipe. Set a budget.`),
      h('div', { class: 'field' }, h('label', { for: 'budget' }, 'Budget', cost), slider, money.root, ...(key ? [key] : [])),
      h('dl', { class: 'facts' }, h('div', {}, h('dt', {}, 'Damage'), left), h('div', {}, h('dt', {}, 'Dams'), dams), h('div', {}, h('dt', {}, 'Lower Main Street'), deep)),
      h('div', { class: 'field' }, h('div', { class: 'choice', role: 'radiogroup', 'aria-label': 'Shown on the ground' }, h('label', {}, byPrice, 'Price of rain'), h('label', {}, byWater, 'Deepest water'))),
      note,
      h('h3', {}, 'Is it worth the money?'),
      h('p', {}, `All ${count(spent.count, 'dam')} would cost about ${words(spent.cost)} and avoid ${words(saved)} of damage in this storm, ${Math.round((100 * saved) / base.damage)}% of it. They would have to meet about ${Math.round(spent.cost / saved)} storms like this one to avoid as much damage as they cost, so this storm alone does not justify them. Smaller storms would add to the saving, but we have not worked out an average year. Lives are not in this sum.`),
      h('p', {}, `${most60 > 0 && most60 < P.best ? `The first ${few.count === 1 ? 'dam' : `${few.count} dams`} would cost ${words(few.cost)} and do ${Math.round((100 * (base.damage - few.damage)) / saved)}% of the good. ` : ''}On their own the dams would not have kept this street dry.`),
      ...(Q && small.length ? [
        h('h3', {}, 'What about smaller storms?'),
        stormLines([...Q.storms, { inches: Q.gauge, before: base.damage, after: spent.damage }]),
        h('p', {}, small.map((q, i) => `${i ? 'With' : 'In a storm like this one but with only'} ${q.inches} inches${i ? '' : ' of rain'} the dams ${does(q.before - q.after, q.before)}${i ? '' : ' of damage'}.`).join(' ')),
        h('p', { class: 'small' }, 'These are scaled copies of the 2016 storm. The model was never checked on storms this small, and it has no storm drains, so it may count too much damage in them.'),
      ] : []),
      h('h3', {}, 'Would a simpler rule do as well?'),
      h('p', { class: 'small' }, `Damage avoided in the 2016 storm when about ${million(spent.cost)} is spent each way. All of them choose from the same dams. Dry Run has two advantages: it chose its dams with full floods of this same storm, and it adjusted its pipes the same way. The rules were not tried on the 2018 storm.`),
      bars(rows.map((q) => ({ name: q.name, value: Math.max(0, q.value), text: q.value < 0 ? 'none' : million(q.value), strong: q.strong, more: q.more })), 'Damage avoided by each way of spending the money'),
      h('p', {}, verdict + early),
      h('p', { class: 'small' }, `The lead is not large. An earlier run of "Cheapest storage first" chose from a coarser list of dams and avoided ${million(EARLIER.saved)} for ${million(EARLIER.cost)}.`),
      h('p', { class: 'small' }, steps),
      ...(held ? [h('p', { class: 'small' }, held)] : []),
      ...(W ? [
        h('h3', {}, 'And the tunnel the county is digging?'),
        h('p', {}, `Howard County is digging a tunnel that can carry ${Math.round(W.capacity)} m³ of water a second from the Hudson Branch to the Patapsco River. We took up to that much water out of the model at the two places where the county says it will go in.`),
        bars([
          { name: 'These dams', ...avoided(spent.damage), strong: true, more: `Damage falls from ${words(base.damage)} to ${words(spent.damage)}.` },
          { name: 'The tunnel', ...avoided(W.tunnel[2016].damage), strong: false, more: `Damage falls from ${words(base.damage)} to ${words(W.tunnel[2016].damage)}. Lower Main Street is ${feet(W.tunnel[2016].depth)} deep.` },
          { name: 'Both', ...avoided(W.both[2016].damage), strong: false, more: `Damage falls from ${words(base.damage)} to ${words(W.both[2016].damage)}. Lower Main Street is ${feet(W.both[2016].depth)} deep.` },
        ], 'Damage avoided in the 2016 storm by the dams, the tunnel and both'),
        h('p', {}, `The tunnel does far more, and it costs far more: over $250 million in the county's report of February 2026.${W.tunnel[2016].damage - W.both[2016].damage > 5e4 ? ` Added to the tunnel, these dams avoid another ${usd(W.tunnel[2016].damage - W.both[2016].damage)}.` : ''}`),
        h('p', { class: 'small' }, 'Our two inlets are plain pits in the stream bed. The county\'s real inlets are more complicated and may catch more or less.'),
      ] : []),
      h('h3', {}, 'What else should you know?'),
      h('p', {}, `In the 2018 storm, which the search never saw, the same dams ${test}.${thin ? ' The model carries too little water in that storm, so take this as a rough answer.' : ''} ${tops(2016) ? `In the 2016 storm water runs over the top of ${topped(2016)}.` : 'In the 2016 storm no dam is topped.'}`),
      fold('The dams, one by one',
        h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Dam'), ...['Height, m', 'Holds, million litres', 'Pipe, m', 'Water over the top, m', 'Cost'].map((v) => h('th', { class: 'n' }, v)))),
          h('tbody', {}, ...P.ponds.map((p, i) => h('tr', {}, h('td', {}, i + 1), ...[p.height, (p.volume / 1000).toFixed(1), pipe(p.cda).toFixed(1), p.over[2016] > 0.05 ? p.over[2016].toFixed(1) : 'none', million(p.cost)].map((v) => h('td', { class: 'n' }, v)))))),
        h('p', { class: 'small' }, `Water over the top is for the 2016 storm. The pipe is the width of one round pipe that lets about as much through. All the dams together hold ${Math.round(spent.storage / 1000)} million litres${P.rain ? `, about ${Math.round((100 * spent.storage) / P.rain)}% of the rain that fell on the valley` : ''}.`),
        h('p', { class: 'small' }, `The cost rule is $330 for each m³ a dam holds, plus the earth in the bank. Two finished ponds in the county cost about $290 and $340 for each m³. Reports on a third disagree, from about $220 to $470. At those two prices this whole plan would cost ${words(range(220))} or ${words(range(470))}.`)),
      fold('How it chose them',
        h('p', { class: 'small' }, `Dry Run found ${P.dams} dams that would fit, at ${P.places} places on these streams. One backward run estimates how much damage each of them would avoid. The promising ones were then built in the model and the whole storm was run again for each. That took at least ${P.floods} full floods and ${P.backs} backward runs, counting putting the dams in order and testing the simpler rules.`)),
      fold('How it does on a storm it never saw',
        h('p', { class: 'small' }, `The dams were chosen on the 2016 storm only. In the storm of 27 May 2018 they ${test}.${thin ? ' The model carries too little water in that storm, so take this as a rough answer.' : ''}`),
        h('p', { class: 'small' }, `Holding water back can make it deeper somewhere else. Counting every place that ends up more than 5 cm deeper, the new damage is ${moved(spent.worse)} in the 2016 storm and ${moved(T.worse)} in the 2018 storm. The totals already include it.`)),
      fold('What if a dam overflows, or its pipe is blocked?',
        h('p', { class: 'small' }, `${tops(2016) === P.ponds.length && tops(2018) === P.ponds.length ? `In the model, water runs over the top of ${topped(2016)} in both storms.` : tops(2016) || tops(2018) ? `In the model, water runs over the top of ${topped(2016)} in the 2016 storm and ${tops(2018)} in the 2018 storm.` : 'In the model, no dam is topped in either storm.'}${thin ? ' The real flows in 2018 were higher than the model\'s, so ' + (tops(2018) === P.ponds.length ? 'the water over them could have been deeper.' : 'more dams could have been topped.') : ''} The model lets that water pass and the dam holds. A real bank of earth can wash out, and that could be worse than having no dam. A real design needs a safe way over or around each one, and our cost does not include it.`),
        !!Q && h('p', { class: 'small' }, `If every pipe were blocked, the dams would ${base.damage - Q.blocked > 0 ? `avoid ${usd(base.damage - Q.blocked)} instead of ${usd(saved)}` : `add ${usd(Q.blocked - base.damage)} of damage`} in the 2016 storm.`)),
      ...(P.soak ? [fold('Could car parks soak it up instead?',
        h('p', { class: 'small' }, `The same backward run also prices the ground itself. The best ${(P.soak.area / 1e4).toFixed(1)} hectares of car park, rebuilt with permeable paving for ${words(P.soak.cost)}, would avoid ${usd(Math.max(0, P.soak.saved))} to ${usd(Math.max(0, P.soak.most))} of damage in this storm. That is ${Math.max(0, Math.round((100 * P.soak.saved) / P.soak.cost))} to ${cents(P.soak.most / P.soak.cost)} for each dollar. The dams together avoid ${cents(saved / spent.cost)} for each dollar, and the first one ${cents((base.damage - P.steps[1].damage) / P.steps[1].cost)}.`),
        h('p', { class: 'small' }, 'A real gravel bed would take the first 212 mm as fast as it came, and then be full. The low figure lets it fill at a steady 88 mm an hour, the high one lets it take in up to 250 mm an hour for as long as water comes. Permeable paving also cleans the water and works in every small shower, which this sum leaves out.'))] : []),
      fold('What this leaves out',
        h('p', { class: 'small' }, 'This is a screening study by a student, not an engineering design. Land ownership, soils, dam safety and what the town wants are not in it. The Weather Service puts the chance of rain like that of July 2016 at this gauge at 1 in 1,000 or less in any year, though a second such storm came 22 months later.'),
        h('p', { class: 'small' }, `The ground is as surveyed in December 2018. Since then the county has finished three storm ponds in this valley, and they are not in the model.${Q?.near.count ? ` ${Q.near.count === 1 ? 'One of these dams stands' : `${Q.near.count} of these dams stand`} close to those ponds, within about ${Q.near.within} m. Without ${Q.near.count === 1 ? 'it' : 'them'} the plan avoids ${words(base.damage - Q.near.damage)} instead of ${words(saved)}.` : ''}`)),
      ...(P.live?.length ? [h('p', {}, h('button', { type: 'button', class: 'link', onclick: () => { app.ask = { storm: '2016', scale: 1, dams: P.live! }; void app.go('build'); } }, 'Set these dams in Build'), ' and try them yourself in either storm, with more rain or less.', P.live.length < P.ponds.length ? ` ${shorter(P.live.length, P.ponds.length)}` : '')] : []),
    ],
    foot: [app.next('build', 'Build your own'), watch],
    leave: () => {
      alive = false;
      app.playing(0);
      filming++;
      player.bed = null;
      app.bucket = null;
      app.timeline.root.hidden = false;
      stage.setDams([]);
      stage.showStain(0);
      stage.showWater(0); // the pools must not stay behind without their dams
    },
  };
}
export type { PlansFile };
