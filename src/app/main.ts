/** Dry Run: loads the town, then hands over to one chapter at a time. */
import './style.css';
import { getJson } from './data.ts';
import { App, KEYS, type PlansFile, type ProofFile, type StressFile, type TunnelFile } from './app.ts';
import { h } from './ui/dom.ts';
import { loadTown } from './town.ts';
import { Stage } from './view/stage.ts';

const root = document.getElementById('app')!;

async function start(): Promise<void> {
  const bar = h('i'), word = h('p', { role: 'status' }, 'Setting out the model');
  const canvas = h('canvas', { 'aria-label': `Three-dimensional model of the Ellicott City watershed. ${KEYS}` });
  const loading = h('div', { class: 'loading' }, word, h('div', { class: 'run' }, bar));
  const stageBox = h('main', { class: 'stage' }, canvas, loading), panel = h('section', { class: 'panel', 'aria-label': 'Dry Run' });
  root.replaceChildren(panel, stageBox);
  const app = new App(panel, stageBox);
  app.frame();
  let drawing = false;
  try {
    const [town, plans, proof, tunnel, stress] = await Promise.all([
      loadTown((p) => bar.style.setProperty('width', `${p * 85}%`)),
      getJson<PlansFile>('plans.json').catch(() => null),
      getJson<ProofFile>('proof.json').catch(() => null),
      getJson<TunnelFile>('tunnel.json').catch(() => null),
      getJson<StressFile>('stress.json').catch(() => null),
    ]);
    canvas.width = stageBox.clientWidth;
    canvas.height = stageBox.clientHeight;
    drawing = true;
    const stage = await Stage.create(canvas, town.stage);
    drawing = false;
    bar.style.width = '95%';
    // Results of another plan are left out rather than shown beside this one.
    app.tunnel = tunnel?.key === plans?.key ? tunnel : null;
    app.stress = stress?.key === plans?.key ? stress : null;
    await app.open(stage, town, plans, proof);
    loading.style.opacity = '0';
    setTimeout(() => loading.remove(), 700);
    (window as unknown as { ready: boolean; dryrun: App }).dryrun = app;
    (window as unknown as { ready: boolean }).ready = true;
  } catch (e) {
    console.error(e);
    word.textContent = 'The model could not start.';
    loading.append(h('p', { class: 'small', style: { 'max-width': '40ch' } },
      drawing ? `${e instanceof Error ? e.message : e} Dry Run needs a browser with WebGL 2, such as a current Chrome, Edge, Firefox or Safari.` : 'Its data did not download. Check the connection and reload the page.'));
  }
}

void start();
