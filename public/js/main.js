// Wires the game together: loop, input and panel updates.
import { CFG, BANDS, JAM_BW } from './config.js';
import { newGame, tick, addJammer, addSensor, setPolarization, spawnDrone, computeShadow, bearing, aimAt, jammerCentreRange } from './game.js';
import { snapToForest, nearestEnemyPoint } from './terrain.js';
import { MapRenderer, drawCamera } from './render.js';
import { renderTop, renderPanel, renderModal } from './ui.js';

const state = newGame();
window.__ew = state; // for debugging in the browser console
const ui = {
  selected: null, placing: null, mouse: null,
  showAll: false, modal: null, activeJammer: null,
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
  const [x, y] = eventKm(e);
  const inside = x >= 0 && y >= 0 && x <= CFG.mapKm && y <= CFG.mapKm;
  if (ui.placing) {
    if (!inside) return;
    // Devices go only into woodland on our side; snap to the nearest tree cover.
    const spot = snapToForest(x, y, snapKm());
    if (!spot) {
      state.events.unshift({ t: state.t, text: 'Тут не можна: лише ліс або лісосмуга' });
      refresh();
      return;
    }
    const enemy = nearestEnemyPoint(spot.x, spot.y);
    const az = bearing(spot.x, spot.y, enemy.x, enemy.y);
    const dev = ui.placing.kind === 'sensor' ? addSensor(state, spot.x, spot.y, az) : addJammer(state, spot.x, spot.y, ui.placing.band, az);
    ui.placing = null; ui.snap = null;
    if (dev) select(dev);
    return;
  }
  const hitPx = 16 / renderer.scale; // km
  const drone = state.drones.find((d) => (d.detected || ui.showAll || d.everDetected) && Math.hypot(d.shownX - x, d.shownY - y) < hitPx);
  if (drone) return select(drone);
  const dev = state.devices.find((d) => Math.hypot(d.x - x, d.y - y) < hitPx);
  select(dev || null);
});

// ---------- Panel and top bar ----------

function act(name) {
  const [cmd, a, b] = name.split(':');
  const obj = selectedObject();
  const jammer = () => state.devices.find((x) => x.id === Number(a) && x.kind === 'jammer');
  switch (cmd) {
    case 'pause': ui.paused = !ui.paused; break;
    case 'speed': ui.speed = Number(a); break;
    case 'toggle-all': ui.showAll = !ui.showAll; break;
    case 'modal': ui.modal = a; break;
    case 'close-modal': ui.modal = null; break;
    case 'place': ui.placing = a === 'sensor' ? { kind: 'sensor' } : { kind: 'jammer', band: b }; break;
    case 'cancel': ui.placing = null; break;
    case 'spawn':
      if (!spawnDrone(state)) alertLimit();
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

function alertLimit() {
  state.events.unshift({ t: state.t, text: `Максимум ${CFG.maxDrones} дрони одночасно` });
}

for (const el of [panel, top, modal]) {
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (b && b.tagName === 'BUTTON') act(b.dataset.act);
    else if (e.target === modal) act('close-modal');
  });
}

panel.addEventListener('input', (e) => {
  const act = e.target.dataset.act || '';
  if (act.startsWith('freq:')) {
    const j = state.devices.find((x) => x.id === Number(act.split(':')[1]));
    if (!j) return;
    j.freq = Number(e.target.value);
    const h = panel.querySelector('h3.fq');
    if (h) h.textContent = `Центр ${j.freq} МГц · глушить ${j.freq - JAM_BW / 2}–${j.freq + JAM_BW / 2}`;
    const win = panel.querySelector('.band .win');
    const band = BANDS[j.band];
    if (win) win.style.left = `${((j.freq - JAM_BW / 2 - band.from) / (band.to - band.from)) * 100}%`;
    return;
  }
  if (act !== 'azimuth') return;
  const obj = selectedObject();
  if (!obj) return;
  obj.azimuth = Number(e.target.value);
  if (obj.kind === 'jammer' && obj.target === null) obj.aim = obj.azimuth;
  const h = panel.querySelector('h3.az');
  if (h) h.textContent = h.textContent.replace(/\d+°/, `${obj.azimuth}°`);
});
panel.addEventListener('change', refresh);

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); act('pause'); }
  if (e.code === 'Escape') { if (ui.modal) ui.modal = null; else ui.placing = null; refresh(); }
});
new ResizeObserver(() => renderer.resize()).observe(mapCanvas.parentElement);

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

function frame(now) {
  const dt = Math.min(250, now - last);
  last = now;
  const tickMs = CFG.tick * 1000;
  if (!ui.paused) acc += dt * ui.speed;
  while (acc >= tickMs) { tick(state); acc -= tickMs; dirty = true; }
  const alpha = acc / tickMs;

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
    const m = renderModal(state, ui);
    modal.hidden = !m;
    if (m) setHtml(modal, m);
    dirty = false;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
