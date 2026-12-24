/** Chapter 1: the storm of 30 July 2016, as the model replays it. */
import { type App, type Chapter, PLAY_SPEED, VIEWS } from '../app.ts';
import { feet, h, usd } from '../ui/dom.ts';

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

  const cost = h('dd', {}), deep = h('dd', {});
  const deepest = Math.max(...flood.head.levels.map((l) => l[1]));
  const show = (m: number) => {
    app.timeline.at(m);
    app.showHurt(flood.head, m);
    cost.replaceChildren(usd(app.costAt(flood.head, m)), h('small', {}, 'in the model so far'));
  };
  player.onTime = show;
  deep.replaceChildren(`${deepest.toFixed(1)} m`, h('small', {}, `${feet(deepest)}, at the flood's peak`));

  void (async () => {
    // Start a little before the streets fill, so the first seconds already move.
    player.seek(app.slow ? player.length : 26);
    app.playing(app.slow ? 0 : PLAY_SPEED);
    await stage.rig.fly(VIEWS.valley, 5);
    if (!alive) return;
    while (alive && player.speed > 0 && player.minute < 52) await new Promise((r) => setTimeout(r, 200));
    if (alive && player.speed > 0 && !app.touched) await stage.rig.fly(VIEWS.street, 6);
  })();

  return {
    body: [
      h('h2', {}, 'Six inches of rain in two hours.'),
      h('p', {}, 'On the evening of 30 July 2016 the streams above Ellicott City filled and came down Main Street. This is that storm, replayed by a flood model on the real ground.'),
      h('p', {}, 'Buildings take on pink dye as the water damages them.'),
      h('dl', { class: 'facts' }, h('div', {}, h('dt', {}, 'Damage'), cost), h('div', {}, h('dt', {}, 'Deepest water'), deep)),
      h('p', {}, 'Two people died that night. Less than two years later, in May 2018, the street flooded again and one more person died.'),
      h('p', { class: 'small' }, 'The usual flood map stops here: it shows where the water ends up. Dry Run asks where extra rain does the most damage.'),
    ],
    foot: [app.next('rewind', 'Run it backwards')],
    leave: () => { alive = false; app.playing(0); },
  };
}
