/**
 * VAULTIS — REST 2.0 helpers.
 * Collibra hard-limits REST pages to 1,000 objects; restPaginate honors that.
 */
import { apiFetch } from './client.js';

export const MAX_PAGE = 1000;

function qs(params = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) v.forEach((x) => p.append(k, x));
    else p.append(k, v);
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const rest = {
  get: (path, params, opts) => apiFetch(`/rest/2.0${path}${qs(params)}`, opts),
  post: (path, body, opts) => apiFetch(`/rest/2.0${path}`, { ...opts, method: 'POST', body }),
  patch: (path, body, opts) => apiFetch(`/rest/2.0${path}`, { ...opts, method: 'PATCH', body }),
  put: (path, body, opts) => apiFetch(`/rest/2.0${path}`, { ...opts, method: 'PUT', body }),
  delete: (path, body, opts) => apiFetch(`/rest/2.0${path}`, { ...opts, method: 'DELETE', body }),
};

/**
 * Page through a REST collection endpoint (offset/limit ≤ 1000)
 * and return every result. Respects an optional AbortSignal.
 */
export async function restPaginate(path, params = {}, { signal, onProgress } = {}) {
  const all = [];
  let offset = 0;
  for (;;) {
    const page = await rest.get(path, { ...params, offset, limit: MAX_PAGE }, { signal });
    const results = page.results || [];
    all.push(...results);
    if (onProgress) onProgress(all.length, page.total ?? null);
    if (results.length < MAX_PAGE) break;
    offset += MAX_PAGE;
  }
  return all;
}

/**
 * Count assets matching a population without fetching them.
 * Uses GET /assets?countLimit=-1&limit=1 which returns `total`.
 * REST /assets takes a single domainId/communityId, so combos are iterated.
 */
export async function countAssets({ assetTypeIds = [], domainIds = [], communityIds = [] }, { signal } = {}) {
  const base = { countLimit: -1, limit: 1, typeInheritance: true };
  if (assetTypeIds.length) base.typeIds = assetTypeIds;
  const scopes = [];
  if (domainIds.length) domainIds.forEach((d) => scopes.push({ domainId: d }));
  else if (communityIds.length) communityIds.forEach((c) => scopes.push({ communityId: c }));
  else scopes.push({});
  let total = 0;
  for (const scope of scopes) {
    const page = await rest.get('/assets', { ...base, ...scope }, { signal });
    if (typeof page.total !== 'number' || page.total < 0) return null; // countLimit unsupported
    total += page.total;
  }
  return total;
}

// ── Statuses (VAULTIS persistence backend) ─────────────────────────────────
export const getStatuses = (opts) => restPaginate('/statuses', {}, opts);
export const createStatus = (name, description) => rest.post('/statuses', { name, description });
export const patchStatus = (id, body) => rest.patch(`/statuses/${id}`, { id, ...body });
export const deleteStatus = (id) => rest.delete(`/statuses/${id}`);

// ── Operating model reads ──────────────────────────────────────────────────
export const getAssetTypes = (opts) => restPaginate('/assetTypes', {}, opts);
export const getAttributeTypes = (opts) => restPaginate('/attributeTypes', {}, opts);
export const getRelationTypes = (opts) => restPaginate('/relationTypes', {}, opts);
export const getDomains = (opts) => restPaginate('/domains', { excludeMeta: true }, opts);
export const getCommunities = (opts) => restPaginate('/communities', { excludeMeta: true }, opts);
export const getRoles = (opts) => restPaginate('/roles', {}, opts);

// ── Q&A write path ─────────────────────────────────────────────────────────
export const createAttributeType = (body) => rest.post('/attributeTypes', body);

export async function getAssignmentsForAssetType(assetTypeId) {
  const raw = await rest.get(`/assignments/assetType/${assetTypeId}`);
  return Array.isArray(raw) ? raw : raw.results || [];
}

/** Merge an attribute type into every assignment of an asset type (idempotent). */
export async function assignAttributeToAssetType(assetTypeId, attributeTypeId) {
  const assignments = await getAssignmentsForAssetType(assetTypeId);
  let patched = 0;
  for (const a of assignments) {
    const existing = a.characteristicTypes || [];
    if (existing.some((c) => c.id === attributeTypeId)) continue;
    const merged = [
      ...existing.map((c) => ({ id: c.id, resourceType: c.resourceType, min: c.min, max: c.max })),
      { id: attributeTypeId, resourceType: 'AttributeType', min: 0 },
    ];
    await rest.patch(`/assignments/${a.id}`, { characteristicTypes: merged });
    patched++;
  }
  return { assignments: assignments.length, patched };
}

/** Read all attribute values on one asset. */
export const getAssetAttributes = (assetId) =>
  restPaginate(`/assets/${assetId}/attributes`, {});

/** Create or update a single attribute value on an asset. */
export async function setAssetAttribute(assetId, attributeTypeId, value) {
  const existing = await rest.get('/attributes', { assetId, typeIds: [attributeTypeId], limit: 10 });
  const hit = (existing.results || [])[0];
  if (hit) return rest.patch(`/attributes/${hit.id}`, { id: hit.id, value });
  return rest.post('/attributes', { assetId, typeId: attributeTypeId, value });
}

/**
 * Batch-fetch responsibilities (direct + inherited) for a list of resource IDs.
 * Returns Map<baseResource.id, Map<roleNameLower, count>>.
 * The REST endpoint with includeInherited=true returns three kinds of records
 * per queried asset: direct (baseResource.id === assetId), domain-level
 * inherited (baseResource.id === domainId), and community-level inherited
 * (baseResource.id === communityId). Callers merge all three by looking up
 * assetId, domainId, and communityId from the GraphQL projection.
 */
export async function fetchResponsibilitiesBatch(resourceIds, { signal } = {}) {
  if (!resourceIds.length) return new Map();
  const data = await rest.get('/responsibilities', {
    resourceIds,
    includeInherited: true,
    limit: MAX_PAGE,
  }, { signal });
  const byResource = new Map();
  for (const r of data.results || []) {
    const rid = r.baseResource?.id;
    if (!rid) continue;
    if (!byResource.has(rid)) byResource.set(rid, new Map());
    const role = r.role?.name?.toLowerCase();
    if (role) byResource.get(rid).set(role, (byResource.get(rid).get(role) || 0) + 1);
  }
  return byResource;
}

/** Simple name search scoped to an asset type (for the deep-dive & Q&A pickers). */
export const searchAssets = (name, assetTypeId, limit = 25) =>
  rest.get('/assets', {
    name, nameMatchMode: 'ANYWHERE',
    typeIds: assetTypeId ? [assetTypeId] : undefined,
    typeInheritance: true, limit,
  });
