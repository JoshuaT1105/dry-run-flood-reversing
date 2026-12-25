/** Chapter 5: the same model on any town. The ground, buildings and roads are fetched when asked for. */
import { evenStorm } from '../../town/storms.ts';
import type { FromMaker, ToMaker } from '../anywhere/protocol.ts';
import { type App, type Chapter, VIEWS } from '../app.ts';
import { getBytes } from '../data.ts';
import { Live } from '../live/live.ts';
import { around } from '../mapfile.ts';
import { h } from '../ui/dom.ts';
import type { StageData } from '../view/stage.ts';
import { bench, type Bench, type BenchPlace } from './bench.ts';

const SIDE = 5120;
interface Place { name: string; where: string; lat: number; lon: number }

/** Steep towns with small streams, where this model says the most. */
const TRY: Place[] = [
  { name: 'Montpelier', where: 'Vermont, United States', lat: 44.2601, lon: -72.5754 },
  { name: 'Manitou Springs', where: 'Colorado, United States', lat: 38.8597, lon: -104.9172 },
  { name: 'Todmorden', where: 'England, United Kingdom', lat: 53.7136, lon: -2.0967 },
  { name: 'Triberg', where: 'Germany', lat: 48.1317, lon: 8.2332 },
];

let places: Promise<Place[]> | null = null;
/** The list of towns, fetched once. A failed try is forgotten, so the next one starts afresh. */
function loadPlaces(): Promise<Place[]> {
  if (!places) {
    places = getBytes('places.gzb').then((b) => new TextDecoder().decode(b).split('\n').map((l) => {
      const [name, where, lat, lon] = l.split('\t');
      return { name, where, lat: Number(lat), lon: Number(lon) };
    }));
    places.catch(() => { places = null; });
  }
  return places;
}

/** Letters only, without accents, so that Munster finds Münster. */
const plain = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Other ways to say what the list calls "CO, United States" or "United Kingdom". */
const ALSO: Record<string, string> = Object.fromEntries([
  ...[...'alabama al alaska ak arizona az arkansas ar california ca colorado co connecticut ct delaware de florida fl georgia ga hawaii hi idaho id illinois il indiana in iowa ia kansas ks kentucky ky louisiana la maine me maryland md massachusetts ma michigan mi minnesota mn mississippi ms missouri mo montana mt nebraska ne nevada nv ohio oh oklahoma ok oregon or pennsylvania pa tennessee tn texas tx utah ut vermont vt virginia va washington wa wisconsin wi wyoming wy'.matchAll(/(\w+) (\w\w)\b/g)].map((m) => [m[1], m[2]]),
  ...['new hampshire nh', 'new jersey nj', 'new mexico nm', 'new york ny', 'north carolina nc', 'north dakota nd', 'rhode island ri', 'south carolina sc', 'south dakota sd', 'west virginia wv', 'district of columbia dc'].map((q) => [q.slice(0, -3), q.slice(-2)]),
  ...['us', 'usa', 'america'].map((q) => [q, 'united states']), ...['uk', 'england', 'scotland', 'wales', 'northern ireland', 'great britain'].map((q) => [q, 'united kingdom']),
]);

function search(all: Place[], text: string): Place[] {
  const at = text.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (at && Math.abs(+at[1]) < 60 && Math.abs(+at[2]) <= 180) return [{ name: `${(+at[1]).toFixed(4)}, ${(+at[2]).toFixed(4)}`, where: 'map position', lat: +at[1], lon: +at[2] }];
  const [first, ...more] = plain(text).split(',').map((t) => t.trim()), rest = more.filter(Boolean).map((t) => t.replace(/\./g, ''));
  if (first.length < 2) return [];
  // What was typed counts as it stands and in its other forms: Georgia is a state and a country, and "Color" is on its way to Colorado.
  const also = rest.map((r) => Object.keys(ALSO).filter((k) => k === r || (r.length > 2 && k.startsWith(r))).map((k) => (ALSO[k].length === 2 ? `${ALSO[k]},` : ALSO[k])));
  const inside = (where: string, i: number) => [rest[i], ...also[i]].some((q) => where.startsWith(q) || (q.length > 3 && where.includes(` ${q}`)));
  const starts: Place[] = [], holds: Place[] = [];
  for (const p of all) {
    const n = plain(p.name);
    if (rest.length) { const where = plain(p.where); if (rest.some((_, i) => !inside(where, i))) continue; }
    if (n.startsWith(first)) { starts.push(p); if (starts.length >= 7) break; } else if (holds.length < 7 && n.includes(first)) holds.push(p);
  }
  const l = [...starts, ...holds].slice(0, 7), cut = first.lastIndexOf(' ');
  if (l.length || rest.length || cut < 2) return l;
  // Nothing by that name: "Boulder Colorado" may be a town and a state without the comma.
  for (let i = first.indexOf(' '); i > 0; i = first.indexOf(' ', i + 1)) if (ALSO[first.slice(i + 1)]) return search(all, `${first.slice(0, i)}, ${first.slice(i + 1)}`);
  return l;
}

/** A square with rounded corners, 30 m inside the edge of the data. */
function outline(): Float32Array {
  const a = 40, b = SIDE - 40, R = 220, o: number[] = [];
  const arc = (cx: number, cy: number, from: number) => { for (let i = 0; i <= 24; i++) { const t = ((from + (90 * i) / 24) * Math.PI) / 180; o.push(cx + R * Math.cos(t), cy + R * Math.sin(t)); } };
  const line = (x0: number, y0: number, x1: number, y1: number) => { const n = Math.round(Math.hypot(x1 - x0, y1 - y0) / 10); for (let i = 1; i < n; i++) o.push(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n); };
  arc(b - R, a + R, 270); line(b, a + R, b, b - R);
  arc(b - R, b - R, 0); line(b - R, b, a + R, b);
  arc(a + R, b - R, 90); line(a, b - R, a, a + R);
  arc(a + R, a + R, 180); line(a + R, a, b - R, a);
  return Float32Array.from(o);
}

/** The town on the table, kept while the visitor looks at other chapters. */
let guest: { place: Place; live: Live; kept: Pick<BenchPlace, 'dams' | 'bare'>; view: BenchPlace['view']; close: BenchPlace['close'] } | null = null;
let mm = 100, hours = 2;

export function anywhereChapter(app: App): Chapter {
  let alive = true, worker: Worker | null = null, B: Bench | null = null;
  app.player.play(0);
  app.player.flood = app.player.stain = app.player.wave = null;
  app.player.onTime = null;
  app.bucket = null;
  app.timeline.root.hidden = true;
  app.named(false); // the names on the model are those of another town
  // Whatever the last chapter left on the model goes: the ground stays, as an example of what is built.
  app.stage.showWave(0);
  app.stage.showStain(0);
  app.stage.showWater(0);
  app.stage.showDamage(0);
  app.stage.setDams([]);
  if (!guest) void app.stage.rig.fly(VIEWS.all, 2);

  const intro = h('p', {}, 'Dry Run can build a model of almost any town from open maps, in this browser. Run a storm over it, forwards and backwards. Then set dams there, or let it suggest some, and run the storm again.');
  const towns = h('div', { class: 'towns' }, ...TRY.map((p) => h('button', { type: 'button', onclick: () => void build(p) }, h('b', {}, p.name), h('span', {}, p.where.split(', ')[0]))));

  const found = h('ul', { class: 'found', id: 'found', role: 'listbox', 'aria-label': 'Towns found', hidden: true });
  const field = h('input', { type: 'search', id: 'town', placeholder: 'Town, country or latitude, longitude', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'found' });
  const status = h('div', { role: 'status' }), bar = h('i'), progress = h('div', { class: 'run', hidden: true }, bar), below = h('div', {}), foot = h('div', { class: 'slot' });
  let hits: Place[] = [], on = 0, turn = 0, waiting = false, early = false; // early: Enter came before the list of towns did
  const showHits = () => {
    const first = found.hidden && hits.length > 0;
    found.hidden = !hits.length;
    field.setAttribute('aria-expanded', String(!found.hidden));
    found.replaceChildren(...hits.map((p, i) => h('li', { role: 'option', id: `hit-${i}`, 'aria-selected': i === on ? 'true' : 'false', onmousedown: (e: Event) => e.preventDefault(), onclick: () => void build(p) }, h('b', {}, p.name), ` ${p.where}`)));
    if (hits.length) field.setAttribute('aria-activedescendant', `hit-${on}`); else field.removeAttribute('aria-activedescendant');
    if (first) field.scrollIntoView({ block: 'start' }); // room for the list below it
    (found.children[on] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' });
  };
  // Coming back to a name that was typed before brings its list back too.
  field.addEventListener('focus', () => { if (field.value.trim()) field.dispatchEvent(new Event('input')); else loadPlaces().catch(() => {}); });
  const hint = h('p', { class: 'small', role: 'status', hidden: true });
  field.addEventListener('input', async () => {
    let all: Place[] = [], lost = false;
    const mine = ++turn;
    waiting = true;
    try { all = await loadPlaces(); } catch { lost = true; }
    if (mine !== turn) return; // more has been typed since
    waiting = false;
    if (document.activeElement !== field) return; // the visitor has moved on while the list came in
    hits = search(all, field.value);
    on = 0;
    if (early && hits.length) { early = false; void build(hits[0]); return; }
    early = false;
    showHits();
    hint.hidden = hits.length > 0 || field.value.trim().length < 2;
    hint.textContent = lost ? 'The list of towns did not download. A latitude and longitude still work.' : 'No town found. Try the name alone, or a latitude and longitude below 60 degrees north or south.';
  });
  field.addEventListener('blur', () => { hits = []; showHits(); });
  field.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (hits.length) { e.preventDefault(); on = (on + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; showHits(); } }
    if (e.key === 'Enter') { if (hits[on] && !waiting) void build(hits[on]); else early = waiting; } else early = false;
    if (e.key === 'Escape') { hits = []; showHits(); }
  });

  const slider = (id: string, name: string, min: number, max: number, step: number, value: number, text: (v: number) => string, set: (v: number) => void) => {
    const out = h('output', {}, text(value)), i = h('input', { type: 'range', id, min, max, step, value });
    i.addEventListener('input', () => { set(Number(i.value)); out.textContent = text(Number(i.value)); });
    return h('div', { class: 'field' }, h('label', { for: id }, name, out), i);
  };

  const open = () => {
    const G = guest!, stage = app.stage, g = G.live;
    // The town is on the table: its storm and dams get the room of the introduction.
    intro.hidden = true;
    towns.classList.add('few');
    app.guestLive = () => g.tick();
    B = bench(app, {
      stage, live: g, ...G.kept, tallest: 5, view: G.view, close: G.close,
      storm: () => { const s = evenStorm(mm, hours * 60); return { key: `${mm} ${hours}`, run: s, scale: 1, minutes: hours * 60 + 60, start: null, rain: s.a }; },
      at: around(G.place.lat, G.place.lon, SIDE), town: `${G.place.name}, ${G.place.where}`,
      streams: () => {
        const bytes = Uint8Array.from(g.streams!, (v) => (v ? 64 : 0));
        stage.setBed(g.grid!, g.ground!);
        stage.setWater(g.grid!, bytes, bytes, 1, 1, 0);
        stage.showWater(1);
      },
      controls: [
        slider('mm', 'Rain', 20, 250, 5, mm, (v) => `${v} mm`, (v) => { mm = v; }),
        slider('hours', 'Falling over', 1, 6, 1, hours, (v) => `${v} hour${v > 1 ? 's' : ''}`, (v) => { hours = v; }),
        h('p', { class: 'small' }, 'Ellicott City got about 150 mm in two hours in 2016.'),
      ],
    });
    below.replaceChildren(h('p', { class: 'note' }, 'A first look, not a flood map. Nothing here has been checked against a real flood in this town. Do not use it for safety decisions.'), h('p', { class: 'small' }, `A 5 km square around ${G.place.name}, ${G.place.where}, in 10\u00a0m cells.`), ...B.parts);
    foot.replaceChildren(B.go);
  };

  const build = async (p: Place) => {
    hits = [];
    showHits();
    field.value = p.name;
    worker?.terminate();
    field.blur(); // puts a phone's keyboard away
    progress.hidden = false;
    bar.style.width = '0';
    status.replaceChildren(h('p', { class: 'small' }, `Fetching the ground, buildings and roads of ${p.name}.`));
    progress.scrollIntoView({ block: 'nearest' }); // the button may be far above it on a phone
    worker = new Worker(new URL('../anywhere/make.ts', import.meta.url), { type: 'module' });
    const fail = (why: string) => { progress.hidden = true; status.replaceChildren(h('p', { class: 'note' }, `${p.name} could not be built. ${why}`)); };
    worker.onerror = (e) => fail(e.message || 'The browser stopped the builder.');
    worker.onmessage = async (e: MessageEvent<FromMaker>) => {
      const m = e.data;
      if (!alive) return;
      if (m.kind === 'progress') { bar.style.width = `${Math.min(100, m.share * 100)}%`; status.replaceChildren(h('p', { class: 'small' }, `${m.text}.`)); return; }
      worker?.terminate();
      worker = null;
      if (m.kind === 'failed') { fail(m.why); return; }
      const L = m.layers, data: StageData = {
        terrain: { cols: L.cols, rows: L.rows, res: L.res, x0: 0, y1: SIDE, z: L.z }, edge: outline(),
        base: { frame: { file: '', x0: 0, y0: 0, x1: SIDE, y1: SIDE, px: 4 }, image: m.picture }, detail: null, buildings: m.buildings, roads: m.roads, trees: m.trees,
      };
      // The town before it stays usable until here. Its model goes first, so that both never need the graphics card at once.
      B?.leave();
      B = null;
      below.replaceChildren();
      foot.replaceChildren();
      guest?.live.close();
      guest = null;
      try { await app.enter(data, p.name); } catch (err) { app.goHome(); fail(err instanceof Error ? err.message : String(err)); return; }
      if (!alive) { app.goHome(); return; }
      const view = { x: SIDE / 2, y: 2400, dist: 12500, yaw: 335, pitch: 42 };
      guest = {
        place: p, live: new Live({ town: { layers: L, buildings: m.buildings, surfaces: app.town.file.surfaces } }), kept: { dams: [], bare: new Map() },
        view, close: { x: SIDE / 2, y: SIDE / 2, dist: 5200, yaw: 335, pitch: 38 },
      };
      progress.hidden = true;
      status.replaceChildren(h('p', { class: 'small' }, `${m.places.toLocaleString('en-US')} buildings placed.`));
      app.touched = false;
      await app.stage.rig.fly(view, 0);
      open();
    };
    worker.postMessage({ lat: p.lat, lon: p.lon } satisfies ToMaker);
  };

  if (guest && app.resume()) { field.value = guest.place.name; queueMicrotask(open); }

  return {
    body: [
      h('h2', {}, 'Now try your own town.'),
      intro,
      towns,
      h('div', { class: 'field' }, h('label', { for: 'town' }, 'Or type any other town'), h('div', { class: 'combo' }, field, found), hint),
      status, progress, below,
      h('details', {}, h('summary', {}, 'How far to trust it'),
        h('p', { class: 'small' }, 'Outside Ellicott City nothing has been checked against a real flood. Even in Ellicott City, dams chosen on 8 m cells avoided $3.3 million of damage there, but only $2.6 million on 4 m cells. The cells here are 10 m, so treat suggested dams as places to look, not as answers. Where there is no detailed survey the ground can be several metres off, and small streams are guessed from its shape. Rivers that begin outside the square carry less water than they should. Dollar values use United States building costs. Where the map gives no height for a building we guess one, and the trees are scattered over the woods on the map.'),
        h('p', { class: 'small' }, 'The name you type is looked up on this computer. Only the map tiles for the square you choose are requested, from two public archives: Overture Maps, and the Mapzen Terrain Tiles on AWS. Buildings and roads © OpenStreetMap contributors and Overture Maps Foundation. Town names come from GeoNames.')),
    ],
    foot: [foot, app.next('proof', 'Can you trust it?', 'btn plain')],
    leave: () => {
      alive = false;
      worker?.terminate();
      B?.leave();
      app.guestLive = null;
      app.goHome();
      app.named(true);
      app.timeline.root.hidden = false;
    },
  };
}
