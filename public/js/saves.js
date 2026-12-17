// Several saved games in the browser's local storage: an index of
// { id, seed, day, phase, updated } plus one entry per game.
// Storage can be missing or full; every call here survives that.
import { serialize, deserialize } from './game.js';

const INDEX_KEY = 'ewgame.saves.v3';
const GAME_KEY = (id) => `ewgame.save.v3.${id}`;

export function newSaveId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function readIndex() {
  try { return JSON.parse(localStorage.getItem(INDEX_KEY)) || []; } catch { return []; }
}

function writeIndex(list) {
  try { localStorage.setItem(INDEX_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
}

// Saved games, most recently played first.
export function listSaves() {
  return readIndex().sort((a, b) => b.updated - a.updated);
}

export function saveGame(state) {
  if (!state.saveId) return;
  try {
    localStorage.setItem(GAME_KEY(state.saveId), serialize(state));
    const list = readIndex().filter((e) => e.id !== state.saveId);
    list.push({ id: state.saveId, seed: state.seed, day: state.day, phase: state.phase, updated: Date.now() });
    writeIndex(list);
  } catch { /* storage unavailable or full */ }
}

export function loadGame(id) {
  try {
    const json = localStorage.getItem(GAME_KEY(id));
    return json ? deserialize(json) : null;
  } catch { return null; }
}

export function deleteSave(id) {
  try { localStorage.removeItem(GAME_KEY(id)); } catch { /* ignore */ }
  writeIndex(readIndex().filter((e) => e.id !== id));
}

// Build stamp: set by tools/stamp.mjs, checked by index.html.
export const BUILD = '2026-12-17.0739';
