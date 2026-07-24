/**
 * VAULTIS — Asset deep-dive.
 * Search is filtered by asset type FIRST (per spec), then any single asset can
 * be evaluated against every applicable measure: rule-by-rule pass/fail plus
 * its Q&A answers.
 */
import { h, clear, select, scoreClass, toast } from './dom.js';
import { state } from '../state.js';
import { getModel } from '../model/operatingModel.js';
import { searchAssets } from '../api/rest.js';
import { fetchAssetById } from '../api/graphql.js';
import { scoreSingleAsset } from '../engine/scorer.js';
import { isConfigured, leafConditions } from '../model/measure.js';
import { readAnswers } from '../model/qa.js';
import { baseURL } from '../api/client.js';

export function renderAssetDive(root, params = {}) {
  clear(root);
  const om = getModel();
  let assetTypeId = '';
  const resultsHost = h('div', {});

  const typeSel = select(
    [{ value: '', label: '— pick an asset type first —' }, ...om.assetTypes.list.map((t) => ({ value: t.id, label: t.name }))],
    '', (v) => { assetTypeId = v; searchInput.disabled = !v; },
  );
  const searchInput = h('input', { class: 'input', placeholder: 'Search assets by name…', disabled: true });
  const hits = h('div', { class: 'pick-results hidden' });

  searchInput.addEventListener('input', debounce(async () => {
    const q = searchInput.value.trim();
    clear(hits);
    if (q.length < 2) { hits.classList.add('hidden'); return; }
    try {
      const page = await searchAssets(q, assetTypeId);
      for (const a of page.results || []) {
        hits.append(h('div', {
          class: 'pick-item',
          onmousedown: () => { hits.classList.add('hidden'); evaluate(a.id, resultsHost); },
        }, `${a.displayName || a.name} `, h('span', { class: 'muted' }, a.domain?.name || '')));
      }
      hits.classList.toggle('hidden', !(page.results || []).length);
    } catch (e) { toast(e.message, 'error'); }
  }, 300));

  root.append(
    h('div', { class: 'view-head' }, h('h2', {}, 'Asset deep dive')),
    h('div', { class: 'card form-grid' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Asset type'), typeSel),
      h('label', { class: 'field searchpick' }, h('span', { class: 'field-label' }, 'Asset'), searchInput, hits),
    ),
    resultsHost,
  );

  if (params.assetId) evaluate(params.assetId, resultsHost);
}

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

async function evaluate(assetId, host) {
  clear(host);
  host.append(h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Evaluating…')));
  try {
    const results = await scoreSingleAsset(assetId, state.measures, (id, fields) => fetchAssetById(id, fields));
    const om = getModel();
    clear(host);
    if (!results.length) {
      host.append(h('div', { class: 'card' }, h('p', { class: 'muted' }, 'No configured measures apply. Configure measures first.')));
      return;
    }
    const asset = results[0].asset;
    const passedCount = results.filter((r) => r.passed).length;

    host.append(
      h('div', { class: 'view-head' },
        h('div', {},
          h('h3', {}, asset.displayName || assetId),
          h('a', { class: 'muted', href: `${baseURL}/asset/${assetId}`, target: '_blank', rel: 'noopener' }, 'Open in Collibra ↗'),
        ),
        h('div', { class: `big-score ${scoreClass((passedCount / results.length) * 100)}` }, `${passedCount}/${results.length}`),
      ),
      ...results.map((r) => h('div', { class: 'card' },
        h('div', { class: 'card-head' },
          h('h4', {}, `[${r.measure.pillar}] ${r.measure.name}`),
          h('span', { class: `badge ${r.passed ? 'badge-ok' : 'badge-bad'}` }, r.passed ? 'PASS' : 'FAIL'),
        ),
        h('table', { class: 'grid' },
          h('tbody', {}, r.details.map((d) => h('tr', {},
            h('td', {}, describeCondition(d.condition, om)),
            h('td', { class: d.passed ? 'score-good' : 'score-bad' }, d.passed ? '✓' : '✗'),
            r.measure.scoringMode === 'points' ? h('td', {}, `${d.passed ? d.condition.points : 0}/${d.condition.points} pts`) : null,
          ))),
        ),
      )),
    );

    // Q&A answers for this asset
    const questions = state.questions.filter((q) => q.enabled && q.attributeTypeId);
    if (questions.length) {
      const answers = await readAnswers(assetId, questions);
      host.append(h('div', { class: 'card' },
        h('h4', {}, 'Q&A answers'),
        h('table', { class: 'grid' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Question'), h('th', {}, 'Answer'))),
          h('tbody', {}, answers.map((a) => h('tr', {},
            h('td', {}, `[${a.question.pillar}] ${a.question.prompt || a.question.shortName}`),
            h('td', {}, a.value ? String(a.value).replace(/<[^>]*>/g, '') : h('span', { class: 'muted' }, 'unanswered')),
          ))),
        ),
      ));
    }
  } catch (e) {
    clear(host);
    host.append(h('div', { class: 'card' }, h('p', { class: 'score-bad' }, `Evaluation failed: ${e.message}`)));
  }
}

function describeCondition(c, om) {
  if (c.kind === 'attribute') return `${om.attributeTypes.byId.get(c.attributeTypeId)?.name || c.suggestedName || '?'} — ${c.operator}${c.value !== null && c.value !== undefined ? ` "${c.value}"` : ''}`;
  if (c.kind === 'relation') {
    const rt = om.relationTypes.byId.get(c.relationTypeId);
    return `has ≥ ${c.minCount} ${c.direction === 'in' ? 'incoming' : 'outgoing'} "${rt?.role || '?'}" relations`;
  }
  if (c.kind === 'responsibility') return `has ≥ ${c.minCount} "${c.roleName}" responsibility`;
  if (c.kind === 'status') return `status is one of [${(c.statusIds || []).map((id) => om.statuses.byId.get(id)?.name).filter(Boolean).join(', ')}]`;
  return c.kind;
}
