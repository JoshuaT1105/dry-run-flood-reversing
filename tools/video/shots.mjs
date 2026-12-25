/**
 * What happens in each shot of the demo video. Times are seconds from the start of the shot.
 * The page is the published app; only the camera path and the pointer are scripted.
 */
const calm = ({ run }) => run(() => { dryrun.touched = true; dryrun.playing(0); });
const fly = (to, secs) => ({ run }) => run(({ to, secs }) => { void dryrun.stage.rig.fly(to, secs); }, { to, secs });
const go = async (t, chapter) => { await t.run(async (c) => { dryrun.touched = true; await dryrun.go(c); }, chapter); await t.settle(12); await calm(t); };
const loaded = async (t, ...names) => {
  for (const n of names) for (let i = 0; i < 900; i++) {
    if (await t.run(async (f) => { const x = window.__films ??= {}; if (!x[f]) void dryrun.film(f).then((v) => { x[f] = v; }); return !!x[f] && x[f].loaded >= x[f].length; }, n)) break;
    await t.settle(2);
  }
};
const scroll = (y, secs) => ({ run }) => run(({ y, secs }) => {
  const b = document.querySelector('.body'), a = b.scrollTop, t0 = performance.now();
  const f = () => { const u = Math.min((performance.now() - t0) / (secs * 1000), 1), e = u * u * (3 - 2 * u); b.scrollTop = a + (y - a) * e; if (u < 1) requestAnimationFrame(f); };
  f();
}, { y, secs });
/** Scrolls the panel until the heading with these words is at the top. */
const heading = (words, secs, up = 10) => async (t) => {
  const y = await t.run(({ words, up }) => { const b = document.querySelector('.body'), e = [...b.querySelectorAll('h2, h3')].find((q) => q.textContent.includes(words)); return e ? e.offsetTop - b.offsetTop - up : 0; }, { words, up });
  await scroll(y, secs)(t);
};

/** Holds the film until something is true on the page. The model takes minutes here, seconds on a graphics card. */
const until = async (t, f, a) => {
  for (let i = 0; i < 20000 && !(await t.run(f, a)); i++) { if (i % 20 === 19) await t.tick(); await new Promise((r) => setTimeout(r, 120)); }
};

/** Keeps the landscape in storm light for the first seconds, although the price map is on. Then it turns to paper. */
const storm = (secs, turn = 1.3) => async (t, s) => {
  if (s < secs + turn) await t.run((u) => { const g = dryrun.stage, e = u * u * (3 - 2 * u); g.stainMix[1] = 0.5 * e; g.tall = 1 - e; if (!u) { g.cloud = 0.7; g.shower = 0.3; } }, Math.max(0, (s - secs) / turn));
};

/** Opens Rewind and holds it at the start of the backward film. */
const backwards = async (t) => {
  await t.run(async () => { dryrun.touched = true; await dryrun.go('rewind'); dryrun.touched = true; });
  for (let i = 0; i < 200 && !(await t.run(() => dryrun.player.speed < 0)); i++) await t.settle(1);
  await t.run(() => dryrun.playing(0));
};

export const shots = {
  /** The first seconds: the flood runs backwards up the valley and leaves the priced map. */
  open: {
    secs: 8,
    setup: async (t) => {
      await loaded(t, 'flood-2016.film', 'back-2016.film', 'wave-2016.film');
      await backwards(t);
      await t.wide();
      await t.run(() => { dryrun.timeline.root.style.visibility = 'hidden'; dryrun.player.seek(114); });
      await fly({ x: 3060, y: 3300, dist: 1050, yaw: 276, pitch: 25 }, 0)(t);
      await t.settle(6);
      await storm(1.7)(t, 0);
    },
    each: storm(1.7),
    at: [[0, ({ run }) => run(() => dryrun.playing(-13))], [0.2, fly({ x: 2000, y: 3300, dist: 6600, yaw: 298, pitch: 40 }, 7.7)]],
  },
  /** Main Street, 30 July 2016. */
  flood: {
    secs: 17.5,
    setup: async (t) => {
      await go(t, 'flood');
      await loaded(t, 'flood-2016.film');
      await t.wide();
      await t.run(() => dryrun.player.seek(69));
      await fly({ x: 3090, y: 3310, dist: 1200, yaw: 256, pitch: 23 }, 0)(t);
      await t.run(() => {
        const key = document.createElement('div'), box = document.createElement('span');
        key.id = 'key';
        Object.assign(key.style, { position: 'fixed', left: '24px', top: '20px', zIndex: 60, display: 'flex', gap: '10px', alignItems: 'center', padding: '10px 16px', background: '#eef2f0', color: '#14252b', borderRadius: '8px', fontSize: '15px', fontWeight: 500, opacity: 0, transition: 'opacity .6s' });
        Object.assign(box.style, { width: '16px', height: '16px', borderRadius: '3px', background: '#c2185b' });
        key.append(box, 'Damaged buildings. The darker, the more of their value is lost');
        document.body.append(key);
      });
      await t.settle(10);
    },
    at: [[0, ({ run }) => run(() => dryrun.playing(2.4))], [2.5, ({ run }) => run(() => { document.querySelector('#key').style.opacity = 1; })], [0, fly({ x: 3190, y: 3300, dist: 430, yaw: 294, pitch: 21 }, 17.5)]],
  },
  /** The dye climbs the streams, then the priced map. */
  rewind: {
    secs: 34,
    setup: async (t) => {
      await loaded(t, 'flood-2016.film', 'back-2016.film', 'wave-2016.film');
      await backwards(t);
      await fly({ x: 3190, y: 3300, dist: 430, yaw: 294, pitch: 21 }, 0)(t); // after the chapter's own flight
      await t.wide(true);
      await t.run(() => dryrun.player.seek(118));
      // The voice gives averages over larger areas than the two labels do.
      await t.run(() => { document.styleSheets[0].insertRule('.labels .tag { visibility: hidden; }'); });
      await t.settle(6);
      await storm(0.5)(t, 0);
    },
    each: storm(0.5),
    at: [
      [0.4, ({ run }) => run(() => dryrun.playing(-6.4))],
      [2.6, fly({ x: 2350, y: 3260, dist: 3600, yaw: 288, pitch: 34 }, 8.2)],
      [10.5, fly({ x: 1950, y: 3250, dist: 7000, yaw: 296, pitch: 42 }, 9)],
      [14.5, ({ run }) => run(() => { document.querySelector('#scale').style.opacity = 1; })],
      [23.5, fly({ x: 1950, y: 3250, dist: 6700, yaw: 304, pitch: 40 }, 10)],
    ],
  },
  /** Money in, dams up, damage down. Then what it is worth, against a simple rule and against the county's tunnel. */
  budget: {
    secs: 28,
    setup: async (t) => {
      await go(t, 'catch');
      for (let i = 0; i < 200 && !(await t.run(() => !!dryrun.bucket)); i++) await t.settle(2);
      await fly({ x: 1950, y: 3250, dist: 7600, yaw: 292, pitch: 41 }, 0)(t);
      await t.run(() => { const s = document.querySelector('#budget'); s.value = 0; s.dispatchEvent(new Event('input')); });
      await scroll(118, 0.01)(t); // the damage has to be in the picture
      await t.settle(10);
    },
    at: [
      [0, fly({ x: 1750, y: 3450, dist: 5200, yaw: 288, pitch: 38 }, 12)],
      // The slider moves smoothly from nothing to the whole budget.
      ...Array.from({ length: 135 }, (_, i) => [2 + i / 15, ({ run }) => run((u) => {
        const s = document.querySelector('#budget');
        s.value = +s.max * u * u * (3 - 2 * u);
        s.dispatchEvent(new Event('input'));
      }, (i + 1) / 135)]),
      [11.8, heading('Would a simpler rule', 1.6)],
      [11.8, fly({ x: 1950, y: 2900, dist: 10000, yaw: 294, pitch: 41 }, 12)], // all nine dams
      [21.9, heading('And the tunnel', 1.6)],
    ],
  },
  /** A dam doing its work. */
  dam: {
    secs: 8.7,
    setup: async (t) => {
      await go(t, 'catch');
      await loaded(t, 'flood-plan.film');
      await t.run(() => document.querySelector('.foot .btn.plain').click());
      await t.settle(20);
      await t.run(() => { dryrun.playing(0); dryrun.player.seek(56); });
      await t.run(() => {
        // Look upstream at the biggest dam of the plan.
        const p = dryrun.plans.ponds.slice(0, dryrun.plans.best).reduce((a, b) => (b.volume > a.volume ? b : a));
        void dryrun.stage.rig.fly({ x: p.x, y: p.y, dist: 430, yaw: 236, pitch: 20 }, 0);
        window.__dam = p;
      });
      await t.wide();
      await t.settle(8);
    },
    at: [[0, ({ run }) => run(() => { dryrun.playing(4.6); void dryrun.stage.rig.fly({ x: window.__dam.x, y: window.__dam.y, dist: 330, yaw: 282, pitch: 23 }, 9); })]],
  },
  /** A visitor sets one dam and runs the real model. One picture is kept for each picture the model sends. */
  build: {
    secs: 15,
    setup: async (t) => {
      await go(t, 'build');
      for (let i = 0; i < 400 && !(await t.run(() => !!dryrun.live.grid && !document.querySelector('.foot .btn')?.disabled)); i++) await t.settle(2);
      // The biggest dam of the plan is a good place for a hand-set one.
      await t.run(() => {
        const p = dryrun.plans.ponds.reduce((a, b) => (b.volume > a.volume ? b : a));
        window.__dam = p;
        void dryrun.stage.rig.fly({ x: p.x - 200, y: p.y, dist: 1900, yaw: 285, pitch: 40 }, 0);
      });
      await t.settle(15);
      await t.draw();
      const s = await t.run(() => { const r = document.querySelector('canvas').getBoundingClientRect(), q = dryrun.stage.project(window.__dam.x, window.__dam.y, 0); return { x: r.left + q.x, y: r.top + q.y }; });
      t.spot = s;
    },
    at: [
      [0.4, (t) => t.move(t.spot.x, t.spot.y, 1.6)],
      [2.6, (t) => t.click()],
      [3.6, async (t) => { const b = await t.page.locator('.foot .btn').first().boundingBox(); t.move(b.x + b.width / 2, b.y + b.height / 2, 1.1); }],
      [5.0, (t) => t.click()],
      [5.6, (t) => { t.hide(); }],
      [6.0, fly({ x: 2650, y: 3300, dist: 2600, yaw: 288, pitch: 38 }, 9)],
    ],
    // Keeps the film in step with the model: the storm without the dam, then with it, then the result.
    each: async (t, s) => {
      if (s < 5.6) return;
      const second = s >= 9.2, u = Math.min(1, (s - (second ? 9.2 : 5.6)) / 3.6);
      await until(t, ({ second, u }) => {
        if (document.querySelector('.result')?.childElementCount) return true;
        const now = /Now with your dams/.test(document.querySelector('.body').innerText), share = parseFloat(document.querySelector('.run i')?.style.width || '0') / 100;
        return second ? now && share >= u - 0.02 : now || share >= u - 0.02;
      }, { second, u: s >= 12.8 ? 9 : u });
    },
  },
  /** Another town, from its name: built, flooded and priced by the live model. Waits for the model, not for the clock. */
  anywhere: {
    secs: 20,
    setup: async (t) => {
      await go(t, 'anywhere');
      await t.page.locator('#town').focus();
      await t.settle(20);
      t.has = (f) => t.run(f);
    },
    at: [
      ...[...'Todmorden'].map((c, i) => [0.5 + i * 0.12, (t) => t.page.keyboard.type(c)]),
      [2.2, (t) => t.page.keyboard.press('Enter')],
      [7.0, async (t) => {
        for (let i = 0; i < 900 && !(await t.run(() => { const b = document.querySelector('.foot .btn'); return b.textContent === 'Run the storm' && !b.disabled; })); i++) await t.settle(2);
        const b = await t.page.locator('.foot .btn').first().boundingBox();
        t.move(b.x + b.width / 2, b.y + b.height / 2, 0.9);
      }],
      [8.1, (t) => t.click()],
      [8.6, (t) => t.hide()],
      [13.2, async (t) => {
        // The rest of the flood and the backward run take minutes here. The film goes on when the map is there.
        await until(t, () => !!dryrun.bucket);
        await fly({ x: 2560, y: 2560, dist: 8200, yaw: 350, pitch: 44 }, 5)(t);
      }],
    ],
    each: async (t, s) => {
      if (s < 2.2) return;
      if (s < 7 && !(await t.run(() => /buildings placed/.test(document.querySelector('.body').innerText)))) { await new Promise((r) => setTimeout(r, 700)); return; }
      if (!t.flown) { t.flown = true; await t.run(() => { dryrun.touched = true; void dryrun.stage.rig.fly({ dist: 6200, yaw: 372, pitch: 36 }, 9); }); }
      if (s > 8.4 && s < 13.2) await until(t, (u) => /backwards, uphill/.test(document.querySelector('.body').innerText) || parseFloat(document.querySelector('.body .bench-run i, .body .run:not([hidden]) i')?.style.width || '0') >= 100 * u, (s - 8.4) / 4.8);
    },
  },
  /** The last picture: the priced town, turning, beside the name. */
  end: {
    secs: 9,
    setup: async (t) => {
      await loaded(t, 'flood-2016.film', 'back-2016.film', 'wave-2016.film');
      await backwards(t);
      await t.run(() => { dryrun.playing(-60); });
      for (let i = 0; i < 400 && !(await t.run(() => !!dryrun.bucket)); i++) await t.settle(2);
      await fly({ x: 1950, y: 3250, dist: 8000, yaw: 285, pitch: 42 }, 0)(t);
      await t.run(() => {
        // Only the name stays in the panel.
        const body = document.querySelector('.body');
        for (const e of document.querySelectorAll('.top, .steps, .foot, .views, .timeline, .labels')) e.style.visibility = 'hidden';
        body.innerHTML = '';
        Object.assign(body.style, { display: 'flex', flexDirection: 'column', justifyContent: 'center' });
        const name = document.createElement('h2'), line = document.createElement('p');
        name.textContent = 'Dry Run';
        line.textContent = 'Rehearse the flood before the rain does.';
        Object.assign(name.style, { fontSize: '76px', margin: '0 0 14px' });
        Object.assign(line.style, { fontSize: '25px', lineHeight: 1.3 });
        body.append(name, line);
      });
      await t.settle(8);
    },
    at: [[0, fly({ x: 1950, y: 3250, dist: 7700, yaw: 305, pitch: 40 }, 10)]],
  },
  /** The price map against new runs. */
  proof1: {
    secs: 12,
    setup: async (t) => { await go(t, 'proof'); await loaded(t, 'flood-2016.film'); await t.settle(20); },
    at: [[0.6, heading('Does the price map match', 2)]],
  },
  /** The model against the records of both floods. */
  proof2: {
    secs: 13,
    setup: async (t) => { await go(t, 'proof'); await loaded(t, 'flood-2016.film'); await t.settle(20); await heading('Peak flow, July 2016', 0.01)(t); await t.settle(4); },
    at: [[6.4, heading('Peak flow, May 2018', 2)]],
  },
};
