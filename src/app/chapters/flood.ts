/** Chapter 1: the storm of 30 July 2016, as the model replays it. */
import { type App, type Chapter, PLAY_SPEED, VIEWS } from '../app.ts';
import { feet, h, usd } from '../ui/dom.ts';

/** Storm minutes per second while the water arrives. */
const SLOW = 3;

export function floodChapter(app: App): Chapter {
  const { stage, player, flood } = app;
  let alive = true;
  player.flood = flood;
  player.stain = player.wave = null;
  player.reset();
  app.bucket = null;
  stage.setDams([]);
  stage.setDams([], true);
  stage.showStain(0);
  stage.showWave(0);
  stage.showWater(1);
  app.timeline.root.hidden = false;
  app.timeline.set(app.timelineOf(flood));

  const cost = h('dd', {}), deep = h('dd', {}), status = h('p', { class: 'small', role: 'status', hidden: true }, 'Fetching the storm.');
  const deepest = Math.max(...flood.head.levels.map((l) => l[1]));
  const show = (m: number) => {
    app.timeline.at(m);
    app.showHurt(flood.head, m);
    cost.replaceChildren(usd(app.costAt(flood.head, m)), h('small', {}, 'in the model so far'));
  };
  player.onTime = show;
  deep.replaceChildren(feet(deepest), h('small', {}, `${deepest.toFixed(1)} m at the peak, on lower Main Street in the model`));

  void (async () => {
    if (app.slow) { player.seek(player.length); app.playing(0); return void stage.rig.fly(VIEWS.valley, 0); }
    // Open on Main Street just before the water comes, slowly at first. The film arrives from the front, so wait for that minute.
    const START = 66, PEAK = app.peakMinute();
    if (!app.touched) await stage.rig.fly(VIEWS.street, 0);
    show(0);
    const late = setTimeout(() => { status.hidden = false; }, 300), was = player.minute;
    await flood.until(START + 6).catch(() => {}); // if it broke off, playing says so
    clearTimeout(late);
    status.hidden = true;
    if (!alive || player.speed || player.minute !== was) return; // left, or the visitor has taken over the timeline
    player.seek(START);
    app.playing(SLOW);
    while (alive && player.speed === SLOW && player.minute < PEAK) await new Promise((r) => setTimeout(r, 100));
    if (!alive || player.speed !== SLOW) return; // paused, moved or left
    app.playing(PLAY_SPEED);
    if (!app.touched) await stage.rig.fly(VIEWS.valley, 6);
  })();

  return {
    body: [
      h('h2', {}, 'Six inches of rain in two hours.'),
      h('p', {}, 'A flood map shows where the water ends up. Dry Run goes further. It runs the flood backwards, to find where one more bucket of rain does the most damage.'),
      h('p', {}, 'This is the storm of 30 July 2016 in Ellicott City, Maryland, replayed by a flood model on the real ground. Buildings turn pink as the water damages them.'),
      status,
      h('dl', { class: 'facts' }, h('div', {}, h('dt', {}, 'Damage'), cost), h('div', {}, h('dt', {}, 'Deepest water'), deep)),
      h('p', { class: 'small' }, 'The county recorded 4 to 6 ft of water inside shops on lower Main Street, measured from their floors and not from the street. The model is also about 0.7 m too deep there.'),
      h('p', {}, 'Two people died that night. Less than two years later, in May 2018, the street flooded again and one more person died.'),
    ],
    foot: [app.next('rewind', 'Run it backwards')],
    leave: () => { alive = false; app.playing(0); },
  };
}
