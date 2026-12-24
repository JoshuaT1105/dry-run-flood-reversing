/** Chapter 2: the backward run. Dye leaves the damaged buildings, climbs the streams and stains the ground. */
import type { Film } from '../data.ts';
import { type App, type Chapter, REWIND_SPEED, VIEWS } from '../app.ts';
import { h } from '../ui/dom.ts';

/** Bytes shown as palest and darkest dye: a little under 1 cent, and $1 a bucket. Hardly any ground costs more. */
export const DYE = { lo: 56, hi: 192 };

export function dyeLegend(): HTMLElement {
  return h('div', { class: 'legend' }, h('div', { class: 'bar' }),
    h('div', { class: 'ends' }, h('span', {}, '1 cent'), h('span', {}, 'damage per bucket of rain'), h('span', {}, '$1 or more')));
}

export function rewindChapter(app: App): Chapter {
  const { stage, player } = app;
  let alive = true;
  stage.setDams([]);
  stage.setDams([], true);
  app.bucket = null;
  app.timeline.root.hidden = false;
  app.timeline.set(app.timelineOf(app.flood));
  const status = h('div', {}), after = h('div', { hidden: true });

  const say = (text: string, cls = 'small') => { status.hidden = false; status.replaceChildren(h('p', { class: cls, role: 'status' }, text)); };

  let map: ReturnType<App['loadBucket']>;
  /** Shows the finished price map. Resolves with false if it could not be fetched. */
  const finish = async (): Promise<boolean> => {
    let b: Awaited<typeof map>;
    try { b = await map; } catch {
      if (alive) say('The price map did not download. Check the connection, then press "Watch again".', 'note');
      return false;
    }
    if (!alive) return false;
    app.playing(0);
    player.stain = player.wave = null;
    stage.setStain(b.grid, b.map, b.map, -10, -10, 0);
    stage.showStain(1, DYE.lo, DYE.hi);
    stage.showWave(0);
    stage.showWater(0);
    stage.showDamage(0);
    app.timeline.root.hidden = true; // the film is over: "Watch again" starts it anew
    app.bucket = b;
    const share = b.facts.shareOfHarmByShareOfLand, tenth = Math.round(100 * (share[10] ?? 0));
    after.replaceChildren(
      h('h3', {}, 'Now every patch of ground has a price.'),
      h('p', {}, 'It is the damage caused by one more 10-litre bucket of rain landing there during this storm. Point at the model to read it.'),
      dyeLegend(),
      h('p', {}, `If this storm had been a little heavier, about ${tenth}% of the extra damage would have come from the darkest tenth of the land. More rain on the palest ground hardly matters: it soaks in, or it reaches the town after the water has peaked.`),
      h('p', { class: 'small' }, 'This is the price of the next bucket, on the ground as it is today. It does not share out the blame for the whole flood, and paving the ground would change it.'),
    );
    after.hidden = false;
    if (!app.touched) void stage.rig.fly(VIEWS.above, 4);
    return true;
  };

  void (async () => {
    say('Fetching the backward run.');
    map = app.loadBucket();
    map.catch(() => {}); // said by finish()
    if (app.slow) { if (await finish()) status.hidden = true; return; } // no moving pictures: straight to the result
    let back: Film, wave: Film;
    try {
      [back, wave, app.flood] = await Promise.all([app.film('back-2016.film'), app.film('wave-2016.film'), app.film('flood-2016.film')]);
      // Films arrive from the front, and this one plays from the end, so all of it has to be here.
      const bar = h('i'), share = [0, 0, 0], films = [back, wave, app.flood];
      if (films.some((f) => f.loaded < f.length)) status.append(h('div', { class: 'run back' }, bar));
      await Promise.all(films.map((f, i) => f.whole((v) => { share[i] = v; bar.style.width = `${(100 * (share[0] + share[1] + share[2])) / 3}%`; })));
    } catch {
      if (!alive) return;
      say('The backward run did not download. Check the connection, then press "Watch again".', 'note');
      if (await finish()) say('The film of the backward run did not download, so this is its result. "Watch again" fetches it anew.', 'note');
      return;
    }
    if (!alive) return;
    say('Watch the dye leave the buildings and climb the streams.');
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
      h('p', {}, 'The model starts from the damaged buildings and works backwards through every step of the storm: if there had been a little more water here, a minute earlier, how much more damage would it have done?'),
      status, after,
      h('details', {}, h('summary', {}, 'How this works'),
        h('p', { class: 'small' }, `The flood model is a long chain of arithmetic. Dry Run differentiates that chain step by step, from the last to the first (the discrete adjoint method). One backward run gives the price of rain on every patch of ground at once. Testing patches one by one would need one full flood run for each of them.`),
        h('p', { class: 'small' }, 'On steep ground small ripples in fast water make the exact answer run away to absurd prices. So a limiter keeps the price in each cell close to the prices around it one step later. The Proof chapter shows how close the result comes to the truth.'),
        h('p', { class: 'small' }, `The price is for a small extra amount of rain. It says what the next bucket does, not what all the rain did. Ground where a bucket does less than about half a cent of damage is left unstained.`)),
    ],
    foot: [app.next('catch', 'Catch that water'), h('button', { type: 'button', class: 'btn plain', onclick: () => void app.go('rewind') }, 'Watch again')],
    leave: () => {
      alive = false;
      app.playing(0);
      player.onEnd = () => app.timeline.setPlaying(false);
      player.stain = player.wave = null;
      app.bucket = null;
    },
  };
}
