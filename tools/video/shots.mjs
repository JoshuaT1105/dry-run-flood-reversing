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

export const shots = {
  /** Main Street, 30 July 2016. */
  flood: {
    secs: 16,
    setup: async (t) => {
      await go(t, 'flood');
      await loaded(t, 'flood-2016.film');
      await t.run(() => dryrun.player.seek(66));
      await fly({ x: 3130, y: 3300, dist: 1250, yaw: 262, pitch: 24 }, 0)(t);
      await t.settle(10);
    },
    at: [[0, ({ run }) => run(() => dryrun.playing(2.4))], [0, fly({ x: 3110, y: 3300, dist: 690, yaw: 292, pitch: 26 }, 17)]],
  },
  /** The dye climbs the streams, then the priced map. */
  rewind: {
    secs: 34,
    setup: async (t) => {
      await loaded(t, 'flood-2016.film', 'back-2016.film', 'wave-2016.film');
      await fly({ x: 3110, y: 3300, dist: 690, yaw: 292, pitch: 26 }, 0)(t);
      await t.run(async () => { dryrun.touched = true; await dryrun.go('rewind'); });
      for (let i = 0; i < 200 && !(await t.run(() => dryrun.player.speed < 0)); i++) await t.settle(1);
      await t.run(() => { dryrun.playing(0); dryrun.player.seek(118); });
      await t.settle(6);
    },
    at: [
      [0.6, ({ run }) => run(() => dryrun.playing(-5.6))],
      [4.5, fly({ x: 2350, y: 3260, dist: 3600, yaw: 288, pitch: 34 }, 7)],
      [11.5, fly({ x: 1950, y: 3250, dist: 8000, yaw: 296, pitch: 42 }, 9)],
      [25, (t) => t.move(805, 262, 1.4)],
      [28.5, (t) => t.move(1010, 180, 1.4)],
      [31.5, (t) => t.move(700, 420, 1.2)],
    ],
  },
  /** Money in, dams up, damage down. */
  budget: {
    secs: 24,
    setup: async (t) => {
      await go(t, 'catch');
      await loaded(t, 'flood-plan.film');
      await fly({ x: 1950, y: 3250, dist: 7600, yaw: 292, pitch: 41 }, 0)(t);
      await t.run(() => { const s = document.querySelector('#budget'); s.value = 0; s.dispatchEvent(new Event('input')); });
      await t.settle(10);
    },
    at: [
      [0, fly({ x: 1750, y: 3450, dist: 5200, yaw: 288, pitch: 38 }, 13)],
      ...Array.from({ length: 16 }, (_, i) => [2 + i * 0.6, ({ run }) => run(() => {
        const s = document.querySelector('#budget'), best = dryrun.plans.best;
        if (+s.value < best) { s.value = +s.value + 1; s.dispatchEvent(new Event('input')); }
      })]),
      [14, scroll(470, 2)],
      [14, fly({ x: 1950, y: 3250, dist: 7400, yaw: 296, pitch: 42 }, 9)],
    ],
  },
  /** A dam doing its work. */
  dam: {
    secs: 11,
    setup: async (t) => {
      await go(t, 'catch');
      await loaded(t, 'flood-plan.film');
      await t.run(() => document.querySelector('.body .btn').click());
      await t.settle(20);
      await t.run(() => { dryrun.playing(0); dryrun.player.seek(48); });
      await t.run(() => {
        // Look upstream at the biggest dam of the plan.
        const p = dryrun.plans.ponds.slice(0, dryrun.plans.best).reduce((a, b) => (b.volume > a.volume ? b : a));
        void dryrun.stage.rig.fly({ x: p.x, y: p.y, dist: 620, yaw: 250, pitch: 24 }, 0);
        window.__dam = p;
      });
      await t.settle(8);
    },
    at: [[0, ({ run }) => run(() => { dryrun.playing(4.6); void dryrun.stage.rig.fly({ x: window.__dam.x, y: window.__dam.y, dist: 520, yaw: 285, pitch: 27 }, 11); })]],
  },
  /** Model against record. */
  proof: {
    secs: 14,
    setup: async (t) => { await go(t, 'proof'); await loaded(t, 'flood-2016.film'); await t.settle(20); },
    at: [[1.5, scroll(330, 2.5)], [6, scroll(820, 2.5)], [10, scroll(1330, 2.5)]],
  },
};
