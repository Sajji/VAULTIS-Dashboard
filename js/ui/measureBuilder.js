/**
 * VAULTIS — Measure builder.
 * Population picker (asset type + optional domain/community), scoring mode,
 * and a recursive AND/OR/NOT condition-group editor. Every picker is fed from
 * the live operating model — nothing is hardcoded. Default measures arrive
 * here "unconfigured" with suggested names pre-matched when possible.
 */
import { h, clear, select, toast } from './dom.js';
import { state, emit } from '../state.js';
import { getModel, attributeKind, allowedValuesFor } from '../model/operatingModel.js';
import {
  PILLARS, OPERATORS, cond, newMeasure, validateMeasure, isConfigured, leafConditions,
} from '../model/measure.js';
import { saveMeasure } from '../store/statusStore.js';

export function renderMeasureBuilder(root, measureId, params = {}) {
  clear(root);
  const isNew = measureId === 'new';
  let measure;
  if (isNew) {
    measure = newMeasure({ pillar: params.pillar || 'V' });
  } else {
    const existing = state.measures.find((m) => m.id === measureId);
    if (!existing) { root.append(h('p', {}, 'Measure not found.')); return; }
    measure = JSON.parse(JSON.stringify(existing)); // edit a copy; commit on save
  }
  prefillSuggestions(measure);

  const container = h('div', { class: 'builder' });
  root.append(
    h('div', { class: 'view-head' },
      h('h2', {}, isNew ? 'New measure' : `Edit: ${measure.name}`),
      h('div', {},
        h('button', { class: 'btn', onclick: () => history.back() }, 'Cancel'),
        h('button', { class: 'btn btn-primary', onclick: () => save(measure, isNew) }, 'Save measure'),
      ),
    ),
    container,
  );
  draw(container, measure);
}

export function prefillSuggestions(measure) {
  const m = getModel();
  for (const c of leafConditions(measure.rootGroup)) {
    if (c.kind === 'attribute' && !c.attributeTypeId && c.suggestedName) {
      const hit = m.attributeTypes.byName.get(c.suggestedName.toLowerCase());
      if (hit) c.attributeTypeId = hit.id;
    }
    if (c.kind === 'relation' && !c.relationTypeId && c.suggestedRole) {
      const hit = m.relationTypes.list.find((r) => (r.role || '').toLowerCase() === c.suggestedRole.toLowerCase());
      if (hit) c.relationTypeId = hit.id;
    }
    if (c.kind === 'responsibility' && !c.roleName && c.suggestedRole) c.roleName = c.suggestedRole;
    if (c.kind === 'status' && !(c.statusIds || []).length && (c.suggestedNames || []).length) {
      c.statusIds = c.suggestedNames
        .map((n) => m.statuses.byName.get(n.toLowerCase())?.id)
        .filter(Boolean);
    }
  }
}

function draw(container, measure) {
  clear(container);
  const om = getModel();
  const configured = isConfigured(measure);

  container.append(
    h('div', { class: 'card form-grid' },
      field('Name', h('input', { class: 'input', value: measure.name, oninput: (e) => { measure.name = e.target.value; } })),
      field('Pillar', select(PILLARS.map((p) => ({ value: p.key, label: `${p.key} — ${p.name}` })), measure.pillar, (v) => { measure.pillar = v; })),
      field('Weight within pillar (%)', h('input', { class: 'input', type: 'number', min: 0, step: 0.1, value: measure.weight, oninput: (e) => { measure.weight = Number(e.target.value); } })),
      field('Scoring mode', select(
        [{ value: 'passfail', label: 'Pass / fail (asset passes when rules pass)' }, { value: 'points', label: 'Points (partial credit per condition)' }],
        measure.scoringMode, (v) => { measure.scoringMode = v; draw(container, measure); },
      )),
      field('Description', h('input', { class: 'input', value: measure.description || '', oninput: (e) => { measure.description = e.target.value; } })),
      field('', h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: measure.enabled, onchange: (e) => { measure.enabled = e.target.checked; } }),
        ' Enabled (included in scoring runs)')),
    ),
    h('div', { class: 'card' },
      h('h3', {}, 'Population ', configured ? h('span', { class: 'badge badge-ok' }, 'configured') : h('span', { class: 'badge badge-warn' }, 'unconfigured')),
      h('p', { class: 'muted' }, 'Which assets does this measure score? Asset type is required; domain or community scope is optional.'),
      h('div', { class: 'form-grid' },
        field('Asset type', multiPicker(om.assetTypes.list, measure.population.assetTypeIds, () => draw(container, measure))),
        field('Domains (optional)', multiPicker(om.domains.list, measure.population.domainIds, () => draw(container, measure))),
        field('Communities (optional)', multiPicker(om.communities.list, measure.population.communityIds, () => draw(container, measure))),
      ),
    ),
    h('div', { class: 'card' },
      h('h3', {}, 'Rules'),
      h('p', { class: 'muted' }, 'An asset passes when the root group evaluates true. Groups can be nested with AND / OR / NOT.'),
      groupEditor(measure.rootGroup, measure, () => draw(container, measure), true),
    ),
  );
}

function field(label, control) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control);
}

function multiPicker(items, selectedIds, onChange) {
  const wrap = h('div', { class: 'multipick' });
  const chips = h('div', { class: 'chips' }, selectedIds.map((id) => {
    const item = items.find((i) => i.id === id);
    return h('span', { class: 'chip' }, item?.name || id,
      h('button', { class: 'chip-x', onclick: () => { selectedIds.splice(selectedIds.indexOf(id), 1); onChange(); } }, '×'));
  }));
  const input = h('input', { class: 'input', placeholder: 'Type to search…', list: undefined });
  const results = h('div', { class: 'pick-results hidden' });
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    clear(results);
    if (!q) { results.classList.add('hidden'); return; }
    const hits = items.filter((i) => i.name?.toLowerCase().includes(q) && !selectedIds.includes(i.id)).slice(0, 12);
    for (const hitItem of hits) {
      results.append(h('div', {
        class: 'pick-item',
        onmousedown: () => { selectedIds.push(hitItem.id); onChange(); },
      }, hitItem.name));
    }
    results.classList.toggle('hidden', !hits.length);
  });
  input.addEventListener('blur', () => setTimeout(() => results.classList.add('hidden'), 150));
  wrap.append(chips, input, results);
  return wrap;
}

function groupEditor(group, measure, redraw, isRoot = false) {
  const el = h('div', { class: `group ${isRoot ? 'group-root' : ''}` },
    h('div', { class: 'group-head' },
      select([
        { value: 'AND', label: 'ALL must pass (AND)' },
        { value: 'OR', label: 'ANY may pass (OR)' },
        { value: 'NOT', label: 'NONE may pass (NOT)' },
      ], group.op, (v) => { group.op = v; redraw(); }, { class: 'input input-sm' }),
      h('span', { class: 'spacer' }),
      addMenu(group, redraw),
      !isRoot ? h('button', { class: 'btn btn-sm btn-danger', onclick: () => { group._delete = true; redraw(); } }, 'Remove group') : null,
    ),
    h('div', { class: 'group-body' },
      (group.children || []).filter((c) => !c._delete).map((child) =>
        child.kind === 'group'
          ? groupEditor(child, measure, redraw)
          : conditionEditor(child, group, measure, redraw)),
    ),
  );
  group.children = (group.children || []).filter((c) => !c._delete);
  return el;
}

function addMenu(group, redraw) {
  return select([
    { value: '', label: '+ Add…' },
    { value: 'attribute', label: 'Attribute condition' },
    { value: 'relation', label: 'Relation condition' },
    { value: 'responsibility', label: 'Responsibility condition' },
    { value: 'status', label: 'Status condition' },
    { value: 'group', label: 'Nested group' },
  ], '', (v) => {
    if (!v) return;
    group.children.push(v === 'group' ? cond.group('AND') : cond[v]());
    redraw();
  }, { class: 'input input-sm' });
}

function conditionEditor(c, parent, measure, redraw) {
  const om = getModel();
  const remove = h('button', {
    class: 'btn btn-sm btn-danger',
    onclick: () => { parent.children.splice(parent.children.indexOf(c), 1); redraw(); },
  }, '✕');
  const points = measure.scoringMode === 'points'
    ? h('input', { class: 'input input-xs', type: 'number', min: 0, step: 1, value: c.points, title: 'Points', oninput: (e) => { c.points = Number(e.target.value); } })
    : null;

  if (c.kind === 'attribute') {
    const kind = c.attributeTypeId ? (attributeKind(c.attributeTypeId) || 'STRING') : 'STRING';
    const ops = OPERATORS[kind] || OPERATORS.STRING;
    if (!ops.some((o) => o.id === c.operator)) c.operator = ops[0].id;
    const opMeta = ops.find((o) => o.id === c.operator);
    return h('div', { class: 'condition' },
      h('span', { class: 'cond-kind' }, 'Attribute'),
      searchPicker(om.attributeTypes.list, c.attributeTypeId, c.suggestedName, (id) => { c.attributeTypeId = id; redraw(); }),
      select(ops.map((o) => ({ value: o.id, label: o.label })), c.operator, (v) => { c.operator = v; redraw(); }, { class: 'input input-sm' }),
      valueInput(c, opMeta, kind),
      points, remove,
    );
  }
  if (c.kind === 'relation') {
    const relLabel = (r) => `${r.role || '?'} → ${r.targetTypeName || r.targetType?.name || '?'} (from ${r.sourceTypeName || r.sourceType?.name || '?'})`;
    return h('div', { class: 'condition' },
      h('span', { class: 'cond-kind' }, 'Relation'),
      searchPicker(om.relationTypes.list.map((r) => ({ ...r, name: relLabel(r) })), c.relationTypeId, c.suggestedRole, (id) => { c.relationTypeId = id; redraw(); }),
      select([{ value: 'out', label: 'outgoing' }, { value: 'in', label: 'incoming' }], c.direction, (v) => { c.direction = v; }, { class: 'input input-sm' }),
      h('span', { class: 'muted' }, ' ≥ '),
      h('input', { class: 'input input-xs', type: 'number', min: 1, value: c.minCount, oninput: (e) => { c.minCount = Number(e.target.value); } }),
      points, remove,
    );
  }
  if (c.kind === 'responsibility') {
    // Build role items keyed by name so searchPicker stores the role name as its value.
    const roleItems = om.roles.list.map((r) => ({ id: r.name, name: r.name }));
    return h('div', { class: 'condition' },
      h('span', { class: 'cond-kind' }, 'Responsibility'),
      searchPicker(roleItems, c.roleName, c.suggestedRole || 'Owner', (name) => { c.roleName = name; redraw(); }),
      h('span', { class: 'muted' }, ' ≥ '),
      h('input', { class: 'input input-xs', type: 'number', min: 1, value: c.minCount, oninput: (e) => { c.minCount = Number(e.target.value); } }),
      points, remove,
    );
  }
  if (c.kind === 'status') {
    const wrap = h('div', { class: 'condition' },
      h('span', { class: 'cond-kind' }, 'Status'),
      h('span', { class: 'muted' }, 'is one of:'),
    );
    const chips = h('div', { class: 'chips' }, (c.statusIds || []).map((id) => {
      const s = om.statuses.byId.get(id);
      return h('span', { class: 'chip' }, s?.name || id,
        h('button', { class: 'chip-x', onclick: () => { c.statusIds.splice(c.statusIds.indexOf(id), 1); redraw(); } }, '×'));
    }));
    const sel = select(
      [{ value: '', label: '+ status…' }, ...om.statuses.list.filter((s) => !s.name.startsWith('VAULTIS_') && !(c.statusIds || []).includes(s.id)).map((s) => ({ value: s.id, label: s.name }))],
      '', (v) => { if (v) { c.statusIds = c.statusIds || []; c.statusIds.push(v); redraw(); } }, { class: 'input input-sm' });
    wrap.append(chips, sel, points || '', remove);
    return wrap;
  }
  return h('div', {}, 'Unknown condition', remove);
}

function searchPicker(items, selectedId, placeholder, onPick) {
  const selected = items.find((i) => i.id === selectedId);
  const wrap = h('div', { class: 'searchpick' });
  const input = h('input', {
    class: `input ${selected ? '' : 'input-unmapped'}`,
    value: selected?.name || '',
    placeholder: placeholder ? `unmapped — suggested: ${placeholder}` : 'Type to search…',
  });
  const results = h('div', { class: 'pick-results hidden' });
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    clear(results);
    if (q.length < 2) { results.classList.add('hidden'); return; }
    const hits = items.filter((i) => i.name?.toLowerCase().includes(q)).slice(0, 12);
    for (const hit of hits) {
      results.append(h('div', { class: 'pick-item', onmousedown: () => onPick(hit.id) }, hit.name));
    }
    results.classList.toggle('hidden', !hits.length);
  });
  input.addEventListener('blur', () => setTimeout(() => results.classList.add('hidden'), 150));
  wrap.append(input, results);
  return wrap;
}

function valueInput(c, opMeta, kind) {
  if (!opMeta?.needsValue) return null;
  if (opMeta.valueType === 'picklist') {
    const allowed = c.attributeTypeId ? allowedValuesFor(c.attributeTypeId) : [];
    const current = Array.isArray(c.value) ? c.value : [];
    const wrap = h('span', { class: 'chips' }, current.map((v) =>
      h('span', { class: 'chip' }, v, h('button', { class: 'chip-x', onclick: (e) => { current.splice(current.indexOf(v), 1); e.target.closest('.chip').remove(); } }, '×'))));
    const sel = select(
      [{ value: '', label: '+ value…' }, ...allowed.filter((v) => !current.includes(v)).map((v) => ({ value: v, label: v }))],
      '', (v) => { if (v) { if (!Array.isArray(c.value)) c.value = []; c.value.push(v); wrap.append(h('span', { class: 'chip' }, v)); } },
      { class: 'input input-sm' });
    return h('span', {}, wrap, sel);
  }
  if (opMeta.valueType === 'range') {
    return h('span', {},
      h('input', { class: 'input input-xs', type: 'number', value: c.value ?? '', oninput: (e) => { c.value = Number(e.target.value); } }),
      h('span', { class: 'muted' }, ' and '),
      h('input', { class: 'input input-xs', type: 'number', value: c.value2 ?? '', oninput: (e) => { c.value2 = Number(e.target.value); } }));
  }
  if (opMeta.valueType === 'dateRange') {
    return h('span', {},
      h('input', { class: 'input', type: 'date', value: c.value ?? '', oninput: (e) => { c.value = e.target.value; } }),
      h('span', { class: 'muted' }, ' and '),
      h('input', { class: 'input', type: 'date', value: c.value2 ?? '', oninput: (e) => { c.value2 = e.target.value; } }));
  }
  const type = opMeta.valueType === 'number' ? 'number' : opMeta.valueType === 'date' ? 'date' : 'text';
  return h('input', { class: 'input', type, value: c.value ?? '', oninput: (e) => { c.value = type === 'number' ? Number(e.target.value) : e.target.value; } });
}

async function save(measure, isNew) {
  const errors = validateMeasure(measure);
  if (errors.length) { toast(errors.join(' '), 'error'); return; }
  try {
    await saveMeasure(measure);
    const idx = state.measures.findIndex((m) => m.id === measure.id);
    if (idx >= 0) state.measures[idx] = measure; else state.measures.push(measure);
    toast('Measure saved', 'ok');
    location.hash = `#/pillar/${measure.pillar}`;
    emit('config');
  } catch (e) {
    toast(`Save failed: ${e.message}`, 'error');
  }
}
