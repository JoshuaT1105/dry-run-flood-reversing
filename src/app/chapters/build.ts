/** Chapter 4: place dams by hand, change the storm, and run the real model on this computer. */
import { type App, type Chapter, VIEWS } from '../app.ts';
import type { PondBrief } from '../live/protocol.ts';
import { clock, feet, h, usd } from '../ui/dom.ts';
import { DYE, dyeLegend } from './rewind.ts';

/** Kept between visits to the chapter. */
const mine: PondBrief[] = [];
/** Damage without dams for each storm and rain amount already run. */
const bare = new Map<string, number>();

export function buildChapter(app: App): Chapter {
  const { stage, player, live } = app;
  let alive = true, height = 4, storm = '2016', scale = 1, busy = false, ghost: PondBrief | null = null, asking = false, next: { x: number; y: number } | null = null;
  app.bucket = null;
  player.play(0);
  player.flood = player.stain = player.wave = null;
  player.onTime = null;
  app.timeline.root.hidden = true;
  stage.showWave(0);
  stage.showStain(0);
  stage.showDamage(0);
  stage.showWater(0);

  const list = h('ul', { class: 'picks' }), total = h('p', { class: 'small' }), status = h('div', { role: 'status' }), result = h('div', {});
  const bar = h('i'), progress = h('div', { class: 'run', hidden: true }, bar);
  const go = h('button', { type: 'button', class: 'btn', disabled: true, onclick: () => (busy ? stop() : void run()) }, 'Run the storm');
  const back = h('input', { type: 'checkbox', id: 'backwards' });

  const draw = () => stage.setDams(mine.map((p) => ({ line: p.line, crest: p.crest })));
  const refresh = () => {
    list.replaceChildren(...mine.map((p, i) => h('li', {},
      h('span', {}, `${p.height} m dam`), h('span', {}, usd(p.cost)),
      h('span', {}, `holds ${(p.volume / 1000).toFixed(1)} million litres`),
      h('button', { type: 'button', 'aria-label': `Remove the ${p.height} metre dam holding ${(p.volume / 1000).toFixed(1)} million litres`, onclick: () => { mine.splice(i, 1); draw(); refresh(); } }, 'Remove'))));
    total.textContent = mine.length ? `${mine.length} dam${mine.length > 1 ? 's' : ''}, about ${usd(mine.reduce((a, p) => a + p.cost, 0))} by the model's cost rule.` : 'No dams yet. Point at a stream and click to set one.';
    draw();
  };
  const fits = (p: PondBrief) => mine.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > 24);

  const probe = async (x: number, y: number) => {
    if (asking) { next = { x, y }; return; }
    asking = true;
    const p = await live.probe(x, y, height);
    asking = false;
    if (!alive) return;
    ghost = p && fits(p) ? p : null;
    stage.setDams(ghost ? [{ line: ghost.line, crest: ghost.crest }] : [], true);
    if (next) { const n = next; next = null; void probe(n.x, n.y); }
  };

  const key = () => `${storm} ${scale.toFixed(2)}`;
  const stop = () => { live.stop(); busy = false; go.textContent = 'Run the storm'; progress.hidden = true; status.replaceChildren(); };

  const run = async () => {
    busy = true;
    go.textContent = 'Stop';
    progress.hidden = false;
    progress.classList.remove('back');
    bar.style.width = '0';
    result.replaceChildren();
    stage.setDams([], true);
    stage.showStain(0);
    app.bucket = null;
    if (!app.touched) void stage.rig.fly(VIEWS.valley, 3);
    // Without dams first, if this storm has not been run yet, so there is something to compare with.
    const k = key();
    if (mine.length && !bare.has(k)) {
      const usdBare = await once(false, [], 'First the storm without dams, to compare with.');
      if (usdBare === null) return;
      bare.set(k, usdBare);
    }
    const cost = await once(back.checked, mine, mine.length ? 'Now with your dams.' : 'Running the storm.');
    if (cost === null) return;
    if (!mine.length) bare.set(k, cost);
    const was = bare.get(k)!, cut = Math.round(100 * (1 - cost / was));
    result.replaceChildren(h('dl', { class: 'facts' },
      h('div', {}, h('dt', {}, 'Damage'), h('dd', {}, usd(cost), h('small', {}, mine.length ? (cut >= 0 ? `${cut}% less than ${usd(was)}` : `${-cut}% more than ${usd(was)}`) : 'with no dams'))),
      h('div', {}, h('dt', {}, 'Lower Main Street'), h('dd', {}, `${depthNow.toFixed(1)} m`, h('small', {}, `${feet(depthNow)} at the deepest`)))),
    ...(back.checked ? [dyeLegend()] : []));
    if (!back.checked) stop();
  };

  let depthNow = 0;
  const once = (backwards: boolean, ponds: PondBrief[], say: string) => new Promise<number | null>((ok) => {
    let n = 0, last: Uint8Array | null = null, sent = false;
    const start = storm === '2016' ? app.town.file.storms.storms['2016'].start_minute : app.town.file.storms.storms[storm].start_minute, g = live.grid!;
    status.replaceChildren(h('p', { class: 'small' }, say));
    stage.forget();
    stage.showWater(1);
    live.simulate(storm, scale, ponds.map((p) => ({ id: p.id, cell: Number(p.id.split(':')[0]), height: p.height })), backwards, {
      bed: (z) => stage.setBed(g, z),
      frame: (f) => {
        stage.setWater(g, last ?? f.depth, f.depth, 1000 + n, 1001 + n, 1);
        last = f.depth;
        n++;
        bar.style.width = `${100 * f.share}%`;
        status.replaceChildren(h('p', { class: 'small' }, `${say} It is ${clock(start + f.minute)} in the storm.`));
      },
      done: (m) => {
        const [px, py] = [3228, 3290];
        depthNow = app.depthAt(g, m.peak, px, py);
        stage.forget();
        stage.setWater(g, m.peak, m.peak, 5000, 5000, 0);
        app.showShares(m.share);
        status.replaceChildren(h('p', { class: 'small' }, `The model took ${m.seconds.toFixed(0)} seconds on this computer. Shown: the deepest water at each place.`));
        sent = true;
        ok(m.usd);
        if (backwards) { progress.classList.add('back'); bar.style.width = '0'; }
      },
      progress: (v) => { bar.style.width = `${100 * v}%`; },
      bucket: (m) => {
        if (!alive) return;
        stage.setStain(g, m.map, m.map, 6000, 6000, 0);
        stage.showStain(1, DYE.lo, DYE.hi);
        stage.showWater(0);
        app.bucket = { grid: g, map: m.map };
        status.replaceChildren(h('p', { class: 'small' }, `The backward run took ${m.seconds.toFixed(0)} seconds. What is still pink is what your dams did not catch.`));
        stop();
      },
      failed: (why) => { status.replaceChildren(h('p', { class: 'note' }, `The model stopped: ${why}`)); stop(); if (!sent) ok(null); },
    });
    cancel = () => { if (!sent) ok(null); };
  });
  let cancel = () => {};

  const heightOut = h('output', {}, '4 m'), scaleOut = h('output', {}, 'as recorded');
  const heightIn = h('input', { type: 'range', id: 'dam-height', min: 2, max: 7, step: 0.5, value: 4 });
  heightIn.addEventListener('input', () => { height = Number(heightIn.value); heightOut.textContent = `${height} m`; });
  const scaleIn = h('input', { type: 'range', id: 'rain', min: 0.6, max: 1.4, step: 0.02, value: 1, 'aria-describedby': 'rain-note' });
  scaleIn.addEventListener('input', () => {
    scale = Number(scaleIn.value);
    const pc = Math.round(100 * (scale - 1));
    scaleOut.textContent = pc ? `${Math.abs(pc)}% ${pc > 0 ? 'more' : 'less'}` : 'as recorded';
  });
  const pick = (id: string, name: string) => {
    const i = h('input', { type: 'radio', name: 'storm', value: id });
    i.checked = id === storm;
    i.addEventListener('change', () => { storm = id; });
    return h('label', {}, i, name);
  };

  void (async () => {
    status.replaceChildren(h('p', { class: 'small' }, 'Starting the flood model on your graphics card.'));
    await live.start();
    if (!alive) return;
    if (live.problem) {
      status.replaceChildren(h('p', { class: 'note' }, `The live model cannot run here. ${live.problem} The recorded runs in the other chapters still work.`));
      return;
    }
    go.disabled = false;
    const secs = live.guess(storm === '2016' ? 145 : 200);
    status.replaceChildren(h('p', { class: 'small' }, `Ready. One storm should take about ${secs < 90 ? `${Math.max(5, Math.round(secs / 5) * 5)} seconds` : `${Math.round(secs / 60)} minutes`} on this computer.`));
    app.onPoint = (p) => {
      if (busy) return;
      if (p) void probe(p.x, p.y); else { ghost = null; stage.setDams([], true); }
    };
    app.onPick = async (x, y) => {
      if (busy) return;
      const p = await live.probe(x, y, height);
      if (!alive) return;
      if (!p) { status.replaceChildren(h('p', { class: 'small' }, 'No dam fits there. Try a stream in a narrow valley, clear of roads and houses.')); return; }
      if (!fits(p)) return;
      mine.push(p);
      stage.setDams([], true);
      ghost = null;
      status.replaceChildren();
      refresh();
    };
    app.placing(true);
  })();

  refresh();
  if (!app.touched) void stage.rig.fly({ x: 2150, y: 3400, dist: 4300, yaw: 290, pitch: 47 }, 3);

  return {
    body: [
      h('h2', {}, 'Your turn. Where would you put them?'),
      h('p', {}, 'Point at a stream to see the dam that fits, and click to build it. Then run the storm. Nothing here is recorded: the full flood model runs on your own graphics card.'),
      h('div', { class: 'field' }, h('label', { for: 'dam-height' }, 'Tallest dam allowed', heightOut), heightIn),
      list, total,
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Storm'), h('div', { class: 'choice', role: 'radiogroup', 'aria-label': 'Storm' }, pick('2016', 'July 2016'), pick('2018', 'May 2018'))),
      h('div', { class: 'field' }, h('label', { for: 'rain' }, 'Rain', scaleOut), scaleIn,
        h('p', { class: 'small', id: 'rain-note' }, 'Warmer air holds about 7% more water for each degree Celsius.')),
      h('div', { class: 'field' }, h('label', { for: 'backwards', style: { 'justify-content': 'flex-start', gap: '8px' } }, back, 'Also run it backwards afterwards')),
      status, progress, result,
    ],
    foot: [go, app.next('proof', 'Can you trust it?', 'btn plain')],
    leave: () => {
      alive = false;
      cancel();
      live.stop();
      app.placing(false);
      stage.setDams([]);
      stage.setDams([], true);
      stage.forget();
      app.timeline.root.hidden = false;
    },
  };
}
