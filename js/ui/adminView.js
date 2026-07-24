/**
 * VAULTIS — Admin & settings.
 * Pillar weights, dashboard settings, default measure seeding, config
 * export/import, danger zone, and the persistence-risk help notes.
 */
import { h, clear, toast, confirmDialog } from './dom.js';
import { state, emit } from '../state.js';
import { PILLARS, defaultMeasures, normalizeWeights } from '../model/measure.js';
import { prefillSuggestions } from './measureBuilder.js';
import { savePillars, saveSettings, saveMeasure, deleteAllVaultisStatuses, hydrateCache, parseEntries } from '../store/statusStore.js';
import { exportConfig, parseConfigFile, importConfig } from '../store/configIO.js';
import { applyLoadedConfig } from '../state.js';
import { loadOperatingModel } from '../model/operatingModel.js';

export function renderAdmin(root) {
  clear(root);
  root.append(
    h('div', { class: 'view-head' }, h('h2', {}, 'Administration')),
    pillarWeightsCard(),
    settingsCard(),
    defaultsCard(root),
    backupCard(root),
    dangerCard(root),
    helpCard(),
  );
}

function pillarWeightsCard() {
  const weights = { ...state.pillars.weights };
  const inputs = {};
  const sumEl = h('span', {}, '');
  const updateSum = () => {
    const sum = Math.round(Object.values(weights).reduce((s, v) => s + (Number(v) || 0), 0) * 100) / 100;
    sumEl.textContent = `Total: ${sum}%`;
    sumEl.className = Math.abs(sum - 100) > 0.05 ? 'weight-bad' : 'weight-ok';
  };
  const card = h('div', { class: 'card' },
    h('h3', {}, 'Pillar weights'),
    h('p', { class: 'muted' }, 'How much each pillar contributes to the composite score. Must sum to 100%.'),
    h('div', { class: 'weight-grid' }, PILLARS.map((p) => {
      inputs[p.key] = h('input', {
        class: 'input input-sm', type: 'number', min: 0, step: 0.1, value: weights[p.key] ?? 0,
        oninput: (e) => { weights[p.key] = Number(e.target.value); updateSum(); },
      });
      return h('label', { class: 'field' },
        h('span', { class: 'field-label' }, h('span', { class: 'pillar-chip', style: `background:${p.color}` }, p.key), ` ${p.name}`),
        inputs[p.key]);
    })),
    h('div', { class: 'toolbar' },
      sumEl,
      h('button', {
        class: 'btn',
        onclick: () => {
          const items = PILLARS.map((p) => ({ key: p.key, weight: weights[p.key] }));
          normalizeWeights(items);
          for (const i of items) { weights[i.key] = i.weight; inputs[i.key].value = i.weight; }
          updateSum();
        },
      }, 'Normalize to 100'),
      h('button', {
        class: 'btn btn-primary',
        onclick: async () => {
          const sum = Object.values(weights).reduce((s, v) => s + (Number(v) || 0), 0);
          if (Math.abs(sum - 100) > 0.05) { toast('Weights must sum to 100% — use Normalize', 'error'); return; }
          state.pillars.weights = { ...weights };
          try { await savePillars(state.pillars); toast('Pillar weights saved', 'ok'); emit('config'); }
          catch (e) { toast(`Save failed: ${e.message}`, 'error'); }
        },
      }, 'Save weights'),
    ),
  );
  updateSum();
  return card;
}

function settingsCard() {
  const s = state.settings;
  const num = (key, label, min, max) => h('label', { class: 'field' },
    h('span', { class: 'field-label' }, label),
    h('input', { class: 'input input-sm', type: 'number', min, max, value: s[key], oninput: (e) => { s[key] = Number(e.target.value); } }));
  return h('div', { class: 'card' },
    h('h3', {}, 'Settings'),
    h('div', { class: 'form-grid' },
      num('pageSize', 'GraphQL page size (assets per query)', 50, 1000),
      num('snapshotCap', 'Snapshot retention (count)', 5, 1000),
      num('sampleThreshold', 'Sample when population exceeds', 1000, 10000000),
      num('sampleSize', 'Sample size (assets)', 1000, 1000000),
    ),
    h('div', { class: 'toolbar' },
      h('button', {
        class: 'btn btn-primary',
        onclick: async () => {
          try { await saveSettings(state.settings); toast('Settings saved', 'ok'); }
          catch (e) { toast(`Save failed: ${e.message}`, 'error'); }
        },
      }, 'Save settings'),
      h('button', {
        class: 'btn',
        onclick: async () => {
          await loadOperatingModel({ force: true });
          toast('Operating model refreshed', 'ok');
        },
      }, 'Refresh operating model'),
    ),
  );
}

function defaultsCard(root) {
  return h('div', { class: 'card' },
    h('h3', {}, 'Default measure sets'),
    h('p', { class: 'muted' },
      'Seeds two starter measures per pillar (14 total). Conditions are auto-mapped to your operating model; open any measure in the editor to adjust. Existing measures are untouched.'),
    h('button', {
      class: 'btn btn-primary',
      onclick: async () => {
        const existingDefaults = new Set(state.measures.filter((m) => m.isDefault).map((m) => `${m.pillar}:${m.name}`));
        const fresh = defaultMeasures().filter((m) => !existingDefaults.has(`${m.pillar}:${m.name}`));
        if (!fresh.length) { toast('Default measures already seeded', 'warn'); return; }
        try {
          for (const m of fresh) { prefillSuggestions(m); await saveMeasure(m); state.measures.push(m); }
          toast(`Seeded ${fresh.length} default measures`, 'ok');
          emit('config');
          renderAdmin(root);
        } catch (e) { toast(`Seeding failed: ${e.message}`, 'error'); }
      },
    }, 'Seed default measures'),
  );
}

function backupCard(root) {
  const fileInput = h('input', { type: 'file', accept: '.json', class: 'hidden' });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    try {
      const bundle = parseConfigFile(await file.text());
      const ok = await confirmDialog('Import configuration',
        h('p', {}, `Import ${bundle.measures?.length || 0} measures, ${bundle.questions?.length || 0} questions, pillar weights and settings from "${file.name}"? Existing items with the same ids are overwritten.`),
        'Import');
      if (!ok) return;
      const { written, state: loaded } = await importConfig(bundle);
      applyLoadedConfig(loaded);
      toast(`Imported ${written} config objects`, 'ok');
      renderAdmin(root);
    } catch (e) { toast(`Import failed: ${e.message}`, 'error'); }
    fileInput.value = '';
  });
  return h('div', { class: 'card' },
    h('h3', {}, 'Backup & restore'),
    h('p', { class: 'muted' }, 'Export the full VAULTIS configuration as JSON, or restore from a previous export.'),
    h('div', { class: 'toolbar' },
      h('button', { class: 'btn', onclick: () => exportConfig(state) }, 'Export config JSON'),
      h('button', { class: 'btn', onclick: () => fileInput.click() }, 'Import config JSON'),
      fileInput,
    ),
  );
}

function dangerCard(root) {
  return h('div', { class: 'card card-danger' },
    h('h3', {}, 'Danger zone'),
    h('p', { class: 'muted' }, 'Removes every VAULTIS_* custom status (all measures, questions, settings and snapshots). Non-VAULTIS statuses are never touched. Export a backup first.'),
    h('button', {
      class: 'btn btn-danger',
      onclick: async () => {
        const ok = await confirmDialog('Delete ALL VAULTIS configuration',
          h('p', {}, 'This deletes every VAULTIS_* status from Collibra. This cannot be undone. Continue?'), 'Delete everything');
        if (!ok) return;
        try {
          const n = await deleteAllVaultisStatuses();
          applyLoadedConfig(parseEntries(await hydrateCache()));
          toast(`Deleted ${n} VAULTIS statuses`, 'ok');
          renderAdmin(root);
        } catch (e) { toast(`Delete failed: ${e.message}`, 'error'); }
      },
    }, 'Delete all VAULTIS statuses'),
  );
}

function helpCard() {
  return h('div', { class: 'card' },
    h('h3', {}, 'How configuration is stored (please read)'),
    h('ul', { class: 'help-list' },
      h('li', {}, 'All VAULTIS configuration lives in Collibra ', h('b', {}, 'custom statuses'), ' whose names start with VAULTIS_. The JSON payload is base64-encoded in the status description.'),
      h('li', {}, 'Risk: a Collibra admin can delete these statuses from Settings → Statuses, and platform upgrades could in theory alter them. ', h('b', {}, 'Export a config backup regularly.')),
      h('li', {}, 'These statuses will appear in Collibra\'s status picker lists. Instruct users to ignore statuses prefixed VAULTIS_.'),
      h('li', {}, 'Scores are computed in your browser against live data; snapshots persist score history for trending.'),
      h('li', {}, 'If you lack permission to create statuses, configuration cannot be saved — ask an admin for the System administration / statuses permission.'),
    ),
  );
}
