/** Chapter 2: the backward run. Dye leaves the damaged buildings, climbs the streams and stains the ground. */
import type { Film } from '../data.ts';
import { type App, type Chapter, REWIND_SPEED, VIEWS } from '../app.ts';
import { h, perBucket } from '../ui/dom.ts';

/** Bytes shown as palest and darkest dye: a little under 1 cent, and $1 a bucket. Hardly any ground costs more. */
export const DYE = { lo: 56, hi: 192 };

export function dyeLegend(): HTMLElement {
  return h('div', { class: 'legend' }, h('div', { class: 'bar' }),
    h('div', { class: 'ends' }, h('span', {}, '1 cent'), h('span', {}, 'damage per bucket of rain'), h('span', {}, '$1 or more')));
}

/** "Watch again" was pressed: a wish to see it move, whatever the system setting says. */
let asked = false;

export function rewindChapter(app: App): Chapter {
  const still = app.slow && !asked;
  asked = false;
  const { stage, player } = app;
  let alive = true, done = false;
  stage.setDams([]);
  stage.setDams([], true);
  app.bucket = null;
  app.timeline.root.hidden = false;
  app.timeline.set(app.timelineOf(app.flood));
  const intro = h('p', {}, 'The model starts from the damaged buildings and works backwards through every step of the storm: if there had been a little more water here, a minute earlier, how much more damage would it have done?');
  const status = h('div', {}), after = h('div', { hidden: true });

  const say = (text: string, cls = 'small') => { status.hidden = false; status.replaceChildren(h('p', { class: cls, role: 'status' }, text)); };

  let map: ReturnType<App['loadBucket']>;
  // The way on opens when the map is there. Until then the same place skips to it.
  const on = app.next('catch', 'Catch that water'), skip = h('button', { type: 'button', class: 'btn', onclick: () => { say('Fetching the price map.'); void finish().then((ok) => { if (ok) status.hidden = true; }); } }, 'Skip to the price map');

  /** The way on takes the place of the skip button, and the keyboard's place with it. */
  const onward = () => { const had = document.activeElement === skip; skip.replaceWith(on); if (had) on.focus({ preventScroll: true }); };

  /** Shows the finished price map. Resolves with false if it could not be fetched. */
  const finish = async (): Promise<boolean> => {
    let b: Awaited<typeof map>;
    try { b = await map; } catch {
      if (alive) say('The price map did not download. Check the connection, then press "Watch again".', 'note');
      onward();
      return false;
    }
    if (!alive) return false;
    if (done) return true;
    done = true;
    intro.classList.add('read');
    const had = document.activeElement === skip;
    onward();
    app.playing(0);
    player.stain = player.wave = null;
    stage.setStain(b.grid, b.map, b.map, -10, -10, 0);
    stage.showStain(1, DYE.lo, DYE.hi);
    stage.showWave(0);
    stage.showWater(0);
    stage.showDamage(0);
    app.timeline.root.hidden = true; // the film is over: "Watch again" starts it anew
    app.bucket = b;
    const share = b.facts.shareOfHarmByShareOfLand, tenth = Math.round(100 * (share[10] ?? 0)), W = app.proof?.where, B = app.proof?.blocks;
    // Two places to compare: a block of the valley by the highway and one just above lower Main Street.
    const tag = (name: string, text: (v: string) => string) => { const q = B?.list.find((v) => v.name === name), [i, j] = name.split(',').map(Number); return q ? [{ x: (i + 0.5) * B!.wide, y: (j + 0.5) * B!.wide, text: text(perBucket(q.says)) }] : []; };
    app.tag([...tag('1,5', (v) => `One more bucket here: ${v} of damage`), ...tag('4,5', (v) => `Here: ${v}`)]);
    const title = h('h3', { tabIndex: -1 }, 'Now every patch of ground has a price.');
    after.replaceChildren(
      title,
      h('p', {}, 'It is the damage caused by one more 10-litre bucket of rain landing there during this storm. ' + (app.finger ? 'Tap' : 'Point at') + ' the model to read it.'),
      dyeLegend(),
      ...(W && W.top > 0.9 ? [h('p', {}, `You might expect the worst ground to be beside lower Main Street, where the shops flooded. It is not. ${Math.round(100 * W.top)}% of the darkest tenth of the land is more than a mile (1.6 km) away, though only ${Math.round(100 * W.all)}% of all the land is. Most of it is near US 29. Within 400 m of lower Main Street one more bucket does about ${perBucket(W.near)} of damage on average. Two to three kilometres away the average is about ${perBucket(W.far)}.${B ? ` The two labels on the model each give the average of one block of land, ${B.wide} m wide.` : ''}`),
        h('p', {}, 'Why? Probably because rain near the street has run off before the streams peak, and because it passes fewer damaged buildings on its way. We have not tested the two apart.')] : []),
      ...(B ? [h('p', { class: 'small' }, `Does the map match the model? We ran the whole storm ${2 * B.list.length} more times, with more and with less rain on each part of the valley. On average the map was ${(100 * B.off).toFixed(B.off < 0.03 ? 1 : 0)}% off. Proof shows every part.`)] : []),
      h('p', {}, `If this storm had been a little heavier, about ${tenth}% of the extra damage would have come from that darkest tenth. More rain on the palest ground hardly matters.`),
      h('p', { class: 'small' }, 'This is the price of the next bucket, on the ground as it is today. It does not share out the blame for the whole flood, and paving the ground would change it.'),
    );
    after.hidden = false;
    if (had) title.focus({ preventScroll: true }); // read out to those who asked for it
    if (!app.touched) void stage.rig.fly(VIEWS.above, 4);
    return true;
  };

  void (async () => {
    say('Fetching the backward run.');
    map = app.loadBucket();
    map.catch(() => {}); // said by finish()
    if (still) { if (await finish()) status.hidden = true; return; } // no moving pictures: straight to the result
    let back: Film, wave: Film;
    try {
      [back, wave, app.flood] = await Promise.all([app.film('back-2016.film'), app.film('wave-2016.film'), app.film('flood-2016.film')]);
      // Films arrive from the front, and this one plays from the end, so all of it has to be here.
      const bar = h('i'), share = [0, 0, 0], films = [back, wave, app.flood];
      if (films.some((f) => f.loaded < f.length)) status.append(h('div', { class: 'run back' }, bar));
      await Promise.all(films.map((f, i) => f.whole((v) => { share[i] = v; bar.style.width = `${(100 * (share[0] + share[1] + share[2])) / 3}%`; })));
    } catch {
      if (!alive || done) return;
      say('The backward run did not download. Check the connection, then press "Watch again".', 'note');
      if (await finish()) say('The film of the backward run did not download, so this is its result. "Watch again" fetches it anew.', 'note');
      return;
    }
    if (!alive || done) return;
    say('Watch the dye leave the buildings and climb the streams. The darker the pink, the more one extra bucket would have cost.');
    status.append(dyeLegend());
    player.flood = app.flood;
    player.stain = back;
    player.wave = wave;
    player.reset();
    stage.showWater(1);
    stage.showStain(1, DYE.lo, DYE.hi);
    stage.showWave(1, 40, 235);
    player.onTime = (m) => { app.timeline.at(m); app.showHurt(app.flood.head, m); };
    player.onEnd = () => { app.timeline.setPlaying(false); if (player.minute < 1) void finish().then((ok) => { if (ok) status.hidden = true; }); };
    player.seek(player.length);
    void stage.rig.fly(VIEWS.street, 1.5);
    app.playing(-REWIND_SPEED);
    await new Promise((r) => setTimeout(r, 6000));
    if (alive && player.speed && !app.touched) await stage.rig.fly(VIEWS.valley, 5);
    if (alive && player.speed && !app.touched) await stage.rig.fly(VIEWS.all, 6);
  })();

  return {
    body: [
      h('h2', {}, 'Run the damage back uphill.'),
      intro, status, after,
      h('details', {}, h('summary', {}, 'How this works'),
        h('p', { class: 'small' }, `The flood model is a long chain of arithmetic. Dry Run differentiates that chain step by step, from the last to the first (the discrete adjoint method). One backward run gives the price of rain on every patch of ground at once. Testing patches one by one would need one full flood run for each of them.`),
        h('p', { class: 'small' }, 'On steep ground small ripples in fast water make the exact answer run away to absurd prices. So a limiter keeps the price in each cell close to the prices around it one step later. The Proof chapter shows how close the result comes to running the model again.'),
        h('p', { class: 'small' }, `The price is for a small extra amount of rain. It says what the next bucket does, not what all the rain did. Ground where a bucket does less than about half a cent of damage is left unstained.`)),
    ],
    foot: [skip, h('button', { type: 'button', class: 'btn plain', onclick: () => { asked = true; void app.go('rewind'); } }, 'Watch again')],
    leave: () => {
      alive = false;
      app.playing(0);
      player.onEnd = () => app.timeline.setPlaying(false);
      player.stain = player.wave = null;
      app.bucket = null;
      app.tag([]);
    },
  };
}
