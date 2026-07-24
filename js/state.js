/**
 * VAULTIS — Central app state with a tiny pub/sub.
 */
import { defaultPillarConfig } from './model/measure.js';

export const state = {
  ready: false,
  user: null,
  settings: { schemaVersion: 1, snapshotCap: 100, pageSize: 500, sampleThreshold: 250000, sampleSize: 50000, chartType: 'radar' },
  pillars: defaultPillarConfig(),
  measures: [],
  questions: [],
  snapshots: [],
  results: null,          // last runScorecard() output (this session)
  scoring: null,          // { controller, progress } while a run is active
};

const listeners = new Map();

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event).delete(fn);
}

export function emit(event, payload) {
  for (const fn of listeners.get(event) || []) fn(payload);
  for (const fn of listeners.get('*') || []) fn(event, payload);
}

export function applyLoadedConfig(cfg) {
  if (cfg.settings) state.settings = { ...state.settings, ...cfg.settings };
  if (cfg.pillars) state.pillars = cfg.pillars;
  state.measures = cfg.measures || [];
  state.questions = cfg.questions || [];
  state.snapshots = cfg.snapshots || [];
  emit('config');
}
