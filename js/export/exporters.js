/**
 * VAULTIS — Exports: CSV / XLSX tables, PNG charts, one-click full scorecard.
 * XLSX via vendored SheetJS (window.XLSX); charts via Chart.js canvas → PNG.
 */

function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function stamp() { return new Date().toISOString().slice(0, 10); }

export function exportCSV(rows, headers, filename = `vaultis-${stamp()}.csv`) {
  const escape = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.map(escape).join(',')];
  for (const r of rows) lines.push(headers.map((h) => escape(r[h])).join(','));
  download(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }), filename);
}

export function exportXLSX(sheets, filename = `vaultis-${stamp()}.xlsx`) {
  const wb = window.XLSX.utils.book_new();
  for (const { name, rows } of sheets) {
    const ws = window.XLSX.utils.json_to_sheet(rows);
    window.XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  }
  window.XLSX.writeFile(wb, filename);
}

export function exportChartPNG(chart, filename = `vaultis-chart-${stamp()}.png`) {
  const url = chart.toBase64Image('image/png', 1);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
}

/** One-click full scorecard workbook. */
export function exportScorecard(state, pillarsMeta) {
  const results = state.results;
  if (!results) return;
  const summary = [
    { Metric: 'Composite VAULTIS Score', Value: results.composite ?? 'n/a', TakenAt: results.takenAt },
    ...pillarsMeta.map((p) => ({ Metric: `${p.name} (${p.key})`, Value: results.pillars[p.key] ?? 'n/a', Weight: state.pillars.weights[p.key] })),
  ];
  const measureRows = state.measures.map((m) => {
    const r = results.byMeasure[m.id] || {};
    return {
      Pillar: m.pillar, Measure: m.name, Enabled: m.enabled, Weight: m.weight,
      Mode: m.scoringMode, Score: r.unconfigured ? 'unconfigured' : (r.score ?? 'n/a'),
      Passed: r.passed ?? '', Failed: r.failed ?? '', Population: r.total ?? '',
      Estimated: r.estimated ? 'yes' : '',
    };
  });
  const trendRows = state.snapshots.map((s) => ({
    TakenAt: s.takenAt, Composite: s.composite,
    ...Object.fromEntries(pillarsMeta.map((p) => [p.name, s.pillars?.[p.key] ?? ''])),
  }));
  exportXLSX(
    [
      { name: 'Summary', rows: summary },
      { name: 'Measures', rows: measureRows },
      { name: 'Trend', rows: trendRows },
    ],
    `vaultis-scorecard-${stamp()}.xlsx`
  );
}
