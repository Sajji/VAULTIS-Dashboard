/**
 * VAULTIS — Measure drill-down: spreadsheet-style results table + chart with
 * smart defaults (pass/fail composition → donut, failure distribution → bar).
 */
import { h, clear, renderChart, scoreClass, fmtScore } from './dom.js';
import { state } from '../state.js';
import { pillarByKey, leafConditions } from '../model/measure.js';
import { getModel } from '../model/operatingModel.js';
import { exportCSV, exportXLSX, exportChartPNG } from '../export/exporters.js';
import { baseURL } from '../api/client.js';

export function renderMeasureDetail(root, measureId) {
  clear(root);
  const measure = state.measures.find((m) => m.id === measureId);
  if (!measure) { root.append(h('p', {}, 'Measure not found.')); return; }
  const r = state.results?.byMeasure?.[measure.id];
  const pillar = pillarByKey(measure.pillar);

  root.append(
    h('div', { class: 'view-head' },
      h('div', {},
        h('h2', {}, h('span', { class: 'pillar-chip', style: `background:${pillar.color}` }, pillar.key), ` ${measure.name}`),
        h('p', { class: 'muted' }, measure.description || ''),
      ),
      h('div', {},
        h('div', { class: `big-score ${scoreClass(r?.score)}` }, fmtScore(r?.score)),
        h('button', { class: 'btn btn-sm', onclick: () => { location.hash = `#/measure/${measure.id}/edit`; } }, 'Edit'),
      ),
    ),
  );

  if (!r || r.unconfigured) {
    root.append(h('div', { class: 'card' }, h('p', { class: 'muted' },
      r?.unconfigured
        ? 'This measure is unconfigured — map its conditions to your operating model in the editor.'
        : 'No results yet. Run scoring from the Executive view.')));
    return;
  }

  const condName = conditionNamer(measure);
  const failCounts = new Map();
  for (const s of r.samples) for (const cid of s.failedConditions) failCounts.set(cid, (failCounts.get(cid) || 0) + 1);

  root.append(
    h('div', { class: 'exec-grid' },
      h('div', { class: 'card chart-card' },
        h('div', { class: 'card-head' }, h('h3', {}, 'Pass / fail'), pngBtn('donutChart')),
        h('canvas', { id: 'donutChart', height: 300 }),
      ),
      h('div', { class: 'card chart-card' },
        h('div', { class: 'card-head' }, h('h3', {}, 'Failures by rule (sampled)'), pngBtn('failChart')),
        h('canvas', { id: 'failChart', height: 300 }),
      ),
    ),
    h('div', { class: 'card' },
      h('div', { class: 'card-head' },
        h('h3', {}, `Failing assets (first ${r.samples.length} of ${r.failed})`),
        h('div', {},
          h('button', { class: 'btn btn-sm', onclick: () => exportSamples(r, condName, 'csv', measure) }, 'CSV'),
          h('button', { class: 'btn btn-sm', onclick: () => exportSamples(r, condName, 'xlsx', measure) }, 'XLSX'),
        ),
      ),
      h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Asset'), h('th', {}, 'Failed rules'), h('th', {}, ''))),
        h('tbody', {}, r.samples.map((s) => h('tr', {},
          h('td', {}, s.displayName || s.id),
          h('td', {}, s.failedConditions.map(condName).join('; ')),
          h('td', {},
            h('a', { class: 'btn btn-sm', href: `${baseURL}/asset/${s.id}`, target: '_blank', rel: 'noopener' }, 'Open in Collibra'),
            h('a', { class: 'btn btn-sm', href: `#/assets?assetId=${s.id}` }, 'Deep dive'),
          ),
        ))),
      ),
    ),
  );

  renderChart(document.getElementById('donutChart'), {
    type: 'doughnut',
    data: {
      labels: ['Passed', 'Failed'],
      datasets: [{ data: [r.passed, r.failed], backgroundColor: ['#59a14f', '#e15759'] }],
    },
    options: { responsive: true, maintainAspectRatio: false },
  });
  const failEntries = [...failCounts.entries()];
  renderChart(document.getElementById('failChart'), {
    type: 'bar',
    data: {
      labels: failEntries.map(([cid]) => condName(cid)),
      datasets: [{ data: failEntries.map(([, n]) => n), backgroundColor: '#f28e2b' }],
    },
    options: { responsive: true, maintainAspectRatio: false, indexAxis: 'y', plugins: { legend: { display: false } } },
  });
}

function pngBtn(canvasId) {
  return h('button', {
    class: 'btn btn-sm',
    onclick: () => {
      const canvas = document.getElementById(canvasId);
      const chart = window.Chart.getChart(canvas);
      if (chart) exportChartPNG(chart, `vaultis-${canvasId}.png`);
    },
  }, 'PNG');
}

function conditionNamer(measure) {
  const om = getModel();
  const map = new Map();
  for (const c of leafConditions(measure.rootGroup)) {
    let label = c.kind;
    if (c.kind === 'attribute') label = `${om.attributeTypes.byId.get(c.attributeTypeId)?.name || c.suggestedName || '?'} ${c.operator}`;
    if (c.kind === 'relation') label = `relation ${om.relationTypes.byId.get(c.relationTypeId)?.role || '?'} ≥ ${c.minCount}`;
    if (c.kind === 'responsibility') label = `${c.roleName} assigned`;
    if (c.kind === 'status') label = `status ∈ [${(c.statusIds || []).map((id) => om.statuses.byId.get(id)?.name).filter(Boolean).join(', ')}]`;
    map.set(c.id, label);
  }
  return (cid) => map.get(cid) || cid;
}

function exportSamples(r, condName, format, measure) {
  const rows = r.samples.map((s) => ({
    Asset: s.displayName || '', AssetId: s.id,
    FailedRules: s.failedConditions.map(condName).join('; '),
  }));
  if (format === 'csv') exportCSV(rows, ['Asset', 'AssetId', 'FailedRules'], `vaultis-failing-${measure.name}.csv`);
  else exportXLSX([{ name: 'Failing assets', rows }], `vaultis-failing-${measure.name}.xlsx`);
}
