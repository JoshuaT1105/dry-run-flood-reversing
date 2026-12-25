/** The workbench: set dams, choose a storm, run the live model. Shared by Ellicott City and any other town. */
import type { StormRecord } from '../../town/storms.ts';
import type { App } from '../app.ts';
import type { Live } from '../live/live.ts';
import { address, type Spot } from '../link.ts';
import type { PondBrief } from '../live/protocol.ts';
import { mapFile, type Place } from '../mapfile.ts';
import { against, clock, count, feet, h, usd } from '../ui/dom.ts';
import type { Stage } from '../view/stage.ts';
import type { View } from '../view/rig.ts';
import { DYE, dyeLegend } from './rewind.ts';

export interface BenchStorm { key: string; run: string | StormRecord; scale: number; minutes: number; start: number | null; /** mm/h for each minute, for the drawing */ rain: number[] }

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
  /** dams to set as soon as the model is ready, such as those of a link */
  load?: Spot[];
  /** dams of the link that could not be read; -1 if none of it could */
  lost?: number;
  /** called when they are set */
  loaded?: () => void;
  /** the finished plan, for a button that sets it, and how many dams it has in full */
  plan?: Spot[];
  whole?: number;
  /** the dams come before the storm in the panel, and a run goes backwards only if asked: for a town whose price map is there already */
  dams1st?: boolean;
  /** called when a run begins */
  began?: () => void;
  /** where this ground is on Earth, for the map file */
  at: Place;
  town: string;
  /** the address of this storm with these dams */
  hash?: (dams: Spot[]) => string;
}

export interface Bench {
  parts: HTMLElement[];
  go: HTMLButtonElement;
  /** the storm was changed */
  moved: () => void;
  leave: () => void;
}

/** Not every dam of the plan fits the coarser ground of the live model. Says so, or nothing. */
export const shorter = (fits: number, whole = fits) => (fits < whole ? `Only ${fits} of the plan's ${whole} dams fit the coarser ground of the live model.` : '');

export function bench(app: App, P: BenchPlace): Bench {
  const { stage, live, dams, bare } = P;
  let alive = true, height = P.tallest, busy = false, asking = false, priced = '', halted = 'Stopped.', turn = 0, next: { x: number; y: number } | null = null, cancel = () => {}, mapUp = false, settled = false;

  const list = h('ul', { class: 'picks' }), total = h('p', { class: 'small' }), status = h('div', { role: 'status' }), result = h('div', { class: 'result' }), when = h('p', { class: 'small', hidden: true });
  const bar = h('i'), progress = h('div', { class: 'run', hidden: true }, bar);
  const go = h('button', { type: 'button', class: 'btn', disabled: true, onclick: () => (busy ? halt() : void run()) }, 'Run the storm');
  const say = (text: string, cls = 'small') => status.replaceChildren(h('p', { class: cls }, text));
  /** The same, for an answer to a button that may be far from the status line. */
  const answer = (text: string, cls = 'small') => { say(text, cls); status.scrollIntoView({ block: 'nearest' }); };

  const draw = () => stage.setDams(dams.map((p) => ({ line: p.line, crest: p.crest })));
  const refresh = () => {
    list.replaceChildren(...dams.map((p, i) => h('li', {},
      h('span', {}, `${i + 1}. ${p.height} m dam`), h('span', {}, usd(p.cost)),
      h('span', {}, `holds ${(p.volume / 1000).toFixed(1)} million litres`),
      h('button', { type: 'button', 'aria-label': `Remove dam ${i + 1}, ${p.height} metres high, holding ${(p.volume / 1000).toFixed(1)} million litres`, onclick: () => {
        dams.splice(i, 1);
        turn++;
        ghost(null);
        if (!mapUp) status.replaceChildren(); // what it said was about the dams before
        refresh();
        (list.querySelectorAll('button')[Math.min(i, dams.length - 1)] ?? heightIn).focus({ preventScroll: true }); // the button pressed is gone
      } }, 'Remove'))));
    total.textContent = dams.length ? `${count(dams.length, 'dam')}, about ${usd(dams.reduce((a, p) => a + p.cost, 0))} by the model's cost rule.` : app.finger ? 'No dams yet. Tap a stream to see the dam that fits there, then tap again to build it.' : 'No dams yet. Point at a stream and click to set one.';
    copy.hidden = !P.hash || !dams.length;
    keep.hidden = !dams.length;
    link();
    draw();
  };
  /** Keeps the address bar on this storm and these dams. */
  const link = () => { if (P.hash && settled) address(P.hash(dams.map((p) => [p.x, p.y, p.height, p.cda]))); };
  const ghost = (p: PondBrief | null) => stage.setDams(p ? [{ line: p.line, crest: p.crest }] : [], true);

  const probe = async (x: number, y: number) => {
    if (asking) { next = { x, y }; return; }
    asking = true;
    const me = turn, p = await live.probe(x, y, height, dams.map((d) => d.id));
    asking = false;
    if (!alive) return;
    if (me === turn) ghost(busy ? null : p); // otherwise the pointer has left, or a dam was set or removed
    if (next) { const n = next; next = null; void probe(n.x, n.y); }
  };

  /** The dams cannot change while a storm runs. */
  const fix = (on: boolean) => { suggest.disabled = plan.disabled = on; for (const b of list.querySelectorAll('button')) b.disabled = on; };
  const stop = () => { live.stop(); cancel(); busy = false; app.liveRain = 0; go.textContent = 'Run the storm'; progress.hidden = when.hidden = true; fix(false); app.sharpen(); };
  /** The visitor pressed Stop. */
  const halt = () => {
    stop();
    if (!halted.includes('Shown')) P.streams(); // nothing to look at yet, so back to streams to aim at
    answer(halted);
  };

  /** Forward run, and backward if asked. Resolves with the damage, or null if it was stopped. */
  const once = (S: BenchStorm, backwards: boolean, ponds: PondBrief[], text: string) => new Promise<{ usd: number; buildings: number; depth: number } | null>((ok) => {
    const g = live.grid!;
    let n = 0, last: Uint8Array | null = null, done = false;
    say(text);
    halted = 'Stopped.';
    stage.forget();
    stage.showStain(0);
    stage.showDamage(0); // the pink of the run before; showShares() brings it back at the end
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
        app.liveRain = S.rain[Math.floor(f.minute)] ?? 0;
        // Outside the status line, so that screen readers are not told ten times a second.
        when.hidden = false;
        halted = `Stopped at ${S.start === null ? `minute ${Math.round(f.minute)}` : clock(S.start + f.minute)}.`;
        when.textContent = S.start === null ? `Minute ${Math.round(f.minute)} of ${S.minutes}` : `${clock(S.start + f.minute)} in the storm`;
      },
      done: (m) => {
        app.liveRain = 0;
        stage.forget();
        stage.setWater(g, m.peak, m.peak, 5000, 5000, 0);
        app.showShares(m.share);
        say(`The model took ${count(Math.max(1, Math.round(m.seconds)), 'second')} on this computer. Shown: the deepest water at each place.`);
        done = true;
        when.hidden = true;
        halted = 'Stopped. Shown: the deepest water at each place.';
        ok({ usd: m.usd, buildings: m.buildings, depth: P.street ? app.depthAt(g, m.peak, P.street.x, P.street.y) : 0 });
        if (backwards) {
          if (m.usd < 1) { say('Nothing was damaged, so there is nothing to run backwards. Try more rain.'); stop(); return; }
          halted = 'Stopped the backward run. Shown: the deepest water at each place.';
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
        P.streams(); // the next thing to do is to set a dam on one
        app.bucket = { grid: g, map: m.map };
        say(`The backward run took ${count(Math.max(1, Math.round(m.seconds)), 'second')}. ${app.finger ? 'Tap' : 'Point at'} the ground to read what a bucket of rain does there.`);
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
    P.began?.();
    fix(true);
    go.textContent = 'Stop';
    progress.hidden = false;
    progress.scrollIntoView({ block: 'center' });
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
    const was = bare.get(k)!, versus = !mine.length ? 'with no dams' : was < 1 ? 'none without the dams' : `${against(r.usd, was)} ${usd(was)}`;
    const second = P.street
      ? h('div', {}, h('dt', {}, P.street.name), h('dd', {}, feet(r.depth), h('small', {}, `${r.depth.toFixed(1)} m at the deepest`)))
      : h('div', {}, h('dt', {}, 'Buildings damaged'), h('dd', {}, r.buildings.toLocaleString('en-US'), h('small', {}, 'in this square')));
    result.prepend(h('dl', { class: 'facts' },
      h('div', {}, h('dt', {}, 'Damage'), h('dd', {}, usd(r.usd), h('small', {}, versus))), second));
    if (!mine.length && P.dams1st) result.append(h('p', { class: 'small' }, 'Now set a dam and run it again to compare.'));
    if (!wantBack) stop();
  };

  const heightOut = h('output', {}, `${height} m`), heightIn = h('input', { type: 'range', id: 'dam-height', min: 2, max: 7, step: 0.5, value: height });
  heightIn.addEventListener('input', () => { height = Number(heightIn.value); heightOut.textContent = `${height} m`; });
  const back = h('input', { type: 'checkbox', id: 'backwards', checked: !P.dams1st });
  const suggest = h('button', { type: 'button', class: 'btn dam', disabled: true, onclick: () => void auto() }, 'Suggest dams');
  const auto = async () => {
    if (P.storm().key !== priced) {
      back.checked = true;
      answer('Suggestions come from a backward run of this storm. It is switched on now, so press "Run the storm" and then ask again.', 'note');
      return;
    }
    go.disabled = suggest.disabled = true;
    const l = await live.suggest(2e7, dams.map((d) => d.id));
    go.disabled = suggest.disabled = false;
    if (!alive) return;
    dams.push(...l);
    refresh();
    answer(l.length ? `Added ${count(l.length, 'dam')} costing about ${usd(l.reduce((a, d) => a + d.cost, 0))}, picked by a quick estimate from the map. Run the storm to see what ${l.length === 1 ? 'it really does' : 'they really do'}.` : 'No other dam that would help much fits on these streams.');
  };

  const copy = h('button', { type: 'button', class: 'link', hidden: true, onclick: () => void share() }, 'Copy a link to these dams and this storm');
  const share = async () => {
    link();
    try {
      await navigator.clipboard.writeText(location.href);
      answer('Link copied. Whoever opens it finds these dams and this storm, ready to run.');
    } catch {
      answer('This browser did not allow copying. The address bar holds the link.', 'note');
    }
  };
  const keep = h('button', { type: 'button', class: 'link', hidden: true, onclick: () => save() }, 'Save these dams as a map file');
  const save = () => {
    const a = h('a', { href: URL.createObjectURL(new Blob([mapFile(dams, P.at, P.town)], { type: 'application/geo+json' })), download: 'dry-run-dams.geojson' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    answer('Saved as GeoJSON, which QGIS and most other map programs open. It has the place, height, storage, pipe and rough cost of each dam.');
  };
  /** Sets these dams in place of any others. */
  const set = async (l: Spot[], more = '') => {
    go.disabled = plan.disabled = true;
    const got = await live.put(l);
    if (!alive) return;
    go.disabled = plan.disabled = false;
    // Back brings the visitor's own dams again.
    if (settled && dams.length && P.hash) address(location.hash, true);
    dams.splice(0, dams.length, ...got);
    turn++;
    ghost(null);
    settled = true;
    refresh();
    const lost = l.length - got.length;
    answer(`${count(got.length, 'dam')} set.${lost ? ` ${count(lost, 'dam')} did not fit this ground and ${lost > 1 ? 'were' : 'was'} left out.` : ''}${more} Change the storm if you like, then run it.`);
  };
  const plan = h('button', { type: 'button', class: 'btn dam', hidden: !P.plan?.length, disabled: true, onclick: () => { if (!busy) void set(P.plan!, ' ' + shorter(P.plan!.length, P.whole)); } }, 'Set Dry Run’s own plan');

  void (async () => {
    say('Starting the flood model on your graphics card.');
    await live.start();
    if (!alive) return;
    if (live.problem) {
      say(`The live model cannot run here. ${live.problem} The recorded runs in the other chapters still work.`, 'note');
      return;
    }
    P.streams();
    go.disabled = plan.disabled = suggest.disabled = false;
    const secs = live.guess(P.storm().minutes);
    say(`Ready. One storm should take about ${secs < 90 ? `${Math.max(5, Math.round(secs / 5) * 5)} seconds` : `${Math.round(secs / 60)} minutes`} on this computer, and longer to run backwards.`);
    app.onPoint = (p) => {
      if (busy) return;
      if (p) void probe(p.x, p.y); else { turn++; next = null; ghost(null); }
    };
    app.onPick = async (x, y) => {
      if (busy || go.disabled) return; // the button is off while suggestions are being worked out
      const p = await live.probe(x, y, height, dams.map((d) => d.id));
      if (!alive || busy || go.disabled) return;
      if (!p) { answer('No dam fits there. Try a stream in a narrow valley, clear of roads, houses and your other dams.'); return; }
      if (dams.some((d) => d.id === p.id)) return;
      dams.push(p);
      turn++;
      ghost(null);
      if (!mapUp) status.replaceChildren();
      refresh();
    };
    app.placing(true);
    if (P.load?.length) await set(P.load, P.lost ? ` Part of the link could not be read, so ${count(P.lost, 'dam')} ${P.lost > 1 ? 'are' : 'is'} missing.` : '');
    else if (P.lost) say('The dams in this link could not be read. Ask for it again, or set your own.', 'note');
    if (!alive) return;
    P.loaded?.();
    settled = true;
    link();
  })();
  refresh();

  return {
    go, moved: link,
    parts: (() => {
      const news = [status, when, progress, result];
      const rain = [...P.controls, h('div', { class: 'field' }, h('label', { for: 'backwards', class: 'check' }, back, 'Run it backwards too, to price the rain'))];
      const wall = [plan, list, total, h('div', { class: 'links' }, copy, keep), h('div', { class: 'field' }, h('label', { for: 'dam-height' }, 'Tallest dam allowed', heightOut), heightIn)];
      const help = [suggest, h('p', { class: 'small after' }, 'Suggestions need a backward run first. They stop at $20 million or 12 dams.')];
      return P.dams1st ? [...news, h('h3', {}, 'Dams'), ...wall, h('h3', {}, 'Storm'), ...rain, ...help] : [...rain, ...news, h('h3', {}, 'Dams'), ...wall, ...help];
    })(),
    leave: () => {
      alive = false;
      cancel();
      live.stop();
      app.liveRain = 0;
      app.onPick = app.onPoint = null;
      app.placing(false);
      stage.setDams([]);
      ghost(null);
      app.bucket = null;
      app.hover.hidden = true;
      stage.setCursor(0, 0, 0, 0);
      stage.showStain(0);
      stage.showDamage(0);
      stage.showWater(0);
      stage.forget();
    },
  };
}
