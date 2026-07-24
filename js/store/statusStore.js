/**
 * VAULTIS — Persistence via Collibra Custom Statuses.
 * Every config object is stored as JSON in the DESCRIPTION field of a status
 * whose NAME carries the reserved prefix. Payloads are base64-encoded UTF-8
 * (wrapped as "VAULTIS::<b64>") so Collibra's rich-text handling can never
 * mangle the JSON. Every payload carries schemaVersion. Statuses without the
 * prefix are NEVER touched.
 *
 * Naming scheme:
 *   VAULTIS_CFG_SETTINGS          – dashboard settings (one)
 *   VAULTIS_CFG_PILLARS           – pillar weights (one)
 *   VAULTIS_CFG_MEASURE_<uuid>    – one status per saved measure (sharded)
 *   VAULTIS_CFG_QA_<uuid>         – one status per Q&A question
 *   VAULTIS_SNAP_<iso-ts>         – score snapshots (pruned to a cap)
 */
import { getStatuses, createStatus, patchStatus, deleteStatus } from '../api/rest.js';

export const PREFIX = 'VAULTIS_';
const MARK = 'VAULTIS::';

function b64EncodeUtf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function b64DecodeUtf8(b64) {
  // Re-pad: Collibra may entity-encode or strip trailing '=' characters
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** Collibra stores status descriptions as rich text: entities like &#61; must be decoded. */
function decodeHtmlEntities(s) {
  const t = document.createElement('textarea');
  t.innerHTML = s;
  return t.value;
}

export function encodePayload(obj) {
  // Trailing '=' padding is dropped: Collibra entity-encodes '=' in rich-text
  // descriptions (&#61;). The decoder re-pads before decoding.
  return MARK + b64EncodeUtf8(JSON.stringify(obj)).replace(/=+$/, '');
}

export function decodePayload(description) {
  if (!description) return null;
  // Strip any HTML wrapping Collibra may add, then decode entities (&#61; → =)
  const text = decodeHtmlEntities(String(description).replace(/<[^>]*>/g, '')).trim();
  try {
    if (text.startsWith(MARK)) return JSON.parse(b64DecodeUtf8(text.slice(MARK.length)));
    if (text.startsWith('{')) return JSON.parse(text); // legacy raw-JSON fallback
  } catch { /* corrupt payload → treated as missing */ }
  return null;
}

/** Load every VAULTIS_* status and parse payloads. */
export async function loadAll() {
  const statuses = await getStatuses();
  const entries = [];
  for (const s of statuses) {
    if (!s.name?.startsWith(PREFIX)) continue;
    entries.push({ statusId: s.id, name: s.name, payload: decodePayload(s.description) });
  }
  return entries;
}

const byName = new Map(); // name → statusId cache, filled by loadAll/save

export async function hydrateCache() {
  byName.clear();
  const entries = await loadAll();
  for (const e of entries) byName.set(e.name, e.statusId);
  return entries;
}

/** Create-or-update a config status by name. */
export async function save(name, payloadObj) {
  if (!name.startsWith(PREFIX)) throw new Error(`Refusing to write non-VAULTIS status "${name}"`);
  const description = encodePayload({ schemaVersion: 1, ...payloadObj });
  const existingId = byName.get(name);
  if (existingId) {
    await patchStatus(existingId, { description });
    return existingId;
  }
  const created = await createStatus(name, description);
  byName.set(name, created.id);
  return created.id;
}

export async function remove(name) {
  if (!name.startsWith(PREFIX)) throw new Error(`Refusing to delete non-VAULTIS status "${name}"`);
  const id = byName.get(name);
  if (!id) return false;
  await deleteStatus(id);
  byName.delete(name);
  return true;
}

// ── Typed accessors ─────────────────────────────────────────────────────────
export const names = {
  settings: `${PREFIX}CFG_SETTINGS`,
  pillars: `${PREFIX}CFG_PILLARS`,
  measure: (id) => `${PREFIX}CFG_MEASURE_${id}`,
  question: (id) => `${PREFIX}CFG_QA_${id}`,
  snapshot: (iso) => `${PREFIX}SNAP_${iso.replace(/[:.]/g, '-')}`,
};

export const saveSettings = (s) => save(names.settings, s);
export const savePillars = (p) => save(names.pillars, p);
export const saveMeasure = (m) => save(names.measure(m.id), m);
export const deleteMeasure = (id) => remove(names.measure(id));
export const saveQuestion = (q) => save(names.question(q.id), q);
export const deleteQuestion = (id) => remove(names.question(id));

/** Persist a snapshot and prune the oldest beyond `cap`. */
export async function saveSnapshot(snapshot, cap = 100) {
  await save(names.snapshot(snapshot.takenAt), snapshot);
  const snaps = [...byName.keys()]
    .filter((n) => n.startsWith(`${PREFIX}SNAP_`))
    .sort(); // ISO-ish names sort chronologically
  while (snaps.length > cap) {
    await remove(snaps.shift());
  }
}

/** Parse loadAll() entries into the app config shape. */
export function parseEntries(entries) {
  const cfg = { settings: null, pillars: null, measures: [], questions: [], snapshots: [] };
  for (const e of entries) {
    if (!e.payload) continue;
    if (e.name === names.settings) cfg.settings = e.payload;
    else if (e.name === names.pillars) cfg.pillars = e.payload;
    else if (e.name.startsWith(`${PREFIX}CFG_MEASURE_`)) cfg.measures.push(e.payload);
    else if (e.name.startsWith(`${PREFIX}CFG_QA_`)) cfg.questions.push(e.payload);
    else if (e.name.startsWith(`${PREFIX}SNAP_`)) cfg.snapshots.push(e.payload);
  }
  cfg.snapshots.sort((a, b) => String(a.takenAt).localeCompare(String(b.takenAt)));
  return cfg;
}

/** Danger zone: remove every VAULTIS_* status (asks nothing — caller confirms). */
export async function deleteAllVaultisStatuses() {
  const entries = await hydrateCache();
  let deleted = 0;
  for (const e of entries) {
    await deleteStatus(e.statusId);
    deleted++;
  }
  byName.clear();
  return deleted;
}
