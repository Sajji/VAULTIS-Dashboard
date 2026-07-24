/**
 * VAULTIS — GraphQL layer (Knowledge Graph API).
 * Endpoint: {baseURL}/graphql/knowledgeGraph/v1
 * Collibra caps a single query at ~100,000 nodes; the scorer keeps page sizes
 * conservative and projects only the fields each measure's rules reference.
 */
import { apiFetch } from './client.js';

export async function gql(query, variables = {}, { signal } = {}) {
  const result = await apiFetch('/graphql/knowledgeGraph/v1', {
    method: 'POST',
    body: { query, variables },
    signal,
  });
  if (result.errors && result.errors.length) {
    throw new Error(`GraphQL: ${result.errors.map((e) => e.message).join('; ')}`);
  }
  return result.data;
}

function esc(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Build the `where:` clause for a population scope.
 * Filters proven against this schema: type/domain by name-or-id `eq`.
 * Multiple ids are handled by iterating combos (see populationCombos).
 */
export function buildWhere({ assetTypeId, domainId }) {
  const parts = [];
  if (assetTypeId) parts.push(`type: { id: { eq: "${esc(assetTypeId)}" } }`);
  if (domainId) parts.push(`domain: { id: { eq: "${esc(domainId)}" } }`);
  return parts.length ? `where: { ${parts.join(', ')} }` : '';
}

/**
 * Expand a population definition into (assetTypeId × domainId) combos,
 * since the GraphQL filter uses single-value eq comparisons.
 * Community scoping is resolved to domain ids by the caller (operating model).
 */
export function populationCombos({ assetTypeIds = [], domainIds = [] }) {
  const types = assetTypeIds.length ? assetTypeIds : [null];
  const domains = domainIds.length ? domainIds : [null];
  const combos = [];
  for (const t of types) for (const d of domains) combos.push({ assetTypeId: t, domainId: d });
  return combos;
}

/**
 * Page through all assets in a population, invoking onPage(assets) per chunk.
 * fieldsFragment is the projection body (id/status plus rule-referenced fields).
 * Stops on AbortSignal. Returns the number of assets visited.
 */
export async function pageAssets({
  population,
  fieldsFragment,
  pageSize = 500,
  onPage,
  signal,
  maxAssets = Infinity,
}) {
  let visited = 0;
  for (const combo of populationCombos(population)) {
    let offset = 0;
    for (;;) {
      if (signal?.aborted) throw new DOMException('Scoring cancelled', 'AbortError');
      const where = buildWhere(combo);
      const q = `{ assets(limit: ${pageSize}, offset: ${offset}${where ? `, ${where}` : ''}) { ${fieldsFragment} } }`;
      const data = await gql(q, {}, { signal });
      const assets = data.assets || [];
      if (assets.length) {
        visited += assets.length;
        await onPage(assets);
      }
      if (assets.length < pageSize || visited >= maxAssets) break;
      offset += pageSize;
    }
    if (visited >= maxAssets) break;
  }
  return visited;
}

/** Fetch one asset with a full projection (deep-dive view). */
export async function fetchAssetById(assetId, fieldsFragment, { signal } = {}) {
  const q = `{ assets(where: { id: { eq: "${esc(assetId)}" } }, limit: 1) { ${fieldsFragment} } }`;
  const data = await gql(q, {}, { signal });
  return (data.assets || [])[0] || null;
}
