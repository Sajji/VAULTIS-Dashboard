/**
 * VAULTIS — App bootstrap + hash router.
 */
import { refreshCsrfToken, getSession } from './api/client.js';
import { loadOperatingModel } from './model/operatingModel.js';
import { hydrateCache, parseEntries } from './store/statusStore.js';
import { state, applyLoadedConfig, on, emit } from './state.js';
import { defaultPillarConfig, PILLARS } from './model/measure.js';
import { h, clear, toast } from './ui/dom.js';
import { renderExec } from './ui/execView.js';
import { renderPillar } from './ui/pillarView.js';
import { renderMeasureBuilder } from './ui/measureBuilder.js';
import { renderMeasureDetail } from './ui/measureDetailView.js';
import { renderAssetDive } from './ui/assetDiveView.js';
import { renderQA } from './ui/qaView.js';
import { renderAdmin } from './ui/adminView.js';

const view = () => document.getElementById('view');

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '') || 'exec';
  const [pathPart, queryPart] = raw.split('?');
  const segs = pathPart.split('/').filter(Boolean);
  const params = Object.fromEntries(new URLSearchParams(queryPart || ''));
  return { segs: segs.length ? segs : ['exec'], params };
}

function route() {
  if (!state.ready) return;
  const { segs, params } = parseHash();
  const root = view();
  document.querySelectorAll('.nav a').forEach((a) => {
    a.classList.toggle('active', a.getAttribute('href') === `#/${segs[0]}`);
  });
  try {
    switch (segs[0]) {
      case 'exec': renderExec(root); break;
      case 'pillar': renderPillar(root, segs[1]); break;
      case 'measure':
        if (segs[1] === 'new' || segs[2] === 'edit') renderMeasureBuilder(root, segs[1], params);
        else renderMeasureDetail(root, segs[1]);
        break;
      case 'assets': renderAssetDive(root, params); break;
      case 'qa': renderQA(root); break;
      case 'admin': renderAdmin(root); break;
      default: renderExec(root);
    }
  } catch (e) {
    clear(root).append(h('div', { class: 'card' }, h('p', { class: 'score-bad' }, `Render error: ${e.message}`)));
  }
}

async function boot() {
  const root = view();
  const status = (msg) => { clear(root).append(h('div', { class: 'boot' }, h('div', { class: 'spinner' }), h('p', {}, msg))); };
  try {
    status('Connecting to your Collibra session…');
    await refreshCsrfToken();
    state.user = (await getSession())?.user || null;

    status('Loading operating model…');
    await loadOperatingModel({
      onProgress: (step, i, n) => status(`Loading operating model… ${step} (${i}/${n})`),
    });

    status('Loading VAULTIS configuration…');
    let entries = [];
    try {
      entries = await hydrateCache();
    } catch (e) {
      toast(`Could not read configuration statuses (${e.message}). Running with in-memory defaults.`, 'warn');
    }
    const cfg = parseEntries(entries);
    if (!cfg.pillars) cfg.pillars = defaultPillarConfig();
    applyLoadedConfig(cfg);

    const userName = state.user?.userName || state.user?.firstName || '';
    const badge = document.getElementById('userBadge');
    if (badge) badge.textContent = userName ? `Signed in as ${userName}` : 'Connected';

    state.ready = true;
    route();
  } catch (e) {
    clear(root).append(
      h('div', { class: 'card boot-error' },
        h('h2', {}, 'VAULTIS could not start'),
        h('p', {}, e.message),
        h('p', { class: 'muted' }, 'Open this page from your Collibra environment while logged in, e.g. {your-collibra-url}/images/vaultis/index.html'),
        h('button', { class: 'btn btn-primary', onclick: () => location.reload() }, 'Retry'),
      ),
    );
  }
}

window.addEventListener('hashchange', route);
on('navigate', route);
on('config', () => { /* views re-render on navigate; keep hook for future */ });

boot();
