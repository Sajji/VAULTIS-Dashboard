/**
 * VAULTIS — Q&A view.
 * Tab 1 (Question bank, admin): author questions per pillar; provision the
 *   backing "VAULTIS-{P}: …" string attribute type via REST — only after an
 *   explicit confirmation dialog — and assign it to the chosen asset types.
 * Tab 2 (Answer, steward): pick asset type → search asset → answer form that
 *   writes attribute values back through the API.
 */
import { h, clear, select, toast, confirmDialog } from './dom.js';
import { state, emit } from '../state.js';
import { getModel } from '../model/operatingModel.js';
import { PILLARS, OPERATORS } from '../model/measure.js';
import { newQuestion, isQuestionConfigured, provisionQuestionAttribute, attributeTypeNameFor, readAnswers, writeAnswer } from '../model/qa.js';
import { saveQuestion, deleteQuestion } from '../store/statusStore.js';
import { searchAssets } from '../api/rest.js';

let tab = 'bank';

export function renderQA(root) {
  clear(root);
  root.append(
    h('div', { class: 'view-head' }, h('h2', {}, 'Q&A assessments')),
    h('div', { class: 'tabs' },
      h('button', { class: `tab ${tab === 'bank' ? 'active' : ''}`, onclick: () => { tab = 'bank'; renderQA(root); } }, 'Question bank'),
      h('button', { class: `tab ${tab === 'answer' ? 'active' : ''}`, onclick: () => { tab = 'answer'; renderQA(root); } }, 'Answer questions'),
    ),
    tab === 'bank' ? bankTab(root) : answerTab(),
  );
}

// ── Question bank (admin) ───────────────────────────────────────────────────
function bankTab(root) {
  const wrap = h('div', {});
  wrap.append(
    h('div', { class: 'toolbar' },
      h('button', { class: 'btn btn-primary', onclick: () => editQuestion(newQuestion(), root, true) }, '+ Add question'),
    ),
    h('div', { class: 'card' },
      h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, ['Pillar', 'Question', 'Attribute type', 'Scoring', 'Status', ''].map((c) => h('th', {}, c)))),
        h('tbody', {}, state.questions.length ? state.questions.map((q) => bankRow(q, root)) :
          h('tr', {}, h('td', { colspan: 6, class: 'muted center' }, 'No questions yet.'))),
      ),
    ),
  );
  return wrap;
}

function bankRow(q, root) {
  const configured = isQuestionConfigured(q);
  return h('tr', {},
    h('td', {}, q.pillar),
    h('td', {}, q.prompt || q.shortName),
    h('td', { class: 'mono' }, attributeTypeNameFor(q)),
    h('td', {}, `${q.operator}${q.value ? ` "${q.value}"` : ''} · ${q.points} pt`),
    h('td', {}, configured
      ? h('span', { class: 'badge badge-ok' }, 'provisioned')
      : h('span', { class: 'badge badge-warn' }, 'not provisioned')),
    h('td', { class: 'row-actions' },
      !configured ? h('button', { class: 'btn btn-sm btn-primary', onclick: () => provision(q, root) }, 'Create attribute') : null,
      h('button', { class: 'btn btn-sm', onclick: () => editQuestion(q, root, false) }, 'Edit'),
      h('button', {
        class: 'btn btn-sm btn-danger',
        onclick: async () => {
          const ok = await confirmDialog('Delete question',
            h('p', {}, `Delete "${q.shortName}"? The Collibra attribute type (if created) is NOT deleted — only the VAULTIS question config.`), 'Delete');
          if (!ok) return;
          await deleteQuestion(q.id);
          state.questions = state.questions.filter((x) => x.id !== q.id);
          renderQA(root);
        },
      }, '✕'),
    ),
  );
}

async function provision(q, root) {
  const om = getModel();
  const typeNames = (q.assetTypeIds || []).map((id) => om.assetTypes.byId.get(id)?.name || id);
  const ok = await confirmDialog('Create Collibra attribute type',
    h('div', {},
      h('p', {}, 'This will make a WRITE to your Collibra operating model:'),
      h('ul', {},
        h('li', {}, `Create string attribute type: `, h('b', {}, attributeTypeNameFor(q))),
        h('li', {}, `Assign it to: ${typeNames.join(', ') || '(no asset types selected!)'}`),
      ),
      h('p', { class: 'muted' }, 'Idempotent: an existing type with the same name is reused.'),
    ), 'Create & assign');
  if (!ok) return;
  try {
    const res = await provisionQuestionAttribute(q);
    q.attributeTypeId = res.attributeTypeId;
    await saveQuestion(q);
    toast(`Attribute type ready (${res.name})`, 'ok');
    emit('config');
    renderQA(root);
  } catch (e) {
    toast(`Provisioning failed: ${e.message}`, 'error');
  }
}

function editQuestion(q, root, isNew) {
  const om = getModel();
  const draft = JSON.parse(JSON.stringify(q));
  const assetTypeChips = () => (draft.assetTypeIds || []).map((id) => om.assetTypes.byId.get(id)?.name || id).join(', ') || 'none';

  const typePicker = select(
    [{ value: '', label: '+ asset type…' }, ...om.assetTypes.list.map((t) => ({ value: t.id, label: t.name }))],
    '', (v) => { if (v && !draft.assetTypeIds.includes(v)) { draft.assetTypeIds.push(v); chipsEl.textContent = assetTypeChips(); } },
  );
  const chipsEl = h('span', { class: 'muted' }, assetTypeChips());

  const body = h('div', { class: 'form-grid' },
    lbl('Pillar', select(PILLARS.map((p) => ({ value: p.key, label: `${p.key} — ${p.name}` })), draft.pillar, (v) => { draft.pillar = v; })),
    lbl('Short name (used in attribute type name)', h('input', { class: 'input', value: draft.shortName, oninput: (e) => { draft.shortName = e.target.value; } })),
    lbl('Question prompt (shown to stewards)', h('input', { class: 'input', value: draft.prompt, oninput: (e) => { draft.prompt = e.target.value; } })),
    lbl('Guidance (optional help text)', h('input', { class: 'input', value: draft.guidance || '', oninput: (e) => { draft.guidance = e.target.value; } })),
    lbl('Applies to asset types', h('div', {}, typePicker, h('div', {}, chipsEl))),
    lbl('Scoring operator', select(OPERATORS.STRING.map((o) => ({ value: o.id, label: o.label })), draft.operator, (v) => { draft.operator = v; })),
    lbl('Operator value (if needed)', h('input', { class: 'input', value: draft.value ?? '', oninput: (e) => { draft.value = e.target.value; } })),
    lbl('Points', h('input', { class: 'input', type: 'number', min: 0, value: draft.points, oninput: (e) => { draft.points = Number(e.target.value); } })),
  );

  confirmDialog(isNew ? 'New question' : 'Edit question', body, 'Save').then(async (ok) => {
    if (!ok) return;
    if (!draft.shortName.trim()) { toast('Short name is required', 'error'); return; }
    try {
      await saveQuestion(draft);
      const idx = state.questions.findIndex((x) => x.id === draft.id);
      if (idx >= 0) state.questions[idx] = draft; else state.questions.push(draft);
      toast('Question saved', 'ok');
      renderQA(root);
    } catch (e) { toast(`Save failed: ${e.message}`, 'error'); }
  });
}

function lbl(label, control) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control);
}

// ── Answer form (steward) ───────────────────────────────────────────────────
function answerTab() {
  const om = getModel();
  let assetTypeId = '';
  const host = h('div', {});

  const provisioned = state.questions.filter((q) => q.enabled && isQuestionConfigured(q));
  if (!provisioned.length) {
    return h('div', { class: 'card' }, h('p', { class: 'muted' }, 'No provisioned questions yet. Create them in the Question bank tab.'));
  }

  const typeSel = select(
    [{ value: '', label: '— pick an asset type first —' },
     ...om.assetTypes.list.filter((t) => provisioned.some((q) => !q.assetTypeIds.length || q.assetTypeIds.includes(t.id)))
       .map((t) => ({ value: t.id, label: t.name }))],
    '', (v) => { assetTypeId = v; searchInput.disabled = !v; },
  );
  const searchInput = h('input', { class: 'input', placeholder: 'Search assets by name…', disabled: true });
  const hits = h('div', { class: 'pick-results hidden' });

  searchInput.addEventListener('input', async () => {
    const q = searchInput.value.trim();
    clear(hits);
    if (q.length < 2) { hits.classList.add('hidden'); return; }
    const page = await searchAssets(q, assetTypeId);
    for (const a of page.results || []) {
      hits.append(h('div', {
        class: 'pick-item',
        onmousedown: () => { hits.classList.add('hidden'); showAnswerForm(a, assetTypeId, host, provisioned); },
      }, a.displayName || a.name));
    }
    hits.classList.toggle('hidden', !(page.results || []).length);
  });

  return h('div', {},
    h('div', { class: 'card form-grid' },
      lbl('Asset type', typeSel),
      h('label', { class: 'field searchpick' }, h('span', { class: 'field-label' }, 'Asset'), searchInput, hits),
    ),
    host,
  );
}

async function showAnswerForm(asset, assetTypeId, host, provisioned) {
  clear(host);
  const questions = provisioned.filter((q) => !q.assetTypeIds.length || q.assetTypeIds.includes(assetTypeId));
  host.append(h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Loading current answers…')));
  const answers = await readAnswers(asset.id, questions);
  clear(host);

  const form = h('div', { class: 'card' },
    h('h3', {}, `Answers for: ${asset.displayName || asset.name}`),
    ...answers.map((a) => {
      const input = h('textarea', { class: 'input', rows: 2 }, a.value ? String(a.value).replace(/<[^>]*>/g, '') : '');
      const saveBtn = h('button', {
        class: 'btn btn-sm btn-primary',
        onclick: async () => {
          try {
            await writeAnswer(asset.id, a.question, input.value);
            toast('Answer saved to Collibra', 'ok');
          } catch (e) { toast(`Save failed: ${e.message}`, 'error'); }
        },
      }, 'Save');
      return h('div', { class: 'qa-item' },
        h('div', { class: 'qa-prompt' }, `[${a.question.pillar}] ${a.question.prompt || a.question.shortName}`,
          a.question.guidance ? h('div', { class: 'muted qa-guidance' }, a.question.guidance) : null),
        h('div', { class: 'qa-answer' }, input, saveBtn),
      );
    }),
  );
  host.append(form);
}
