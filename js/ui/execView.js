/**
 * VAULTIS — Executive landing view.
 * Composite score with trend delta, switchable radar/bar/line pillar chart,
 * seven pillar tiles, scoring run controls with progress + cancellation.
 */
import { h, clear, renderChart, scoreClass, fmtScore, toast } from './dom.js';
import { state, emit } from '../state.js';
import { PILLARS } from '../model/measure.js';
import { runScorecard } from '../engine/scorer.js';
import { saveSnapshot, saveSettings } from '../store/statusStore.js';
import { exportScorecard, exportChartPNG } from '../export/exporters.js';

let pillarChart = null;
let trendChart = null;

export function renderExec(root) {
  clear(root);
  const results = state.results || lastSnapshotAsResults();
  const prev = state.snapshots.length > 1 ? state.snapshots[state.snapshots.length - 2] : null;
  const delta = results && prev && results.composite !== null && prev.composite !== null
    ? Math.round((results.composite - prev.composite) * 10) / 10 : null;

  const progressBar = h('div', { class: 'progress hidden' },
    h('div', { class: 'progress-fill' }),
    h('span', { class: 'progress-label' }, ''));

  const runBtn = h('button', {
    class: 'btn btn-primary',
    onclick: () => startRun(progressBar, runBtn, cancelBtn),
  }, state.scoring ? 'Scoring…' : 'Run scoring');
  const cancelBtn = h('button', {
    class: `btn ${state.scoring ? '' : 'hidden'}`,
    onclick: () => state.scoring?.controller.abort(),
  }, 'Cancel');

  root.append(
    h('div', { class: 'exec-header' },
      h('div', { class: `composite-card ${scoreClass(results?.composite)}` },
        h('div', { class: 'composite-label' }, 'Composite VAULTIS Score'),
        h('div', { class: 'composite-value' }, fmtScore(results?.composite)),
        delta !== null
          ? h('div', { class: `composite-delta ${delta >= 0 ? 'up' : 'down'}` }, `${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)} vs previous`)
          : h('div', { class: 'composite-delta' }, results ? (results.takenAt ? `as of ${results.takenAt.slice(0, 16).replace('T', ' ')}` : '') : 'No scores yet — run scoring'),
      ),
      h('div', { class: 'exec-actions' },
        runBtn, cancelBtn,
        h('button', { class: 'btn', onclick: () => state.results ? exportScorecard(state, PILLARS) : toast('Run scoring first', 'warn') }, 'Export scorecard'),
        progressBar,
      ),
    ),
    h('div', { class: 'exec-grid' },
      h('div', { class: 'card chart-card' },
        h('div', { class: 'card-head' },
          h('h3', {}, 'Pillar profile'),
          h('div', {},
            chartTypeSelect(),
            h('button', { class: 'btn btn-sm', onclick: () => pillarChart && exportChartPNG(pillarChart, 'vaultis-pillars.png') }, 'PNG'),
          ),
        ),
        h('canvas', { id: 'pillarChart', height: 340 }),
      ),
      h('div', { class: 'card chart-card' },
        h('div', { class: 'card-head' },
          h('h3', {}, 'Composite trend'),
          h('button', { class: 'btn btn-sm', onclick: () => trendChart && exportChartPNG(trendChart, 'vaultis-trend.png') }, 'PNG'),
        ),
        h('canvas', { id: 'trendChart', height: 340 }),
      ),
    ),
    h('div', { class: 'pillar-tiles' }, PILLARS.map((p) => pillarTile(p, results))),
  );

  drawPillarChart(results);
  drawTrendChart();
}

function pillarTile(p, results) {
  const score = results?.pillars?.[p.key] ?? null;
  const measures = state.measures.filter((m) => m.pillar === p.key);
  return h('a', { class: `tile ${scoreClass(score)}`, href: `#/pillar/${p.key}` },
    h('div', { class: 'tile-key', style: `background:${p.color}` }, p.key),
    h('div', { class: 'tile-body' },
      h('div', { class: 'tile-name' }, p.name),
      h('div', { class: 'tile-score' }, fmtScore(score)),
      h('div', { class: 'tile-meta' }, `${measures.filter((m) => m.enabled).length}/${measures.length} measures · weight ${state.pillars.weights[p.key] ?? 0}%`),
    ),
  );
}

function chartTypeSelect() {
  const sel = h('select', { class: 'input input-sm' });
  for (const t of ['radar', 'bar', 'line', 'polarArea']) {
    sel.append(h('option', { value: t, selected: state.settings.chartType === t }, t));
  }
  sel.addEventListener('change', async () => {
    state.settings.chartType = sel.value;
    drawPillarChart(state.results || lastSnapshotAsResults());
    try { await saveSettings(state.settings); } catch { /* non-fatal */ }
  });
  return sel;
}

function drawPillarChart(results) {
  const canvas = document.getElementById('pillarChart');
  if (!canvas) return;
  const type = state.settings.chartType || 'radar';
  pillarChart = renderChart(canvas, {
    type,
    data: {
      labels: PILLARS.map((p) => p.name),
      datasets: [{
        label: 'Pillar score',
        data: PILLARS.map((p) => results?.pillars?.[p.key] ?? 0),
        backgroundColor: type === 'radar' || type === 'line' ? 'rgba(78,121,167,0.25)' : PILLARS.map((p) => p.color),
        borderColor: '#4e79a7',
        borderWidth: 2,
        fill: type === 'radar',
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: type === 'radar' ? { r: { min: 0, max: 100, ticks: { stepSize: 20 } } }
        : type === 'polarArea' ? { r: { min: 0, max: 100 } }
        : { y: { min: 0, max: 100 } },
      plugins: { legend: { display: false } },
    },
  });
}

function drawTrendChart() {
  const canvas = document.getElementById('trendChart');
  if (!canvas) return;
  const snaps = state.snapshots;
  trendChart = renderChart(canvas, {
    type: 'line',
    data: {
      labels: snaps.map((s) => s.takenAt?.slice(0, 10) || ''),
      datasets: [
        { label: 'Composite', data: snaps.map((s) => s.composite), borderColor: '#222', borderWidth: 3, tension: 0.25 },
        ...PILLARS.map((p) => ({
          label: p.name, data: snaps.map((s) => s.pillars?.[p.key] ?? null),
          borderColor: p.color, borderWidth: 1.5, tension: 0.25, hidden: true,
        })),
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      scales: { y: { min: 0, max: 100 } },
    },
  });
}

function lastSnapshotAsResults() {
  const s = state.snapshots[state.snapshots.length - 1];
  return s ? { composite: s.composite, pillars: s.pillars, byMeasure: s.byMeasure || {}, takenAt: s.takenAt } : null;
}

async function startRun(progressBar, runBtn, cancelBtn) {
  if (state.scoring) return;
  const controller = new AbortController();
  state.scoring = { controller };
  runBtn.textContent = 'Scoring…';
  cancelBtn.classList.remove('hidden');
  progressBar.classList.remove('hidden');
  const fill = progressBar.querySelector('.progress-fill');
  const label = progressBar.querySelector('.progress-label');

  try {
    const results = await runScorecard(state.measures, state.pillars, {
      signal: controller.signal,
      pageSize: state.settings.pageSize,
      sampleThreshold: state.settings.sampleThreshold,
      sampleSize: state.settings.sampleSize,
      onProgress: (p) => {
        const base = p.measureCount ? (p.measureIndex / p.measureCount) : 0;
        const inner = p.expected ? Math.min(1, p.scanned / p.expected) / (p.measureCount || 1) : 0;
        fill.style.width = `${Math.round((base + inner) * 100)}%`;
        label.textContent = p.measureName
          ? `${p.measureName} — ${p.scanned ?? 0}${p.expected ? ` / ${p.expected}` : ''} assets`
          : '';
      },
    });
    state.results = results;
    const snapshot = { takenAt: results.takenAt, composite: results.composite, pillars: results.pillars };
    try {
      await saveSnapshot(snapshot, state.settings.snapshotCap);
      state.snapshots.push(snapshot);
    } catch (e) {
      toast(`Scores computed but snapshot could not be saved (${e.message})`, 'warn');
    }
    toast('Scoring complete', 'ok');
  } catch (e) {
    if (e.name === 'AbortError') toast('Scoring cancelled', 'warn');
    else toast(`Scoring failed: ${e.message}`, 'error');
  } finally {
    state.scoring = null;
    emit('navigate'); // re-render current view
  }
}
