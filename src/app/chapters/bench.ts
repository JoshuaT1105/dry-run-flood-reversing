/** The workbench: set dams, choose a storm, run the live model. Shared by Ellicott City and any other town. */
import type { StormRecord } from '../../town/storms.ts';
import type { App } from '../app.ts';
import type { Live } from '../live/live.ts';
import type { PondBrief } from '../live/protocol.ts';
import { clock, feet, h, usd } from '../ui/dom.ts';
import type { Stage } from '../view/stage.ts';
import type { View } from '../view/rig.ts';
import { DYE, dyeLegend } from './rewind.ts';

export interface BenchStorm { key: string; run: string | StormRecord; scale: number; minutes: number; start: number | null }

export interface BenchPlace {
  stage: Stage;
  live: Live;
  /** dams set so far, kept between visits */
  dams: PondBrief[];
  /** damage without dams for each storm already run */
  bare: Map<string, number>;
  /** controls that choose the storm, and what they are set to */
  controls: HTMLElement[];
  storm: () => BenchStorm;
  /** draws streams in their beds, so there is something to aim at */
  streams: () => void;
  /** a street whose water depth is worth reporting */
  street?: { name: string; x: number; y: number };
  view: Partial<View>;
  close: Partial<View>;
  tallest: number;
}

export interface Bench {
  parts: HTMLElement[];
  go: HTMLButtonElement;
  leave: () => void;
}

export function bench(app: App, P: BenchPlace): Bench {
  const { stage, live, dams, bare } = P;
  let alive = true, height = P.tallest, busy = false, asking = false, priced = '', minute = '', next: { x: number; y: number } | null = null, cancel = () => {}, mapUp = false;

  const list = h('ul', { class: 'picks' }), total = h('p', { class: 'small' }), status = h('div', { role: 'status' }), result = h('div', { class: 'result' }), when = h('p', { class: 'small', hidden: true });
  const bar = h('i'), progress = h('div', { class: 'run', hidden: true }, bar);
  const go = h('button', { type: 'button', class: 'btn', disabled: true, onclick: () => (busy ? halt() : void run()) }, 'Run the storm');
  const say = (text: string, cls = 'small') => status.replaceChildren(h('p', { class: cls }, text));

  const draw = () => stage.setDams(dams.map((p) => ({ line: p.line, crest: p.crest })));
  const refresh = () => {
    list.replaceChildren(...dams.map((p, i) => h('li', {},
      h('span', {}, `${p.height} m dam`), h('span', {}, usd(p.cost)),
      h('span', {}, `holds ${(p.volume / 1000).toFixed(1)} million litres`),
      h('button', { type: 'button', 'aria-label': `Remove the ${p.height} metre dam holding ${(p.volume / 1000).toFixed(1)} million litres`, onclick: () => { if (busy) return; dams.splice(i, 1); draw(); refresh(); } }, 'Remove'))));
    total.textContent = dams.length ? `${dams.length} dam${dams.length > 1 ? 's' : ''}, about ${usd(dams.reduce((a, p) => a + p.cost, 0))} by the model's cost rule.` : 'No dams yet. Point at a stream and click to set one.';
    draw();
  };
  const ghost = (p: PondBrief | null) => stage.setDams(p ? [{ line: p.line, crest: p.crest }] : [], true);

  const probe = async (x: number, y: number) => {
    if (asking) { next = { x, y }; return; }
    asking = true;
    const p = await live.probe(x, y, height, dams.map((d) => d.id));
    asking = false;
    if (!alive) return;
    ghost(busy ? null : p);
    if (next) { const n = next; next = null; void probe(n.x, n.y); }
  };

  const stop = () => { live.stop(); cancel(); busy = false; go.textContent = 'Run the storm'; progress.hidden = when.hidden = true; suggest.disabled = !priced; };
  /** The visitor pressed Stop. */
  const halt = () => { stop(); say(`Stopped${minute}. The water shown is from that moment.`); };

  /** Forward run, and backward if asked. Resolves with the damage, or null if it was stopped. */
  const once = (S: BenchStorm, backwards: boolean, ponds: PondBrief[], text: string) => new Promise<{ usd: number; buildings: number; depth: number } | null>((ok) => {
    const g = live.grid!;
    let n = 0, last: Uint8Array | null = null, done = false;
    say(text);
    stage.forget();
    stage.showStain(0);
    stage.showWater(1);
    app.bucket = null;
    mapUp = false;
    cancel = () => { if (!done) { done = true; ok(null); } };
    live.simulate(S.run, S.scale, ponds.map((p) => ({ id: p.id, cell: Number(p.id.split(':')[0]), height: p.height })), backwards, {
      bed: (z) => stage.setBed(g, z),
      frame: (f) => {
        if (done) return;
        stage.setWater(g, last ?? f.depth, f.depth, 1000 + n, 1001 + n, 1);
        last = f.depth;
        n++;
        bar.style.width = `${100 * f.share}%`;
        // Outside the status line, so that screen readers are not told ten times a second.
        when.hidden = false;
        minute = S.start === null ? ` at minute ${Math.round(f.minute)}` : ` at ${clock(S.start + f.minute)}`;
        when.textContent = S.start === null ? `Minute ${Math.round(f.minute)} of ${S.minutes}` : `${clock(S.start + f.minute)} in the storm`;
      },
      done: (m) => {
        stage.forget();
        stage.setWater(g, m.peak, m.peak, 5000, 5000, 0);
        app.showShares(m.share);
        say(`The model took ${Math.max(1, m.seconds).toFixed(0)} seconds on this computer. Shown: the deepest water at each place.`);
        done = true;
        when.hidden = true;
        minute = ' during the backward run';
        ok({ usd: m.usd, buildings: m.buildings, depth: P.street ? app.depthAt(g, m.peak, P.street.x, P.street.y) : 0 });
        if (backwards) {
          if (m.usd < 1) { say('Nothing was damaged, so there is nothing to run backwards. Try more rain.'); stop(); return; }
          progress.classList.add('back');
          bar.style.width = '0';
          say('Now running the damage backwards, uphill.');
        }
      },
      progress: (v) => { bar.style.width = `${100 * v}%`; },
      bucket: (m) => {
        if (!alive) return;
        priced = S.key;
        mapUp = true;
        stage.setStain(g, m.map, m.map, 6000, 6000, 0);
        stage.showStain(1, DYE.lo, DYE.hi);
        stage.showWater(0);
        app.bucket = { grid: g, map: m.map };
        say(`The backward run took ${Math.max(1, m.seconds).toFixed(0)} seconds. Point at the ground to read what a bucket of rain does there.`);
        result.append(dyeLegend());
        if (!app.touched) void stage.rig.fly(P.view, 3);
        stop();
      },
      failed: (why) => { done = true; say(`The model stopped: ${why}`, 'note'); ok(null); stop(); },
    });
  });

  const run = async () => {
    // The storm and the dams as they are now: the controls stay live during the run.
    const S = P.storm(), k = S.key, mine = dams.slice();
    busy = true;
    minute = '';
    suggest.disabled = true;
    go.textContent = 'Stop';
    progress.hidden = false;
    progress.classList.remove('back');
    bar.style.width = '0';
    result.replaceChildren();
    ghost(null);
    app.player.flood = null;
    if (!app.touched) void stage.rig.fly(P.close, 3);
    // Without dams first, if this storm has not been run yet, so there is something to compare with.
    if (mine.length && !bare.has(k)) {
      const b = await once(S, false, [], 'First without dams, to compare.');
      if (!b) return;
      bare.set(k, b.usd);
    }
    const wantBack = back.checked, r = await once(S, wantBack, mine, mine.length ? 'Now with your dams.' : 'Running the storm.');
    if (!r) return;
    if (!mine.length) bare.set(k, r.usd);
    const was = bare.get(k)!, cut = was > 0 ? Math.round(100 * (1 - r.usd / was)) : 0;
    const second = P.street
      ? h('div', {}, h('dt', {}, P.street.name), h('dd', {}, `${r.depth.toFixed(1)} m`, h('small', {}, `${feet(r.depth)} at the deepest`)))
      : h('div', {}, h('dt', {}, 'Buildings damaged'), h('dd', {}, r.buildings.toLocaleString('en-US'), h('small', {}, 'in this square')));
    result.prepend(h('dl', { class: 'facts' },
      h('div', {}, h('dt', {}, 'Damage'), h('dd', {}, usd(r.usd), h('small', {}, mine.length ? (cut >= 0 ? `${cut}% less than ${usd(was)}` : `${-cut}% more than ${usd(was)}`) : 'with no dams'))), second));
    if (!wantBack) stop();
  };

  const heightOut = h('output', {}, `${height} m`), heightIn = h('input', { type: 'range', id: 'dam-height', min: 2, max: 7, step: 0.5, value: height });
  heightIn.addEventListener('input', () => { height = Number(heightIn.value); heightOut.textContent = `${height} m`; });
  const back = h('input', { type: 'checkbox', id: 'backwards', checked: true });
  const suggest = h('button', { type: 'button', class: 'btn dam', disabled: true, onclick: () => void auto() }, 'Suggest dams');
  const auto = async () => {
    if (P.storm().key !== priced) { say('The map on the model is for another storm. Run this one backwards first.', 'note'); return; }
    go.disabled = suggest.disabled = true;
    const l = await live.suggest(2e7, dams.map((d) => d.id));
    go.disabled = suggest.disabled = false;
    if (!alive) return;
    dams.push(...l);
    refresh();
    say(l.length ? `Added ${l.length} dam${l.length > 1 ? 's' : ''} costing about ${usd(l.reduce((a, d) => a + d.cost, 0))}, picked by a quick estimate from the map. Run the storm to see what they really do.` : 'No other dam that would help much fits on these streams.');
  };

  void (async () => {
    say('Starting the flood model on your graphics card.');
    await live.start();
    if (!alive) return;
    if (live.problem) {
      say(`The live model cannot run here. ${live.problem} The recorded runs in the other chapters still work.`, 'note');
      return;
    }
    P.streams();
    go.disabled = false;
    const secs = live.guess(P.storm().minutes);
    say(`Ready. One storm should take about ${secs < 90 ? `${Math.max(5, Math.round(secs / 5) * 5)} seconds` : `${Math.round(secs / 60)} minutes`} on this computer, and longer to run backwards.`);
    app.onPoint = (p) => {
      if (busy) return;
      if (p) void probe(p.x, p.y); else ghost(null);
    };
    app.onPick = async (x, y) => {
      if (busy) return;
      const p = await live.probe(x, y, height, dams.map((d) => d.id));
      if (!alive || busy) return;
      if (!p) { say('No dam fits there. Try a stream in a narrow valley, clear of roads, houses and your other dams.'); return; }
      if (dams.some((d) => d.id === p.id)) return;
      dams.push(p);
      ghost(null);
      if (!mapUp) status.replaceChildren();
      refresh();
    };
    app.placing(true);
  })();
  refresh();

  return {
    go,
    parts: [
      ...P.controls,
      h('div', { class: 'field' }, h('label', { for: 'backwards', class: 'check' }, back, 'Run it backwards too, to price the rain')),
      status, when, progress, result,
      h('h3', {}, 'Dams'), list, total,
      h('div', { class: 'field' }, h('label', { for: 'dam-height' }, 'Tallest dam allowed', heightOut), heightIn),
      suggest, h('p', { class: 'small after' }, 'Suggestions need a backward run first.'),
    ],
    leave: () => {
      alive = false;
      cancel();
      live.stop();
      app.placing(false);
      stage.setDams([]);
      ghost(null);
      app.bucket = null;
      app.hover.hidden = true;
      stage.setCursor(0, 0, 0, 0);
      stage.showStain(0);
      stage.showDamage(0);
      stage.forget();
    },
  };
}
