/**
 * VAULTIS — Config export/import (JSON file backup path).
 * The safety net for the custom-status persistence layer: admins can download
 * the entire configuration and restore it after an upgrade or accidental
 * status deletion.
 */
import { saveSettings, savePillars, saveMeasure, saveQuestion, hydrateCache, parseEntries } from './statusStore.js';

export function exportConfig(state) {
  const bundle = {
    format: 'vaultis-config',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    settings: state.settings,
    pillars: state.pillars,
    measures: state.measures,
    questions: state.questions,
  };
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `vaultis-config-${bundle.exportedAt.slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function parseConfigFile(text) {
  const bundle = JSON.parse(text);
  if (bundle.format !== 'vaultis-config') throw new Error('Not a VAULTIS config file.');
  if (bundle.schemaVersion > 1) throw new Error(`Config schemaVersion ${bundle.schemaVersion} is newer than this dashboard understands.`);
  return bundle;
}

/** Write an imported bundle back to custom statuses. Returns counts. */
export async function importConfig(bundle) {
  let written = 0;
  if (bundle.settings) { await saveSettings(bundle.settings); written++; }
  if (bundle.pillars) { await savePillars(bundle.pillars); written++; }
  for (const m of bundle.measures || []) { await saveMeasure(m); written++; }
  for (const q of bundle.questions || []) { await saveQuestion(q); written++; }
  const entries = await hydrateCache();
  return { written, state: parseEntries(entries) };
}
