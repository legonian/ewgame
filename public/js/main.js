// Wires the game together: start screen, loop, input, panel and autosave.
import { CFG, BANDS, JAM_BW } from './config.js';
import {
  newGame, tick, addJammer, addSensor, moveDevice, setPolarization, spawnDrone, computeShadow,
  bearing, aimAt, jammerCentreRange, startDay, nextDay, addPick, removePick,
  serialize, deserialize, SAVE_KEY,
} from './game.js';
import { snapToForest, nearestEnemyPoint } from './terrain.js';
import { MapRenderer, drawCamera } from './render.js';
import { renderTop, renderPanel, renderModal } from './ui.js';

// ---------- Saving (browser storage can be missing or full: never fatal) ----------

function readSave() {
  try {
    const json = localStorage.getItem(SAVE_KEY);
    if (!json) return null;
    const { day, phase } = JSON.parse(json);
    return { json, day, phase };
  } catch { return null; }
}

function writeSave() {
  if (!started) return;
  try { localStorage.setItem(SAVE_KEY, serialize(state)); } catch { /* storage unavailable */ }
}

// ---------- State ----------

let state = newGame();      // a map behind the start screen
let started = false;        // true once the player picked new game or continue
let save = readSave();
window.__ew = state;        // for debugging in the browser console

const ui = {
  selected: null, placing: null, mouse: null, snap: null,
  showAll: false, modal: 'start', activeJammer: null,
  speed: 1, paused: false, shadow: null, shadowFor: null,
};

const mapCanvas = document.getElementById('map');
const camWrap = document.getElementById('camwrap');
const camCanvas = document.getElementById('cam');
const panel = document.getElementById('panel-body');
const top = document.getElementById('top');
const modal = document.getElementById('modal');
const renderer = new MapRenderer(mapCanvas);

let dirty = true;
const refresh = () => { dirty = true; };

function useState(s) {
  state = s;
  window.__ew = s;
  ui.selected = null; ui.placing = null; ui.shadow = null; ui.shadowFor = null; ui.activeJammer = null;
  renderer.resetMap();
  refresh();
}

function selectedObject() {
  const s = ui.selected;
  if (!s) return null;
  return s.kind === 'drone' ? state.drones.find((d) => d.id === s.id) : state.devices.find((d) => d.id === s.id);
}

function select(obj) {
  ui.selected = obj ? { kind: obj.kind ?? 'drone', id: obj.id } : null;
  ui.shadow = null; ui.shadowFor = null;
  if (obj && !obj.kind) {
    const tracking = state.devices.find((j) => j.kind === 'jammer' && j.target === obj.id);
    ui.activeJammer = tracking ? tracking.id : null;
  }
  if (obj && obj.kind === 'jammer') {
    if (!obj.shadow) obj.shadow = computeShadow(obj);
    ui.shadow = obj.shadow; ui.shadowFor = obj;
  }
  refresh();
}

function note(text) {
  state.events.unshift({ t: state.t, text });
  refresh();
}

// ---------- Map input ----------

function eventKm(e) {
  const r = mapCanvas.getBoundingClientRect();
  return renderer.km(e.clientX - r.left, e.clientY - r.top);
}

const snapKm = () => 14 / renderer.scale;
mapCanvas.addEventListener('mousemove', (e) => {
  ui.mouse = eventKm(e);
  ui.snap = ui.placing ? snapToForest(ui.mouse[0], ui.mouse[1], snapKm()) : null;
});
mapCanvas.addEventListener('mouseleave', () => { ui.mouse = null; ui.snap = null; });

mapCanvas.addEventListener('click', (e) => {
  if (ui.modal) return;
  const [x, y] = eventKm(e);
  const inside = x >= 0 && y >= 0 && x <= CFG.mapKm && y <= CFG.mapKm;
  if (ui.placing) {
    if (!inside) return;
    // Devices go only into woodland on our side; snap to the nearest tree cover.
    const spot = snapToForest(x, y, snapKm());
    if (!spot) return note('Тут не можна: лише ліс або лісосмуга');
    const enemy = nearestEnemyPoint(spot.x, spot.y);
    const az = bearing(spot.x, spot.y, enemy.x, enemy.y);
    let dev;
    if (ui.placing.moveId) {
      dev = state.devices.find((d) => d.id === ui.placing.moveId);
      if (dev) moveDevice(state, dev, spot.x, spot.y, az);
    } else {
      dev = ui.placing.kind === 'sensor' ? addSensor(state, spot.x, spot.y, az) : addJammer(state, spot.x, spot.y, ui.placing.band, az);
    }
    ui.placing = null; ui.snap = null;
    if (dev) select(dev);
    writeSave();
    return;
  }
  const hitPx = 16 / renderer.scale; // km
  const drone = state.drones.find((d) => (d.detected || ui.showAll || d.everDetected) && Math.hypot(d.shownX - x, d.shownY - y) < hitPx);
  if (drone) return select(drone);
  const dev = state.devices.find((d) => Math.hypot(d.x - x, d.y - y) < hitPx);
  select(dev || null);
});

// ---------- Panel, top bar and modals ----------

function act(name) {
  const [cmd, a, b] = name.split(':');
  const obj = selectedObject();
  const jammer = () => state.devices.find((x) => x.id === Number(a) && x.kind === 'jammer');
  switch (cmd) {
    case 'continue': {
      const loaded = save && deserialize(save.json);
      if (!loaded) { note('Збереження не вдалося прочитати'); save = null; break; }
      started = true; ui.modal = null; useState(loaded);
      break;
    }
    case 'new-game':
      started = true; ui.modal = null; useState(newGame()); writeSave();
      break;
    case 'reroll':
      if (state.day === 1 && state.devices.length === 0) { useState(newGame()); writeSave(); }
      break;
    case 'begin-day': startDay(state); select(null); writeSave(); break;
    case 'pick': addPick(state, a); break;
    case 'unpick': removePick(state, Number(a)); break;
    case 'next-day': if (nextDay(state)) { select(null); writeSave(); } break;
    case 'pause': ui.paused = !ui.paused; break;
    case 'speed': ui.speed = Number(a); break;
    case 'toggle-all': ui.showAll = !ui.showAll; break;
    case 'modal': ui.modal = a; break;
    case 'close-modal': if (ui.modal !== 'start') ui.modal = null; break;
    case 'place':
      if (state.phase === 'end') break;
      if (state.inventory[a] <= 0) { note(a === 'sensor' ? 'Немає засобів РТР у запасі' : 'Немає станцій РЕБ у запасі'); break; }
      ui.placing = a === 'sensor' ? { kind: 'sensor' } : { kind: 'jammer', band: b };
      break;
    case 'move': {
      const dev = state.devices.find((d) => d.id === Number(a));
      if (dev && state.phase === 'prep') ui.placing = { kind: dev.kind, band: dev.band, moveId: dev.id };
      break;
    }
    case 'cancel': ui.placing = null; break;
    case 'spawn':
      if (!spawnDrone(state)) note(`Максимум ${CFG.maxDrones} дрони одночасно`);
      break;
    case 'assign': {
      // Aim the jammer at the selected drone, switch it on, show its settings.
      const j = jammer();
      if (j && obj) { j.target = obj.id; j.on = true; aimAt(j, obj); ui.activeJammer = j.id; }
      break;
    }
    case 'release': { const j = jammer(); if (j) j.target = null; break; }
    case 'fstep': {
      const j = jammer();
      if (j) { const r = jammerCentreRange(j.band); j.freq = Math.max(r.min, Math.min(r.max, j.freq + Number(b))); }
      break;
    }
    case 'lora': { const j = jammer(); if (j) j.lora = b === 'U' ? 'U' : Number(b); break; }
    case 'pol': { const j = jammer(); if (j) setPolarization(j, b); break; }
    case 'power': { const j = jammer(); if (j) j.on = !j.on; break; }
  }
  refresh();
}

for (const el of [panel, top, modal]) {
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (b && b.tagName === 'BUTTON' && !b.disabled) act(b.dataset.act);
    else if (e.target === modal) act('close-modal');
  });
}

panel.addEventListener('input', (e) => {
  const what = e.target.dataset.act || '';
  if (what.startsWith('freq:')) {
    const j = state.devices.find((x) => x.id === Number(what.split(':')[1]));
    if (!j) return;
    j.freq = Number(e.target.value);
    const h = panel.querySelector('h3.fq');
    if (h) h.textContent = `Центр ${j.freq} МГц · глушить ${j.freq - JAM_BW / 2}–${j.freq + JAM_BW / 2}`;
    const win = panel.querySelector('.band .win');
    const band = BANDS[j.band];
    if (win) win.style.left = `${((j.freq - JAM_BW / 2 - band.from) / (band.to - band.from)) * 100}%`;
    return;
  }
  if (what !== 'azimuth') return;
  const obj = selectedObject();
  if (!obj) return;
  obj.azimuth = Number(e.target.value);
  if (obj.kind === 'jammer' && obj.target === null) obj.aim = obj.azimuth;
  const h = panel.querySelector('h3.az');
  if (h) h.textContent = h.textContent.replace(/\d+°/, `${obj.azimuth}°`);
});
panel.addEventListener('change', () => { refresh(); writeSave(); });

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); act('pause'); }
  if (e.code === 'Escape') { if (ui.modal && ui.modal !== 'start') ui.modal = null; else ui.placing = null; refresh(); }
});
new ResizeObserver(() => renderer.resize()).observe(mapCanvas.parentElement);
window.addEventListener('pagehide', writeSave);

// ---------- Loop ----------

let pointerDown = false;
window.addEventListener('pointerdown', () => { pointerDown = true; });
window.addEventListener('pointerup', () => { pointerDown = false; });
window.addEventListener('pointercancel', () => { pointerDown = false; });

// Only touch the DOM when the HTML actually changed.
function setHtml(el, html) {
  if (el._html === html) return;
  el._html = html;
  el.innerHTML = html;
}

let last = performance.now();
let acc = 0;
let camAt = 0;
let savedAt = 0;
let lastPhase = state.phase;

function frame(now) {
  const dt = Math.min(250, now - last);
  last = now;
  const tickMs = CFG.tick * 1000;
  const running = started && state.phase === 'battle' && !ui.paused && ui.modal !== 'start';
  if (running) acc += dt * ui.speed; else acc = 0;
  while (acc >= tickMs) { tick(state); acc -= tickMs; dirty = true; }
  const alpha = acc / tickMs;

  // Autosave every 5 s and whenever the phase changes.
  if (state.phase !== lastPhase) { lastPhase = state.phase; ui.placing = null; dirty = true; writeSave(); }
  if (now - savedAt > 5000) { savedAt = now; writeSave(); }

  const obj = selectedObject();
  if (ui.selected && !obj) { ui.selected = null; dirty = true; }
  renderer.draw(state, alpha, ui);

  const drone = ui.selected?.kind === 'drone' ? obj : null;
  const camOn = drone && (drone.detected || ui.showAll || drone.state !== 'flying');
  camWrap.hidden = !camOn;
  if (camOn && now - camAt > 80) { drawCamera(camCanvas, drone, alpha); camAt = now; }

  // Never rebuild under a pressed button or a dragged slider, or the click is lost.
  const sliding = document.activeElement?.type === 'range';
  if (dirty && !sliding && !pointerDown) {
    setHtml(top, renderTop(state, ui));
    setHtml(panel, renderPanel(state, ui));
    const m = renderModal(state, ui, save);
    modal.hidden = !m;
    modal.classList.toggle('light', ui.modal === 'start');
    if (m) setHtml(modal, m);
    dirty = false;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
