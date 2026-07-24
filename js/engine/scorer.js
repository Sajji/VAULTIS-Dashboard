/**
 * VAULTIS — Population scorer.
 * Pages every asset in a measure's population through GraphQL in chunks,
 * projecting ONLY the fields the measure's rules reference, evaluates the
 * rule tree per asset, and rolls scores up: measure → pillar → composite.
 * Never holds a full population in memory; supports progress + cancellation.
 */
import { pageAssets } from '../api/graphql.js';
import { countAssets, fetchResponsibilitiesBatch } from '../api/rest.js';
import { getModel, communityToDomainIds, attributeKind } from '../model/operatingModel.js';
import { leafConditions, isConfigured, pillarByKey, PILLARS } from '../model/measure.js';
import { evalGroup } from './ruleEval.js';

const KIND_FIELD = {
  STRING: ['stringAttributes', 'stringValue'],
  SINGLE_VALUE_LIST: ['stringAttributes', 'stringValue'],
  MULTI_VALUE_LIST: ['multiValueAttributes', 'stringValues'],
  NUMERIC: ['numericAttributes', 'numericValue'],
  DATE: ['dateAttributes', 'dateValue'],
  BOOLEAN: ['booleanAttributes', 'booleanValue'],
};

function esc(s) { return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"'); }

/**
 * Build the minimal GraphQL projection + evaluation context for a measure.
 * Attribute sub-queries filter server-side by type NAME (the proven filter
 * shape on this schema); relations/responsibilities are fetched with a
 * bounded limit and matched client-side by type id / role name.
 */
export function buildProjection(measure) {
  const m = getModel();
  const attrMeta = new Map();
  const fields = ['id', 'displayName', 'status { id }'];
  const seenAttr = new Set();
  let needOut = false, needIn = false, needResp = false;
  let aliasN = 0;

  for (const c of leafConditions(measure.rootGroup)) {
    if (c.kind === 'attribute' && c.attributeTypeId) {
      const t = m.attributeTypes.byId.get(c.attributeTypeId);
      if (!t) continue;
      const kind = attributeKind(c.attributeTypeId) || 'STRING';
      attrMeta.set(c.attributeTypeId, { name: t.name, kind });
      if (seenAttr.has(t.name)) continue;
      seenAttr.add(t.name);
      const [field, valueField] = KIND_FIELD[kind] || KIND_FIELD.STRING;
      fields.push(
        `attr${aliasN++}: ${field}(where: { type: { name: { eq: "${esc(t.name)}" } } }, limit: 20) { type { name } ${valueField} }`
      );
    }
    if (c.kind === 'relation') {
      if (c.direction === 'in') needIn = true; else needOut = true;
    }
    if (c.kind === 'responsibility') needResp = true;
  }

  const REL_LIMIT = 200;
  if (needOut) fields.push(`outgoingRelations(limit: ${REL_LIMIT}) { type { id } }`);
  if (needIn) fields.push(`incomingRelations(limit: ${REL_LIMIT}) { type { id } }`);
  // When responsibility conditions exist, include domain + community IDs for the
  // REST inherited-responsibility lookup. The GraphQL responsibilities field is
  // NOT used — it has no includeInherited argument and returns explicit only.
  if (needResp) fields.push('domain { id parent { id } }');

  return { fieldsFragment: fields.join('\n'), ctx: { attrMeta, needResp } };
}

/**
 * Normalize a raw GraphQL asset node into the rule-engine snapshot shape.
 * respOverride: a pre-built Map<roleNameLower, count> from the REST
 * responsibilities endpoint (includes inherited). When provided it replaces
 * the GraphQL-only resp (which would be explicit only).
 */
export function normalizeAsset(node, respOverride = null) {
  const attrs = new Map();
  for (const [k, v] of Object.entries(node)) {
    if (!k.startsWith('attr') || !Array.isArray(v)) continue;
    for (const a of v) {
      const name = a.type?.name;
      if (!name) continue;
      if (!attrs.has(name)) attrs.set(name, []);
      const val = a.stringValue ?? a.numericValue ?? a.dateValue ?? a.booleanValue ?? a.stringValues;
      if (Array.isArray(val)) attrs.get(name).push(...val);
      else attrs.get(name).push(val);
    }
  }
  const countBy = (rels) => {
    const map = new Map();
    for (const r of rels || []) {
      const id = r.type?.id;
      if (id) map.set(id, (map.get(id) || 0) + 1);
    }
    return map;
  };
  // Use REST-supplied resp map (includes inherited) when available;
  // fall back to GraphQL node.responsibilities (explicit only).
  const resp = respOverride || (() => {
    const map = new Map();
    for (const r of node.responsibilities || []) {
      const role = r.role?.name?.toLowerCase();
      if (role) map.set(role, (map.get(role) || 0) + 1);
    }
    return map;
  })();
  return {
    id: node.id,
    displayName: node.displayName,
    statusId: node.status?.id || null,
    attrs,
    relOut: countBy(node.outgoingRelations),
    relIn: countBy(node.incomingRelations),
    resp,
  };
}

/** Resolve a population definition (community → domain ids) for GraphQL paging. */
export function resolvePopulation(population) {
  let domainIds = [...(population.domainIds || [])];
  if (!domainIds.length && (population.communityIds || []).length) {
    domainIds = population.communityIds.flatMap((cid) => communityToDomainIds(cid));
  }
  return { assetTypeIds: population.assetTypeIds || [], domainIds };
}

/**
 * Score a single measure over its population.
 * Returns {measureId, score, total, passed, failed, earned, max, samples[], durationMs, estimated}
 * samples = first N failing assets with per-condition details for drill-down.
 */
export async function scoreMeasure(measure, { signal, onProgress, pageSize = 500, sampleLimit = 100, maxAssets = Infinity, sampleThreshold = Infinity, sampleSize = Infinity } = {}) {
  const started = Date.now();
  if (!isConfigured(measure)) {
    return { measureId: measure.id, unconfigured: true, score: null, total: 0, passed: 0 };
  }
  const { fieldsFragment, ctx } = buildProjection(measure);
  const population = resolvePopulation(measure.population);

  // Population size up-front for progress % (REST countLimit; null → unknown)
  let expected = null;
  try { expected = await countAssets(population, { signal }); } catch { expected = null; }

  // Very large populations: fall back to a sample, flagged "estimated"
  if (expected !== null && expected > sampleThreshold) {
    maxAssets = Math.min(maxAssets, sampleSize);
  }

  let total = 0, passed = 0, earned = 0, max = 0;
  const samples = [];

  const visited = await pageAssets({
    population,
    fieldsFragment,
    pageSize,
    signal,
    maxAssets,
    onPage: async (nodes) => {
      // When responsibility conditions exist, one REST batch call per page
      // fetches direct + domain-inherited + community-inherited responsibilities.
      let respByResource = new Map();
      if (ctx.needResp) {
        try {
          respByResource = await fetchResponsibilitiesBatch(nodes.map((n) => n.id), { signal });
        } catch { /* non-fatal: scoring continues with empty resp */ }
      }
      for (const node of nodes) {
        let respOverride = null;
        if (ctx.needResp) {
          // Merge: direct (assetId) + domain-inherited + full community ancestry chain.
          // Walk up via the operating model so grandparent communities are included —
          // a static single-level lookup misses ownership set on root communities when
          // the domain lives inside a sub-community.
          const merged = new Map();
          const sources = [node.id, node.domain?.id].filter(Boolean);
          let cid = node.domain?.parent?.id;
          while (cid) {
            sources.push(cid);
            cid = getModel().communities.byId.get(cid)?.parent?.id ?? null;
          }
          for (const src of sources) {
            const srcMap = respByResource.get(src);
            if (srcMap) for (const [role, cnt] of srcMap) merged.set(role, (merged.get(role) || 0) + cnt);
          }
          respOverride = merged;
        }
        const asset = normalizeAsset(node, respOverride);
        const r = evalGroup(measure.rootGroup, asset, ctx);
        total++;
        if (r.passed) passed++;
        earned += r.earned;
        max += r.max;
        if (!r.passed && samples.length < sampleLimit) {
          samples.push({
            id: asset.id,
            displayName: asset.displayName,
            failedConditions: r.details.filter((d) => !d.passed).map((d) => d.condition.id),
          });
        }
      }
      if (onProgress) onProgress({ measureId: measure.id, scanned: total, expected });
    },
  });

  const score = total === 0 ? null
    : measure.scoringMode === 'points'
      ? (max > 0 ? (earned / max) * 100 : null)
      : (passed / total) * 100;

  return {
    measureId: measure.id,
    score: score === null ? null : Math.round(score * 10) / 10,
    total, passed, failed: total - passed, earned, max,
    samples,
    estimated: Number.isFinite(maxAssets) && visited >= maxAssets,
    durationMs: Date.now() - started,
  };
}

/**
 * Run the full scorecard: every enabled+configured measure, then weighted
 * pillar rollups and the composite VAULTIS score (0–100).
 */
export async function runScorecard(measures, pillarConfig, opts = {}) {
  const byMeasure = {};
  const enabled = measures.filter((m) => m.enabled);
  let done = 0;
  for (const measure of enabled) {
    if (opts.signal?.aborted) throw new DOMException('Scoring cancelled', 'AbortError');
    byMeasure[measure.id] = await scoreMeasure(measure, {
      ...opts,
      onProgress: (p) => opts.onProgress && opts.onProgress({ ...p, measureIndex: done, measureCount: enabled.length, measureName: measure.name }),
    });
    done++;
    if (opts.onProgress) opts.onProgress({ measureIndex: done, measureCount: enabled.length, measureName: measure.name, measureDone: true });
  }

  const pillars = {};
  for (const p of PILLARS) {
    const ms = enabled.filter((m) => m.pillar === p.key);
    let wSum = 0, acc = 0;
    for (const m of ms) {
      const r = byMeasure[m.id];
      if (!r || r.unconfigured || r.score === null) continue;
      wSum += m.weight;
      acc += r.score * m.weight;
    }
    pillars[p.key] = wSum > 0 ? Math.round((acc / wSum) * 10) / 10 : null;
  }

  let cw = 0, cAcc = 0;
  for (const p of PILLARS) {
    const w = Number(pillarConfig.weights?.[p.key]) || 0;
    if (pillars[p.key] === null || w <= 0) continue;
    cw += w;
    cAcc += pillars[p.key] * w;
  }
  const composite = cw > 0 ? Math.round((cAcc / cw) * 10) / 10 : null;

  return { takenAt: new Date().toISOString(), composite, pillars, byMeasure };
}

/** Evaluate the full rubric against ONE asset (deep-dive view). */
export async function scoreSingleAsset(assetId, measures, fetchAsset) {
  const results = [];
  // Pre-fetch REST responsibilities once for the whole call (covers inherited).
  // For a single asset, all entries in the response (direct + domain + community)
  // apply to this asset, so flatten the whole batch result into one map.
  const applicableMeasures = measures.filter((m) => m.enabled && isConfigured(m));
  const needsResp = applicableMeasures.some((m) => {
    for (const c of leafConditions(m.rootGroup)) if (c.kind === 'responsibility') return true;
    return false;
  });
  let singleRespMap = null;
  if (needsResp) {
    try {
      const batch = await fetchResponsibilitiesBatch([assetId]);
      singleRespMap = new Map();
      for (const [, roleMap] of batch) {
        for (const [role, cnt] of roleMap) singleRespMap.set(role, (singleRespMap.get(role) || 0) + cnt);
      }
    } catch { /* non-fatal */ }
  }
  for (const measure of applicableMeasures) {
    const { fieldsFragment, ctx } = buildProjection(measure);
    const node = await fetchAsset(assetId, fieldsFragment);
    if (!node) continue;
    const asset = normalizeAsset(node, ctx.needResp ? singleRespMap : null);
    const r = evalGroup(measure.rootGroup, asset, ctx);
    results.push({ measure, ...r, asset });
  }
  return results;
}
