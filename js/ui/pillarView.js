/**
 * VAULTIS — Pillar drill-down: measures grid with score, weight, population,
 * pass counts, unconfigured badges; add/edit/delete; weight normalization.
 */
import { h, clear, scoreClass, fmtScore, toast, confirmDialog } from './dom.js';
import { state, emit } from '../state.js';
import { pillarByKey, isConfigured, normalizeWeights } from '../model/measure.js';
import { saveMeasure, deleteMeasure } from '../store/statusStore.js';
import { exportCSV } from '../export/exporters.js';

export function renderPillar(root, pillarKey) {
  clear(root);
  const pillar = pillarByKey(pillarKey);
  if (!pillar) { root.append(h('p', {}, 'Unknown pillar.')); return; }
  const measures = state.measures.filter((m) => m.pillar === pillarKey);
  const results = state.results?.byMeasure || {};
  const pillarScore = state.results?.pillars?.[pillarKey] ?? null;

  root.append(
    h('div', { class: 'view-head' },
      h('div', {},
        h('h2', {}, h('span', { class: 'pillar-chip', style: `background:${pillar.color}` }, pillar.key), ` ${pillar.name}`),
        h('p', { class: 'muted' }, pillar.blurb),
      ),
      h('div', { class: `big-score ${scoreClass(pillarScore)}` }, fmtScore(pillarScore)),
    ),
    h('div', { class: 'toolbar' },
      h('button', { class: 'btn btn-primary', onclick: () => { location.hash = `#/measure/new?pillar=${pillarKey}`; } }, '+ Add measure'),
      h('button', {
        class: 'btn',
        onclick: async () => {
          normalizeWeights(measures);
          for (const m of measures) await saveMeasure(m);
          toast('Weights normalized to 100%', 'ok');
          emit('navigate');
        },
      }, 'Normalize weights'),
      h('button', {
        class: 'btn',
        onclick: () => exportCSV(
          measures.map((m) => {
            const r = results[m.id] || {};
            return {
              Measure: m.name, Enabled: m.enabled, Weight: m.weight, Mode: m.scoringMode,
              Score: r.unconfigured ? 'unconfigured' : fmtScore(r.score),
              Passed: r.passed ?? '', Failed: r.failed ?? '', Population: r.total ?? '',
            };
          }),
          ['Measure', 'Enabled', 'Weight', 'Mode', 'Score', 'Passed', 'Failed', 'Population'],
          `vaultis-${pillar.name.toLowerCase()}-measures.csv`,
        ),
      }, 'Export CSV'),
    ),
    measuresTable(measures, results),
  );
}

function measuresTable(measures, results) {
  const weightSum = Math.round(measures.filter((m) => m.enabled).reduce((s, m) => s + (m.weight || 0), 0) * 100) / 100;
  const table = h('table', { class: 'grid' },
    h('thead', {}, h('tr', {},
      ['Measure', 'Status', 'Weight %', 'Score', 'Passed', 'Failed', 'Population', ''].map((c) => h('th', {}, c)),
    )),
    h('tbody', {}, measures.length ? measures.map((m) => row(m, results[m.id])) :
      h('tr', {}, h('td', { colspan: 8, class: 'muted center' }, 'No measures yet — add one or seed the defaults from Admin.'))),
    h('tfoot', {}, h('tr', {},
      h('td', {}, 'Total (enabled)'),
      h('td', {}),
      h('td', { class: Math.abs(weightSum - 100) > 0.05 ? 'weight-bad' : '' }, `${weightSum}%`),
      h('td', { colspan: 5 }),
    )),
  );
  return h('div', { class: 'card' }, table);
}

function row(m, r) {
  const configured = isConfigured(m);
  return h('tr', { class: m.enabled ? '' : 'row-disabled' },
    h('td', {},
      h('a', { href: `#/measure/${m.id}` }, m.name),
      m.isDefault ? h('span', { class: 'badge badge-muted' }, 'default') : null,
    ),
    h('td', {}, configured
      ? h('span', { class: 'badge badge-ok' }, m.enabled ? 'active' : 'disabled')
      : h('span', { class: 'badge badge-warn', title: 'Map this measure to your operating model to include it in scoring' }, 'unconfigured')),
    h('td', {}, `${m.weight}`),
    h('td', { class: scoreClass(r?.unconfigured ? null : r?.score) }, r?.unconfigured ? '—' : fmtScore(r?.score)),
    h('td', {}, r?.passed ?? '—'),
    h('td', {}, r?.failed ?? '—'),
    h('td', {}, r?.total ?? '—', r?.estimated ? h('span', { class: 'badge badge-warn', title: 'Sampled population' }, '≈') : null),
    h('td', { class: 'row-actions' },
      h('button', { class: 'btn btn-sm', onclick: () => { location.hash = `#/measure/${m.id}/edit`; } }, 'Edit'),
      h('button', {
        class: 'btn btn-sm',
        onclick: async () => {
          m.enabled = !m.enabled;
          await saveMeasure(m);
          emit('navigate');
        },
      }, m.enabled ? 'Disable' : 'Enable'),
      h('button', {
        class: 'btn btn-sm btn-danger',
        onclick: async () => {
          const ok = await confirmDialog('Delete measure', h('p', {}, `Delete "${m.name}"? Its VAULTIS_CFG status will be removed.`), 'Delete');
          if (!ok) return;
          await deleteMeasure(m.id);
          state.measures = state.measures.filter((x) => x.id !== m.id);
          toast('Measure deleted', 'ok');
          emit('navigate');
        },
      }, '✕'),
    ),
  );
}
