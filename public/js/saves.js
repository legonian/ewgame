// Several saved games in the browser's local storage: an index of
// { id, seed, day, phase, updated } plus one entry per game.
// Storage can be missing or full; every call here survives that.
import { serialize, deserialize } from './game.js';

const INDEX_KEY = 'ewgame.saves.v2';
const GAME_KEY = (id) => `ewgame.save.v2.${id}`;
const OLD_KEY = 'ewgame.save.v1'; // the single save of earlier builds

export function newSaveId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function readIndex() {
  try { return JSON.parse(localStorage.getItem(INDEX_KEY)) || []; } catch { return []; }
}

function writeIndex(list) {
  try { localStorage.setItem(INDEX_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
}

// Moves a save from earlier builds into the list, once.
function migrate() {
  try {
    const old = localStorage.getItem(OLD_KEY);
    if (!old) return;
    const state = JSON.parse(old);
    state.saveId ??= newSaveId();
    localStorage.setItem(GAME_KEY(state.saveId), JSON.stringify(state));
    const list = readIndex().filter((e) => e.id !== state.saveId);
    list.push({ id: state.saveId, seed: state.seed, day: state.day, phase: state.phase, updated: Date.now() });
    writeIndex(list);
    localStorage.removeItem(OLD_KEY);
  } catch { /* leave it */ }
}

// Saved games, most recently played first.
export function listSaves() {
  migrate();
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
