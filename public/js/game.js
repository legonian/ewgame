// Game state and the once-per-second simulation tick.
import { CFG, LORAS, FREQ_STEP, DRONE_BW, JAM_BW, bandOfFreq, centreRange, coverage } from './config.js';
import { operatorSignal, jammerAtDrone, computeLQ } from './radio.js';
import { lineOfSight, TOWNS, ROADS, randomTakeoff } from './terrain.js';

export function bearing(ax, ay, bx, by) {
  const deg = (Math.atan2(bx - ax, -(by - ay)) * 180) / Math.PI;
  return (deg + 360) % 360;
}

// Signed difference b - a in degrees, -180..180.
export function angleDiff(a, b) {
  return ((b - a + 540) % 360) - 180;
}

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// A random control-channel centre in a band, in 10 MHz steps.
function randomCentre(band) {
  const { min, max } = centreRange(band, DRONE_BW);
  return min + FREQ_STEP * Math.floor(Math.random() * ((max - min) / FREQ_STEP + 1));
}
const randomBand = () => (Math.random() < 0.65 ? 'low' : 'high');

// The day's RFMD table: 6 RFMD ranges, each with a likely frequency and LoRa.
function makeRfmdTable() {
  const ranges = [[1, 15], [16, 30], [31, 48], [49, 64], [65, 80], [81, 100]];
  return ranges.map(([from, to]) => ({ from, to, freq: randomCentre(randomBand()), lora: pick(LORAS) }));
}

// Where a jammer's 80 MHz window centre can go in its band.
export function jammerCentreRange(band) {
  return centreRange(band, JAM_BW);
}

export function newGame() {
  return {
    t: 0,
    nextId: 1,
    devices: [],
    drones: [],
    events: [],
    videoLog: [],         // { vtx, freq, lora, pol, day }
    rfmdTable: makeRfmdTable(),
    spawnIn: 15,          // s until the next drone
    stats: { launched: 0, detected: 0, jammed: 0, hits: 0, undetectedHits: 0 },
    day: 1,
  };
}

function log(state, text) {
  state.events.unshift({ t: state.t, text });
  state.events.length = Math.min(state.events.length, 8);
}

export function countDevices(state, kind) {
  return state.devices.filter((d) => d.kind === kind).length;
}

export function addJammer(state, x, y, band, azimuth) {
  if (countDevices(state, 'jammer') >= CFG.jammerLimit) return null;
  const n = countDevices(state, 'jammer') + 1;
  const j = {
    id: state.nextId++, kind: 'jammer', name: `РЕБ-${String(n).padStart(2, '0')}`,
    band, x, y, azimuth, aim: azimuth,
    freq: (() => { const r = jammerCentreRange(band); return Math.round((r.min + r.max) / 2 / FREQ_STEP) * FREQ_STEP; })(),
    lora: 'U',
    pol: 'D', polTarget: 'D', polTimer: 0, on: true, target: null, shadow: null,
  };
  state.devices.push(j);
  log(state, `${j.name} розміщено`);
  return j;
}

export function addSensor(state, x, y, azimuth) {
  if (countDevices(state, 'sensor') >= CFG.sensorLimit) return null;
  const n = countDevices(state, 'sensor') + 1;
  const s = { id: state.nextId++, kind: 'sensor', name: `РТР-${String(n).padStart(2, '0')}`, x, y, azimuth };
  state.devices.push(s);
  log(state, `${s.name} розміщено`);
  return s;
}

export function setPolarization(j, pol) {
  if (pol === j.polTarget) return;
  j.polTarget = pol;
  j.polTimer = CFG.polSwitch;
}

function makeDrone(state) {
  const op = randomTakeoff();
  const town = pick(TOWNS);
  // Link settings come from the RFMD table 90% of the time.
  const row = pick(state.rfmdTable);
  let freq = row.freq, lora = row.lora;
  if (Math.random() > CFG.rfmdAccuracy) {
    freq = randomCentre(randomBand());
    lora = pick(LORAS);
  }
  let pol = Math.random() < 0.8 ? 'H' : 'V';
  let vtx = 1000 + 20 * Math.floor(Math.random() * 251);
  // Some drones reuse a known video channel, usually with its old settings.
  if (state.videoLog.length && Math.random() < 0.5) {
    const known = pick(state.videoLog);
    vtx = known.vtx;
    if (Math.random() < 0.9) ({ freq, lora, pol } = known);
  }
  const speed = (CFG.quadSpeedKmh * CFG.speedMult) / 3600 * rnd(0.8, 1.2); // km per s
  return {
    id: state.nextId++, type: 'quad', vtx, band: bandOfFreq(freq), freq, lora, pol,
    rfmd: Math.floor(rnd(row.from, row.to + 1)),
    op, x: op.x, y: op.y, px: op.x, py: op.y,
    shownX: op.x, shownY: op.y, // last reported position on the map
    goal: { x: town.x + rnd(-1, 1), y: town.y + rnd(-1, 1) }, town,
    phase: 'transit', searchLeft: rnd(40, 90), speed,
    lq: 1, margin: null, zeroFor: 0, state: 'flying', fallT: 0,
    detected: false, everDetected: false,
  };
}

function searchPoint(town) {
  // Near the town, or along a road close to it.
  if (Math.random() < 0.5) return { x: town.x + rnd(-1.8, 1.8), y: town.y + rnd(-1.8, 1.8) };
  const road = pick(ROADS).pts;
  let best = road[0];
  for (const p of road) if (Math.hypot(p[0] - town.x, p[1] - town.y) < Math.hypot(best[0] - town.x, best[1] - town.y)) best = p;
  return { x: best[0] + rnd(-2.5, 2.5), y: best[1] + rnd(-0.4, 0.4) };
}

function moveDrone(state, d) {
  d.px = d.x; d.py = d.y;
  const dx = d.goal.x - d.x, dy = d.goal.y - d.y;
  const dist = Math.hypot(dx, dy);
  const step = d.speed * CFG.tick;
  if (dist > step) {
    d.x += (dx / dist) * step;
    d.y += (dy / dist) * step;
    return;
  }
  d.x = d.goal.x; d.y = d.goal.y;
  if (d.phase === 'transit') d.phase = 'search';
  if (d.phase === 'search') {
    if (d.searchLeft <= 0) return strike(state, d);
    d.goal = searchPoint(d.town);
  }
}

function strike(state, d) {
  d.shownX = d.x; d.shownY = d.y;
  d.state = 'hit';
  d.endT = state.t;
  state.stats.hits++;
  if (!d.everDetected) state.stats.undetectedHits++;
  log(state, d.everDetected ? `Влучання: VTX ${d.vtx} біля ${d.town.name}` : `Невиявлене влучання біля ${d.town.name}`);
}

function updateDetection(state, d) {
  d.detected = false;
  for (const s of state.devices) {
    if (s.kind !== 'sensor') continue;
    const dist = Math.hypot(d.x - s.x, d.y - s.y);
    if (dist > CFG.sensorRange) continue;
    if (Math.abs(angleDiff(s.azimuth, bearing(s.x, s.y, d.x, d.y))) > CFG.sensorHalf) continue;
    if (!lineOfSight(s.x, s.y, CFG.antennaHeight, d.x, d.y, CFG.quadAlt)) continue;
    d.detected = true;
    break;
  }
  if (d.detected && !d.everDetected) {
    d.shownX = d.x; d.shownY = d.y; // first contact shows at once
    d.everDetected = true;
    state.stats.detected++;
    log(state, `Виявлено VTX ${d.vtx}`);
  }
}

// Turns a jammer toward a drone, as far as its ±90° rotation allows.
export function aimAt(j, d) {
  const off = angleDiff(j.azimuth, bearing(j.x, j.y, d.x, d.y));
  const lim = CFG.rotLimit;
  j.aim = (j.azimuth + Math.max(-lim, Math.min(lim, off)) + 360) % 360;
}

function updateAim(state) {
  for (const j of state.devices) {
    if (j.kind !== 'jammer' || j.target === null) continue;
    const d = state.drones.find((x) => x.id === j.target);
    if (!d || d.state !== 'flying') { j.target = null; continue; }
    if (d.detected) aimAt(j, d); // keep the last aim while the track is lost
  }
}

// Works out a drone's LQ from every jammer this tick.
export function droneLink(state, d) {
  const S = operatorSignal(Math.hypot(d.x - d.op.x, d.y - d.op.y), d.band);
  const powers = [];
  for (const j of state.devices) {
    if (j.kind !== 'jammer' || !j.on || j.polTimer > 0 || j.band !== d.band) continue;
    const dKm = Math.hypot(d.x - j.x, d.y - j.y);
    const p = jammerAtDrone({
      cover: coverage(j.freq, d.freq), jammerLora: j.lora, droneLora: d.lora,
      jammerPol: j.pol, dronePol: d.pol,
      offDeg: angleDiff(j.aim, bearing(j.x, j.y, d.x, d.y)),
      los: dKm <= CFG.jammerRange && lineOfSight(j.x, j.y, CFG.antennaHeight, d.x, d.y, CFG.quadAlt),
      dKm, band: d.band,
    });
    if (p !== null) powers.push(p);
  }
  return computeLQ(S, powers);
}

function suppress(state, d) {
  d.shownX = d.x; d.shownY = d.y;
  d.state = 'falling';
  d.fallT = 0;
  state.stats.jammed++;
  // Remember what worked against this video channel.
  let used = null;
  for (const j of state.devices) {
    if (j.kind !== 'jammer' || !j.on || j.band !== d.band) continue;
    if (!used || coverage(j.freq, d.freq) > coverage(used.freq, d.freq)) used = j;
  }
  const entry = used
    ? { vtx: d.vtx, freq: used.freq, lora: used.lora, pol: used.pol, day: state.day }
    : { vtx: d.vtx, freq: d.freq, lora: d.lora, pol: d.pol, day: state.day };
  state.videoLog = [entry, ...state.videoLog.filter((e) => e.vtx !== d.vtx)];
  log(state, `VTX ${d.vtx} подавлено`);
}

export function spawnDrone(state) {
  if (state.drones.filter((d) => d.state === 'flying').length >= CFG.maxDrones) return null;
  const d = makeDrone(state);
  state.drones.push(d);
  state.stats.launched++;
  return d;
}

export function tick(state) {
  state.t += CFG.tick;

  for (const j of state.devices) {
    if (j.kind === 'jammer' && j.polTimer > 0) {
      j.polTimer -= CFG.tick;
      if (j.polTimer <= 0) { j.polTimer = 0; j.pol = j.polTarget; }
    }
  }

  for (const d of state.drones) {
    if (d.state === 'falling') {
      d.fallT += CFG.tick;
      if (d.fallT >= 2) { d.state = 'down'; d.endT = state.t; }
      continue;
    }
    if (d.state !== 'flying') continue;
    moveDrone(state, d);
    if (d.phase === 'search') d.searchLeft -= CFG.tick;
    if (d.state !== 'flying') continue;
    updateDetection(state, d);
  }

  updateAim(state);

  // Tracks jump to a new position every few seconds, like sensor reports.
  if (state.t % CFG.trackUpdate === 0) {
    for (const d of state.drones) if (d.state === 'flying') { d.shownX = d.x; d.shownY = d.y; }
  }

  for (const d of state.drones) {
    if (d.state !== 'flying') continue;
    const link = droneLink(state, d);
    d.lq = link.lq;
    d.margin = link.margin;
    d.zeroFor = d.lq <= 0 ? d.zeroFor + CFG.tick : 0;
    if (d.zeroFor >= CFG.quadLossDelay) suppress(state, d);
  }

  // Drop finished drones after a while; keep the newest for the panel.
  state.drones = state.drones.filter((d) => d.state === 'flying' || d.state === 'falling' || state.t - d.endT < 20);

  if (!state.drones.some((d) => d.state === 'flying')) {
    state.spawnIn -= CFG.tick;
    if (state.spawnIn <= 0) { spawnDrone(state); state.spawnIn = 12; }
  }
}

// Which map cells a jammer cannot reach at quad altitude (radio shadow).
export function computeShadow(j, cells = 80) {
  const size = CFG.mapKm / cells;
  const mask = new Uint8Array(cells * cells); // 0 out of range, 1 covered, 2 shadow
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const x = (cx + 0.5) * size, y = (cy + 0.5) * size;
      if (Math.hypot(x - j.x, y - j.y) > CFG.jammerRange) continue;
      mask[cy * cells + cx] = lineOfSight(j.x, j.y, CFG.antennaHeight, x, y, CFG.quadAlt) ? 1 : 2;
    }
  }
  return { cells, mask };
}
