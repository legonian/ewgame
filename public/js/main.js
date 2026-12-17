// Wires the game together: main menu, loop, input, panel and autosave.
import { CFG, BANDS, JAM_BW } from './config.js';
import {
  newGame, tick, addJammer, addSensor, moveDevice, deleteDevice, setCentre, setAimOffset, aimOffset,
  setPolarization, spawnDrone, computeShadow, bearing, jammerCentreRange, startDay, nextDay,
  addPick, removePick,
} from './game.js';
import { snapToForest, nearestEnemyPoint } from './terrain.js';
import { listSaves, saveGame, loadGame, deleteSave, newSaveId } from './saves.js';
import { MapRenderer, drawCamera } from './render.js';
import { renderTop, renderPanel, renderModal, dialInner } from './ui.js';

// ---------- State ----------

let state = newGame();      // a map behind the main menu
let started = false;        // true once a game is being played
let saves = listSaves();
window.__ew = state;        // for debugging in the browser console

const ui = {
  selected: null, placing: null, mouse: null, snap: null,
  showAll: false, modal: 'start', activeJammer: null, confirmDelete: null, canResume: false,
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

function writeSave() {
  if (started) saveGame(state);
}

function useState(s) {
  state = s;
  window.__ew = s;
  ui.selected = null; ui.placing = null; ui.shadow = null; ui.shadowFor = null; ui.activeJammer = null;
  ui.paused = false;
  renderer.resetMap();
  refresh();
}

function selectedObject() {
  const s = ui.selected;
  if (!s) return null;
  return s.kind === 'drone' ? state.drones.find((d) => d.id === s.id) : state.devices.find((d) => d.id === s.id);
}

function showShadow(j) {
  if (!j.shadow) j.shadow = computeShadow(j);
  ui.shadow = j.shadow; ui.shadowFor = j;
}

function select(obj) {
  ui.selected = obj ? { kind: obj.kind ?? 'drone', id: obj.id } : null;
  ui.shadow = null; ui.shadowFor = null; ui.activeJammer = null;
  if (obj && obj.kind === 'jammer') showShadow(obj);
  refresh();
}

// A short message at the top of the panel, gone after a few seconds.
function note(text) {
  ui.toast = text;
  ui.toastUntil = performance.now() + 3500;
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
      dev = ui.placing.kind === 'sensor'
        ? addSensor(state, spot.x, spot.y, az, ui.placing.omni)
        : addJammer(state, spot.x, spot.y, ui.placing.band, az);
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

// ---------- Actions from buttons ----------

function openMenu() {
  writeSave();
  saves = listSaves();
  ui.canResume = started;
  ui.confirmDelete = null;
  ui.modal = 'start';
}

function act(name) {
  const [cmd, a, b] = name.split(':');
  const obj = selectedObject();
  const dev = () => state.devices.find((x) => x.id === Number(a));
  const jammer = () => { const d = dev(); return d && d.kind === 'jammer' ? d : null; };
  switch (cmd) {
    // main menu
    case 'new-game': {
      const g = newGame();
      g.saveId = newSaveId();
      started = true; ui.modal = null; useState(g); writeSave();
      break;
    }
    case 'load': {
      const g = loadGame(a);
      if (!g) { saves = listSaves(); break; }
      g.saveId = a;
      started = true; ui.modal = null; useState(g);
      break;
    }
    case 'ask-del': ui.confirmDelete = a; break;
    case 'del-save':
      deleteSave(a);
      if (state.saveId === a) { started = false; ui.canResume = false; }
      ui.confirmDelete = null; saves = listSaves();
      break;
    case 'resume': if (started) ui.modal = null; break;
    case 'menu': openMenu(); break;
    case 'reroll':
      if (state.day === 1 && state.devices.length === 0) {
        const g = newGame(); g.saveId = state.saveId; useState(g); writeSave();
      }
      break;
    // days
    case 'primary':
      if (state.phase === 'prep') { startDay(state); select(null); writeSave(); }
      else if (state.phase === 'battle') ui.paused = !ui.paused;
      break;
    case 'pick': addPick(state, a); break;
    case 'unpick': removePick(state, Number(a)); break;
    case 'next-day': if (nextDay(state)) { select(null); writeSave(); } break;
    // view
    case 'speed': ui.speed = Number(a); break;
    case 'toggle-all': ui.showAll = !ui.showAll; break;
    case 'modal': ui.modal = a; break;
    case 'close-modal': if (ui.modal !== 'start') ui.modal = null; break;
    // devices
    case 'place':
      if (state.phase === 'end') break;
      if (state.inventory[a] <= 0) { note(a === 'sensor' ? 'Немає засобів РТР у запасі' : 'Немає станцій РЕБ у запасі'); break; }
      select(null); // placing a new device clears the current selection
      ui.placing = a === 'sensor' ? { kind: 'sensor', omni: b === 'omni' } : { kind: 'jammer', band: b };
      break;
    case 'move': {
      const d = dev();
      if (d && state.phase === 'prep') ui.placing = { kind: d.kind, band: d.band, omni: d.omni, moveId: d.id };
      break;
    }
    case 'delete': {
      const d = dev();
      if (d && deleteDevice(state, d)) { select(null); writeSave(); }
      break;
    }
    case 'cancel': ui.placing = null; break;
    case 'spawn':
      if (!spawnDrone(state)) note(`Максимум ${CFG.maxDrones} дрони одночасно`);
      break;
    case 'open': {
      // Show a jammer's settings under the drone, with its shadow on the map.
      const j = jammer();
      if (j) { ui.activeJammer = j.id; showShadow(j); }
      break;
    }
    case 'aimstep': { const d = dev(); if (d) setAimOffset(d, aimOffset(d) + Number(b)); break; }
    case 'fstep': {
      const j = jammer();
      if (j) { const r = jammerCentreRange(j.band); j.freq = Math.max(r.min, Math.min(r.max, j.freq + Number(b))); }
      break;
    }
    case 'lora': { const j = jammer(); if (j) j.lora = b === 'U' ? 'U' : Number(b); break; }
    case 'pol': { const j = jammer(); if (j) setPolarization(j, b); break; }
    case 'power': { const j = jammer(); if (j && !j.broken) j.on = !j.on; break; }
  }
  refresh();
}

for (const el of [panel, top, modal]) {
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (b && b.tagName === 'BUTTON' && !b.disabled) act(b.dataset.act);
    else if (e.target === modal) act(ui.modal === 'start' ? 'resume' : 'close-modal'); // click outside closes
  });
}

// Sliders update state live; the panel is rebuilt when they are let go.
const deg = (a) => `${Math.round((a + 360) % 360)}°`;
panel.addEventListener('input', (e) => {
  const [what, id] = (e.target.dataset.act || '').split(':');
  const d = state.devices.find((x) => x.id === Number(id));
  if (!d) return;
  const v = Number(e.target.value);
  if (what === 'freq') {
    d.freq = v;
    const h = panel.querySelector('h3.fq');
    if (h) h.textContent = `Центр ${d.freq} МГц · глушить ${d.freq - JAM_BW / 2}–${d.freq + JAM_BW / 2}`;
    const win = panel.querySelector('.band .win');
    const band = BANDS[d.band];
    if (win) win.style.left = `${((d.freq - JAM_BW / 2 - band.from) / (band.to - band.from)) * 100}%`;
  } else if (what === 'aim') {
    setAimOffset(d, v);
    const h = panel.querySelector('h3.aim');
    if (h) h.firstChild.textContent = h.firstChild.textContent.replace(/\d+°/, deg(d.aim));
  } else if (what === 'centre') {
    setCentre(state, d, v);
    const h = panel.querySelector('h3.centre');
    if (h) h.textContent = h.textContent.replace(/\d+°$/, deg(d.azimuth));
  }
});
panel.addEventListener('change', () => { refresh(); writeSave(); });

// The dial: drag around the circle to pick the centre of the 180° range.
let dialDrag = null;
function dialAngle(svg, e) {
  const r = svg.getBoundingClientRect();
  return bearing(r.left + r.width / 2, r.top + r.height / 2, e.clientX, e.clientY);
}
function dialMove(e) {
  const d = state.devices.find((x) => x.id === dialDrag.id);
  if (!d || !setCentre(state, d, Math.round(dialAngle(dialDrag.svg, e)))) return;
  dialDrag.svg.innerHTML = dialInner(d, true);
  const h = panel.querySelector('h3.centre');
  if (h) h.textContent = h.textContent.replace(/\d+°$/, deg(d.azimuth));
}
panel.addEventListener('pointerdown', (e) => {
  const svg = e.target.closest('svg.dial.edit');
  if (!svg) return;
  e.preventDefault(); // no text selection while dragging
  dialDrag = { svg, id: Number(svg.dataset.dial) };
  svg.setPointerCapture(e.pointerId);
  dialMove(e);
});
panel.addEventListener('pointermove', (e) => { if (dialDrag) dialMove(e); });
const dialEnd = () => { if (dialDrag) { dialDrag = null; refresh(); writeSave(); } };
panel.addEventListener('pointerup', dialEnd);
panel.addEventListener('pointercancel', dialEnd);

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !(e.target instanceof HTMLInputElement) && state.phase === 'battle' && !ui.modal) { e.preventDefault(); act('primary'); }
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

  if (ui.toast && now > ui.toastUntil) { ui.toast = null; dirty = true; }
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
    const m = renderModal(state, ui, saves);
    modal.hidden = !m;
    modal.classList.toggle('light', ui.modal === 'start');
    if (m) setHtml(modal, m);
    dirty = false;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Build stamp: set by tools/stamp.mjs, checked by index.html.
export const BUILD = '2026-12-17.0739';
