/**
 * VAULTIS — Rule evaluation engine (pure functions, no I/O).
 * Evaluates a measure's nested condition tree (AND/OR/NOT groups) against a
 * normalized asset snapshot produced by the scorer's GraphQL projection.
 *
 * Asset snapshot shape:
 * {
 *   id, displayName, statusId,
 *   attrs:   Map<attributeTypeName, values[]>,   // raw values per attr type name
 *   relOut:  Map<relationTypeId, count>,
 *   relIn:   Map<relationTypeId, count>,
 *   resp:    Map<roleNameLower, count>,
 * }
 */

function textValues(asset, name) {
  return (asset.attrs.get(name) || []).map((v) => (v === null || v === undefined ? '' : String(v)));
}

function firstNumber(asset, name) {
  for (const v of asset.attrs.get(name) || []) {
    const n = Number(v);
    if (!Number.isNaN(n)) return n;
  }
  return null;
}

function firstDate(asset, name) {
  for (const v of asset.attrs.get(name) || []) {
    const d = typeof v === 'number' ? new Date(v) : new Date(String(v));
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

export function evalAttributeCondition(c, asset, attrTypeName, attrKind) {
  const op = c.operator;
  if (attrKind === 'NUMERIC') {
    const n = firstNumber(asset, attrTypeName);
    if (n === null) return op === 'ne' ? true : false;
    const v = Number(c.value); const v2 = Number(c.value2);
    switch (op) {
      case 'eq': return n === v;
      case 'ne': return n !== v;
      case 'gt': return n > v;
      case 'lt': return n < v;
      case 'gte': return n >= v;
      case 'lte': return n <= v;
      case 'between': return n >= v && n <= v2;
      default: return false;
    }
  }
  if (attrKind === 'DATE') {
    const d = firstDate(asset, attrTypeName);
    if (!d) return false;
    switch (op) {
      case 'before': return d < new Date(c.value);
      case 'after': return d > new Date(c.value);
      case 'withinDays': return (Date.now() - d.getTime()) <= Number(c.value) * 86400000;
      case 'betweenDates': return d >= new Date(c.value) && d <= new Date(c.value2);
      default: return false;
    }
  }
  if (attrKind === 'BOOLEAN') {
    const vals = asset.attrs.get(attrTypeName) || [];
    const b = vals.length ? (vals[0] === true || String(vals[0]).toLowerCase() === 'true') : null;
    if (op === 'isTrue') return b === true;
    if (op === 'isFalse') return b === false;
    return false;
  }
  if (attrKind === 'SINGLE_VALUE_LIST' || attrKind === 'MULTI_VALUE_LIST') {
    const vals = textValues(asset, attrTypeName).filter((v) => v.trim() !== '');
    const wanted = Array.isArray(c.value) ? c.value : String(c.value || '').split(',').map((s) => s.trim()).filter(Boolean);
    const lowerVals = vals.map((v) => v.toLowerCase());
    const lowerWanted = wanted.map((v) => v.toLowerCase());
    switch (op) {
      case 'notEmpty': return vals.length > 0;
      case 'oneOf': case 'anyOf': return lowerVals.some((v) => lowerWanted.includes(v));
      case 'notOneOf': case 'noneOf': return vals.length > 0 && !lowerVals.some((v) => lowerWanted.includes(v));
      default: return false;
    }
  }
  // STRING (default) — strip HTML for text checks (rich text fields)
  const raw = textValues(asset, attrTypeName).join(' ');
  const text = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  switch (op) {
    case 'notEmpty': return text.length > 0;
    case 'contains': return text.toLowerCase().includes(String(c.value || '').toLowerCase());
    case 'startsWith': return text.toLowerCase().startsWith(String(c.value || '').toLowerCase());
    case 'equals': return text === String(c.value ?? '');
    case 'minLength': return text.length >= Number(c.value || 0);
    case 'regex':
      try { return new RegExp(c.value).test(text); } catch { return false; }
    default: return false;
  }
}

/**
 * Evaluate one leaf condition. `ctx` supplies operating-model lookups:
 * { attrName(c) → {name, kind} } resolved once per measure by the scorer.
 */
export function evalCondition(c, asset, ctx) {
  switch (c.kind) {
    case 'attribute': {
      const meta = ctx.attrMeta.get(c.attributeTypeId);
      if (!meta) return false; // unmapped — measure should be flagged unconfigured upstream
      return evalAttributeCondition(c, asset, meta.name, meta.kind);
    }
    case 'relation': {
      const map = c.direction === 'in' ? asset.relIn : asset.relOut;
      return (map.get(c.relationTypeId) || 0) >= (Number(c.minCount) || 1);
    }
    case 'responsibility':
      return (asset.resp.get(String(c.roleName || '').toLowerCase()) || 0) >= (Number(c.minCount) || 1);
    case 'status':
      return (c.statusIds || []).includes(asset.statusId);
    default:
      return false;
  }
}

/**
 * Evaluate a condition group tree.
 * Returns { passed, earned, max, details } where details lists each leaf
 * with its outcome (used by the asset deep-dive view).
 */
export function evalGroup(group, asset, ctx) {
  const details = [];
  let earned = 0;
  let max = 0;

  const walk = (node) => {
    if (node.kind !== 'group') {
      const ok = evalCondition(node, asset, ctx);
      const pts = Number(node.points) || 0;
      max += pts;
      if (ok) earned += pts;
      details.push({ condition: node, passed: ok });
      return ok;
    }
    const results = (node.children || []).map(walk);
    if (!results.length) return true;
    switch (node.op) {
      case 'AND': return results.every(Boolean);
      case 'OR': return results.some(Boolean);
      case 'NOT': return !results.every(Boolean);
      default: return results.every(Boolean);
    }
  };

  const passed = walk(group);
  return { passed, earned, max, details };
}
