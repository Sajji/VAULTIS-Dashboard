/**
 * VAULTIS — Operating model cache.
 * Crawls asset types, attribute types (incl. picklist allowedValues), relation
 * types, statuses, domains and communities once per browser session and caches
 * the snapshot in sessionStorage. Nothing is ever hardcoded: every rule maps to
 * these live types. Mirrors the MCP server's operating-model-cache pattern.
 */
import {
  getAssetTypes, getAttributeTypes, getRelationTypes,
  getStatuses, getDomains, getCommunities, getRoles,
} from '../api/rest.js';

const CACHE_KEY = 'vaultis.operatingModel.v2';
const TTL_MS = 30 * 60 * 1000; // 30 minutes

let model = null;

function index(list) {
  const byId = new Map();
  const byName = new Map();
  for (const item of list) {
    byId.set(item.id, item);
    if (item.name) byName.set(item.name.toLowerCase(), item);
  }
  return { list, byId, byName };
}

export async function loadOperatingModel({ force = false, onProgress } = {}) {
  if (model && !force) return model;
  if (!force) {
    try {
      const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
      if (cached && Date.now() - cached.fetchedAt < TTL_MS) {
        model = hydrate(cached);
        return model;
      }
    } catch { /* fall through to fresh crawl */ }
  }

  const steps = ['asset types', 'attribute types', 'relation types', 'statuses', 'domains', 'communities', 'roles'];
  let done = 0;
  const tick = () => onProgress && onProgress(steps[done], ++done, steps.length);

  const assetTypes = await getAssetTypes(); tick();
  const attributeTypes = await getAttributeTypes(); tick();
  const relationTypes = await getRelationTypes(); tick();
  const statuses = await getStatuses(); tick();
  const domains = await getDomains(); tick();
  const communities = await getCommunities(); tick();
  const roles = await getRoles(); tick();

  const raw = { fetchedAt: Date.now(), assetTypes, attributeTypes, relationTypes, statuses, domains, communities, roles };
  try { sessionStorage.setItem(CACHE_KEY, JSON.stringify(raw)); } catch { /* quota — skip cache */ }
  model = hydrate(raw);
  return model;
}

function hydrate(raw) {
  const m = {
    fetchedAt: raw.fetchedAt,
    assetTypes: index(raw.assetTypes),
    attributeTypes: index(raw.attributeTypes),
    relationTypes: index(raw.relationTypes.map((r) => ({
      ...r,
      name: r.role && r.coRole ? `${r.sourceTypeName || '?'} ${r.role} ${r.targetTypeName || '?'}` : r.role,
    }))),
    statuses: index(raw.statuses),
    domains: index(raw.domains),
    communities: index(raw.communities),
    roles: index(raw.roles || []),
  };
  m.domainsByCommunity = new Map();
  for (const d of raw.domains) {
    const cid = d.community?.id;
    if (!cid) continue;
    if (!m.domainsByCommunity.has(cid)) m.domainsByCommunity.set(cid, []);
    m.domainsByCommunity.get(cid).push(d);
  }
  return m;
}

export function getModel() {
  if (!model) throw new Error('Operating model not loaded yet');
  return model;
}

export function isLoaded() { return !!model; }

/** Resolve a community scope into concrete domain ids (GraphQL filters by domain). */
export function communityToDomainIds(communityId) {
  const m = getModel();
  const direct = (m.domainsByCommunity.get(communityId) || []).map((d) => d.id);
  // Include sub-communities one level deep chains via parent walk
  const subIds = m.communities.list
    .filter((c) => c.parent?.id === communityId)
    .flatMap((c) => communityToDomainIds(c.id));
  return [...new Set([...direct, ...subIds])];
}

/** Map Collibra REST discriminator names → canonical VAULTIS kind tokens. */
const DISC_TO_KIND = {
  BooleanAttributeType: 'BOOLEAN',
  DateAttributeType: 'DATE',
  DateTimeAttributeType: 'DATE',
  MultiValueListAttributeType: 'MULTI_VALUE_LIST',
  NumericAttributeType: 'NUMERIC',
  ScriptAttributeType: 'STRING',
  SingleValueListAttributeType: 'SINGLE_VALUE_LIST',
  StringAttributeType: 'STRING',
};

/** Attribute kind for an attribute type id (STRING, NUMERIC, DATE, BOOLEAN, SINGLE_VALUE_LIST, MULTI_VALUE_LIST). */
export function attributeKind(attributeTypeId) {
  const t = getModel().attributeTypes.byId.get(attributeTypeId);
  if (!t) return null;
  const raw = t.kind || t.attributeTypeDiscriminator || t.resourceDiscriminator || t.resourceType;
  return DISC_TO_KIND[raw] || raw || 'STRING';
}

export function allowedValuesFor(attributeTypeId) {
  const t = getModel().attributeTypes.byId.get(attributeTypeId);
  return t?.allowedValues || [];
}
