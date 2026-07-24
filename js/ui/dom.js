/**
 * VAULTIS — Tiny DOM + chart helpers shared by all views.
 */

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v !== null && v !== undefined) el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

export function scoreClass(score) {
  if (score === null || score === undefined) return 'score-na';
  if (score >= 80) return 'score-good';
  if (score >= 50) return 'score-warn';
  return 'score-bad';
}

export function fmtScore(score) {
  return score === null || score === undefined ? '—' : `${score}`;
}

/** Modal confirm dialog. Returns a Promise<boolean>. */
export function confirmDialog(title, bodyNodes, confirmLabel = 'Confirm') {
  return new Promise((resolve) => {
    const overlay = h('div', { class: 'modal-overlay' });
    const close = (val) => { overlay.remove(); resolve(val); };
    overlay.append(
      h('div', { class: 'modal' },
        h('h3', {}, title),
        h('div', { class: 'modal-body' }, bodyNodes),
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn', onclick: () => close(false) }, 'Cancel'),
          h('button', { class: 'btn btn-primary', onclick: () => close(true) }, confirmLabel),
        ),
      ),
    );
    document.body.append(overlay);
  });
}

export function toast(message, kind = 'info') {
  const t = h('div', { class: `toast toast-${kind}` }, message);
  document.body.append(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 400); }, 4200);
}

const charts = new Map();

/** Create (or replace) a Chart.js chart on a canvas id. */
export function renderChart(canvas, config) {
  const key = canvas.id || canvas;
  if (charts.has(key)) charts.get(key).destroy();
  const chart = new window.Chart(canvas.getContext('2d'), config);
  charts.set(key, chart);
  return chart;
}

export function select(options, value, onChange, attrs = {}) {
  const sel = h('select', { class: 'input', ...attrs, onchange: (e) => onChange(e.target.value) });
  for (const o of options) {
    sel.append(h('option', { value: o.value, selected: String(o.value) === String(value) }, o.label));
  }
  return sel;
}
