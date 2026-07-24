/**
 * VAULTIS — Measure model: schema, factory helpers, validation,
 * and the 7 default pillar measure sets.
 *
 * IMPORTANT: default measures ship UNCONFIGURED. They carry only *suggested*
 * type names — nothing is hardcoded. The mapping UI resolves suggestions
 * against the live operating model; unmapped conditions flag the measure
 * "unconfigured" (excluded from scoring, never an error).
 */
import { getModel, attributeKind } from './operatingModel.js';

export const PILLARS = [
  { key: 'V', name: 'Visible',       color: '#4e79a7', blurb: 'Data assets are advertised and discoverable.' },
  { key: 'A', name: 'Accessible',    color: '#f28e2b', blurb: 'Assets have owners and clear access paths.' },
  { key: 'U', name: 'Understandable', color: '#e15759', blurb: 'Assets are documented and comprehensible.' },
  { key: 'L', name: 'Linked',        color: '#76b7b2', blurb: 'Assets are related to their wider context.' },
  { key: 'T', name: 'Trusted',       color: '#59a14f', blurb: 'Assets are approved, certified and current.' },
  { key: 'I', name: 'Interoperable', color: '#edc948', blurb: 'Assets follow common standards and formats.' },
  { key: 'S', name: 'Secure',        color: '#b07aa1', blurb: 'Assets carry classification and handling metadata.' },
];

export const pillarByKey = (k) => PILLARS.find((p) => p.key === k);

export const OPERATORS = {
  STRING: [
    { id: 'notEmpty', label: 'is not empty', needsValue: false },
    { id: 'contains', label: 'contains', needsValue: true },
    { id: 'startsWith', label: 'starts with', needsValue: true },
    { id: 'equals', label: 'equals exactly', needsValue: true },
    { id: 'regex', label: 'matches regex', needsValue: true },
    { id: 'minLength', label: 'has minimum length', needsValue: true, valueType: 'number' },
  ],
  NUMERIC: [
    { id: 'eq', label: '=', needsValue: true, valueType: 'number' },
    { id: 'ne', label: '≠', needsValue: true, valueType: 'number' },
    { id: 'gt', label: '>', needsValue: true, valueType: 'number' },
    { id: 'lt', label: '<', needsValue: true, valueType: 'number' },
    { id: 'gte', label: '≥', needsValue: true, valueType: 'number' },
    { id: 'lte', label: '≤', needsValue: true, valueType: 'number' },
    { id: 'between', label: 'between', needsValue: true, valueType: 'range' },
  ],
  DATE: [
    { id: 'before', label: 'is before', needsValue: true, valueType: 'date' },
    { id: 'after', label: 'is after', needsValue: true, valueType: 'date' },
    { id: 'withinDays', label: 'within last N days', needsValue: true, valueType: 'number' },
    { id: 'betweenDates', label: 'between', needsValue: true, valueType: 'dateRange' },
  ],
  BOOLEAN: [
    { id: 'isTrue', label: 'is true', needsValue: false },
    { id: 'isFalse', label: 'is false', needsValue: false },
  ],
  SINGLE_VALUE_LIST: [
    { id: 'oneOf', label: 'is one of', needsValue: true, valueType: 'picklist' },
    { id: 'notOneOf', label: 'is not one of', needsValue: true, valueType: 'picklist' },
    { id: 'notEmpty', label: 'is not empty', needsValue: false },
  ],
  MULTI_VALUE_LIST: [
    { id: 'anyOf', label: 'includes any of', needsValue: true, valueType: 'picklist' },
    { id: 'noneOf', label: 'includes none of', needsValue: true, valueType: 'picklist' },
    { id: 'notEmpty', label: 'is not empty', needsValue: false },
  ],
};

export function uuid() {
  return crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });
}

/** Condition factories. Every condition may carry `points` (points mode). */
export const cond = {
  attribute: (over = {}) => ({
    id: uuid(), kind: 'attribute',
    attributeTypeId: null, suggestedName: null,
    operator: 'notEmpty', value: null, value2: null, points: 1, ...over,
  }),
  relation: (over = {}) => ({
    id: uuid(), kind: 'relation',
    relationTypeId: null, suggestedRole: null,
    direction: 'out', minCount: 1, points: 1, ...over,
  }),
  responsibility: (over = {}) => ({
    id: uuid(), kind: 'responsibility',
    roleName: null, suggestedRole: null, minCount: 1, points: 1, ...over,
  }),
  status: (over = {}) => ({
    id: uuid(), kind: 'status',
    statusIds: [], suggestedNames: [], points: 1, ...over,
  }),
  group: (op = 'AND', children = []) => ({ id: uuid(), kind: 'group', op, children }),
};

export function newMeasure(over = {}) {
  return {
    id: uuid(),
    schemaVersion: 1,
    name: 'New measure',
    description: '',
    pillar: 'V',
    weight: 100,
    enabled: true,
    scoringMode: 'passfail', // 'passfail' | 'points'
    population: { assetTypeIds: [], domainIds: [], communityIds: [] },
    rootGroup: cond.group('AND'),
    isDefault: false,
    ...over,
  };
}

/** Walk every leaf condition in a measure. */
export function* leafConditions(group) {
  for (const child of group.children || []) {
    if (child.kind === 'group') yield* leafConditions(child);
    else yield child;
  }
}

/**
 * A measure is configured when its population has ≥1 asset type and every
 * leaf condition resolves against the live operating model.
 */
export function isConfigured(measure) {
  if (!measure.population.assetTypeIds.length) return false;
  const m = getModel();
  for (const c of leafConditions(measure.rootGroup)) {
    if (c.kind === 'attribute' && (!c.attributeTypeId || !m.attributeTypes.byId.has(c.attributeTypeId))) return false;
    if (c.kind === 'relation' && (!c.relationTypeId || !m.relationTypes.byId.has(c.relationTypeId))) return false;
    if (c.kind === 'responsibility' && !c.roleName) return false;
    if (c.kind === 'status' && !(c.statusIds || []).some((id) => m.statuses.byId.has(id))) return false;
  }
  return true;
}

export function validateMeasure(measure) {
  const errors = [];
  if (!measure.name?.trim()) errors.push('Name is required.');
  if (!pillarByKey(measure.pillar)) errors.push('Unknown pillar.');
  if (!(measure.weight > 0)) errors.push('Weight must be positive.');
  if (![...leafConditions(measure.rootGroup)].length) errors.push('At least one condition is required.');
  for (const c of leafConditions(measure.rootGroup)) {
    if (c.kind === 'attribute' && c.attributeTypeId) {
      const kind = attributeKind(c.attributeTypeId) || 'STRING';
      const ops = OPERATORS[kind] || OPERATORS.STRING;
      if (!ops.some((o) => o.id === c.operator)) errors.push(`Operator "${c.operator}" is invalid for a ${kind} attribute.`);
    }
    if (measure.scoringMode === 'points' && !(c.points > 0)) errors.push('Every condition needs positive points in points mode.');
  }
  return errors;
}

/** Normalize a set of weights so they sum to exactly 100 (2-decimal). */
export function normalizeWeights(items, key = 'weight') {
  const sum = items.reduce((s, i) => s + (Number(i[key]) || 0), 0);
  if (!sum) {
    items.forEach((i) => { i[key] = Math.round(10000 / items.length) / 100; });
  } else {
    items.forEach((i) => { i[key] = Math.round(((Number(i[key]) || 0) / sum) * 10000) / 100; });
  }
  // Fix rounding drift on the last item
  const drift = Math.round((100 - items.reduce((s, i) => s + i[key], 0)) * 100) / 100;
  if (items.length && Math.abs(drift) > 0) items[items.length - 1][key] = Math.round((items[items.length - 1][key] + drift) * 100) / 100;
  return items;
}

/**
 * Default measure sets — one starter set per pillar, all UNCONFIGURED.
 * suggestedName / suggestedRole are hints for the mapping UI only.
 */
export function defaultMeasures() {
  const M = (pillar, name, description, children, over = {}) =>
    newMeasure({ pillar, name, description, isDefault: true, rootGroup: cond.group('AND', children), ...over });

  return [
    // Visible — advertised & discoverable
    M('V', 'Description populated', 'Assets advertise what they are.', [
      cond.attribute({ suggestedName: 'Description', operator: 'notEmpty' }),
    ]),
    M('V', 'Meaningful description length', 'Descriptions long enough to be useful.', [
      cond.attribute({ suggestedName: 'Description', operator: 'minLength', value: 40 }),
    ]),

    // Accessible — owners & access paths
    M('A', 'Owner assigned', 'Someone is accountable for granting access.', [
      cond.responsibility({ suggestedRole: 'Owner' }),
    ]),
    M('A', 'Steward assigned', 'A steward curates the asset.', [
      cond.responsibility({ suggestedRole: 'Steward' }),
    ]),

    // Understandable — documented & comprehensible
    M('U', 'Definition provided', 'Assets carry a business definition.', [
      cond.attribute({ suggestedName: 'Definition', operator: 'notEmpty' }),
    ]),
    M('U', 'Examples documented', 'Usage examples aid comprehension.', [
      cond.attribute({ suggestedName: 'Example', operator: 'notEmpty' }),
    ]),

    // Linked — related to wider context
    M('L', 'Linked to business context', 'Asset participates in ≥1 mapped relation.', [
      cond.relation({ suggestedRole: 'is related to', minCount: 1 }),
    ]),
    M('L', 'Technical lineage present', 'Asset connects to a technical counterpart.', [
      cond.relation({ suggestedRole: 'is implemented by', minCount: 1 }),
    ]),

    // Trusted — approved & current
    M('T', 'Approved status', 'Asset reached an approved lifecycle state.', [
      cond.status({ suggestedNames: ['Accepted', 'Approved'] }),
    ]),
    M('T', 'Recently reviewed', 'Review recency within policy window.', [
      cond.attribute({ suggestedName: 'Last Review Date', operator: 'withinDays', value: 365 }),
    ]),

    // Interoperable — common standards
    M('I', 'Format / standard declared', 'Asset declares its technical standard.', [
      cond.attribute({ suggestedName: 'Data Format', operator: 'notEmpty' }),
    ]),
    M('I', 'Conforms to naming standard', 'Names follow the agreed convention.', [
      cond.attribute({ suggestedName: 'Code', operator: 'notEmpty' }),
    ]),

    // Secure — classification & handling
    M('S', 'Security classification set', 'Asset carries a classification value.', [
      cond.attribute({ suggestedName: 'Security Classification', operator: 'notEmpty' }),
    ]),
    M('S', 'PII flag determined', 'Personal-data determination recorded.', [
      cond.attribute({ suggestedName: 'Personally Identifiable Information', operator: 'notEmpty' }),
    ]),
  ];
}

export function defaultPillarConfig() {
  const weights = {};
  PILLARS.forEach((p) => { weights[p.key] = Math.round(10000 / PILLARS.length) / 100; });
  weights.S = Math.round((100 - Object.entries(weights).filter(([k]) => k !== 'S').reduce((s, [, v]) => s + v, 0)) * 100) / 100;
  return { schemaVersion: 1, weights };
}
