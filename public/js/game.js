// Game state, days and the once-per-second simulation tick.
//
// A game is a series of days on one map. Each day has three phases:
//   prep   — place or move devices, then start the day
//   battle — drones fly; the tick runs
//   end    — stats, then the player picks new devices
import { CFG, LORAS, FREQ_STEP, DRONE_BW, JAM_BW, bandOfFreq, centreRange, coverage } from './config.js';
import { operatorSignal, jammerAtDrone, computeLQ } from './radio.js';
import { generateMap, lineOfSight, TOWNS, ROADS, randomTakeoff } from './terrain.js';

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
const wingCentre = () => 2380 + FREQ_STEP * Math.floor(Math.random() * 5); // 2380–2420

// The day's RFMD table: 6 RFMD ranges, each with a likely frequency and
// LoRa. One row is always around 2400 MHz, where wings usually are.
function makeRfmdTable() {
  const ranges = [[1, 15], [16, 30], [31, 48], [49, 64], [65, 80], [81, 100]];
  const rows = ranges.map(([from, to]) => ({ from, to, freq: randomCentre(randomBand()), lora: pick(LORAS) }));
  pick(rows).freq = wingCentre();
  return rows;
}

// Where a jammer's 80 MHz window centre can go in its band.
export function jammerCentreRange(band) {
  return centreRange(band, JAM_BW);
}

export function dronesForDay(day) {
  return CFG.dronesDay1 + CFG.dronesPerDay * (day - 1);
}

// Share of wings among the day's drones: none on day 1, then rising.
export function wingShare(day) {
  return Math.min(0.5, 0.15 * (day - 1));
}

export function newGame(seed = Math.floor(Math.random() * 1e9)) {
  generateMap(seed);
  return {
    version: 1,
    seed,
    day: 1,
    phase: 'prep',
    t: 0,
    nextId: 1,
    devices: [],
    drones: [],
    events: [],
    videoLog: [],         // { vtx, freq, lora, pol, day }
    rfmdTable: makeRfmdTable(),
    inventory: { jammer: CFG.startJammers, sensor: CFG.startSensors },
    counters: { jammer: 0, sensor: 0 }, // for device names
    plan: { total: dronesForDay(1), launched: 0, nextIn: 10 },
    stats: emptyStats(),
    picks: [],
  };
}

function emptyStats() {
  return { launched: 0, detected: 0, jammed: 0, hits: 0, undetectedHits: 0 };
}

function log(state, text) {
  state.events.unshift({ t: state.t, text });
  state.events.length = Math.min(state.events.length, 8);
}

export function countDevices(state, kind) {
  return state.devices.filter((d) => d.kind === kind).length;
}

// ---------- Days ----------

export function startDay(state) {
  if (state.phase !== 'prep') return;
  state.phase = 'battle';
  state.t = 0;
  state.drones = [];
  state.stats = emptyStats();
  state.plan = { total: dronesForDay(state.day), launched: 0, nextIn: 10 };
  log(state, `Доба ${state.day} почалась: очікується ${state.plan.total} дронів`);
}

function endDay(state) {
  state.phase = 'end';
  state.picks = [];
  for (const j of state.devices) {
    if (j.kind !== 'jammer') continue;
    j.broken = false; j.repairLeft = 0; j.heat = 0;
  }
  log(state, `Доба ${state.day} завершена`);
}

// How many more of a kind can still be added under the total limit.
export function roomFor(state, kind) {
  const limit = kind === 'jammer' ? CFG.jammerLimit : CFG.sensorLimit;
  const chosen = state.picks.filter((k) => k === kind).length;
  return limit - countDevices(state, kind) - state.inventory[kind] - chosen;
}

export function addPick(state, kind) {
  if (state.phase !== 'end' || state.picks.length >= CFG.picksPerDay || roomFor(state, kind) <= 0) return false;
  state.picks.push(kind);
  return true;
}

export function removePick(state, index) {
  state.picks.splice(index, 1);
}

// Picks are done when all are chosen, or nothing more fits.
export function picksDone(state) {
  return state.picks.length >= CFG.picksPerDay || (roomFor(state, 'jammer') <= 0 && roomFor(state, 'sensor') <= 0);
}

export function nextDay(state) {
  if (state.phase !== 'end' || !picksDone(state)) return false;
  for (const k of state.picks) state.inventory[k]++;
  state.picks = [];
  state.day++;
  state.phase = 'prep';
  state.drones = [];
  state.rfmdTable = makeRfmdTable();
  log(state, `Доба ${state.day}: підготовка`);
  return true;
}

// ---------- Devices ----------

function nextName(state, kind) {
  state.counters ??= { jammer: 0, sensor: 0 };
  const n = ++state.counters[kind];
  return `${kind === 'jammer' ? 'РЕБ' : 'РТР'}-${String(n).padStart(2, '0')}`;
}

// A new device faces `azimuth`, the middle of its 180° range. It starts
// in setup (jammers switched off) so the player can tune it first.
export function addJammer(state, x, y, band, azimuth) {
  if (state.inventory.jammer <= 0) return null;
  state.inventory.jammer--;
  const r = jammerCentreRange(band);
  const j = {
    id: state.nextId++, kind: 'jammer', name: nextName(state, 'jammer'),
    band, x, y, azimuth, aim: azimuth,
    freq: Math.round((r.min + r.max) / 2 / FREQ_STEP) * FREQ_STEP,
    lora: 'U', pol: 'D', polTarget: 'D', polTimer: 0, on: false,
    heat: 0, broken: false, repairLeft: 0, shadow: null,
  };
  state.devices.push(j);
  log(state, `${j.name} розміщено`);
  return j;
}

export function addSensor(state, x, y, azimuth) {
  if (state.inventory.sensor <= 0) return null;
  state.inventory.sensor--;
  const s = { id: state.nextId++, kind: 'sensor', name: nextName(state, 'sensor'), x, y, azimuth, aim: azimuth };
  state.devices.push(s);
  log(state, `${s.name} розміщено`);
  return s;
}

// Moving, deleting and changing the central direction: only between days.
export function moveDevice(state, dev, x, y, azimuth) {
  if (state.phase !== 'prep') return false;
  dev.x = x; dev.y = y; dev.azimuth = azimuth; dev.aim = azimuth;
  if (dev.kind === 'jammer') dev.shadow = null;
  log(state, `${dev.name} переміщено`);
  return true;
}

export function deleteDevice(state, dev) {
  if (state.phase !== 'prep') return false;
  state.devices = state.devices.filter((d) => d !== dev);
  state.inventory[dev.kind]++;
  log(state, `${dev.name} повернуто в запас`);
  return true;
}

export function setCentre(state, dev, azimuth) {
  if (state.phase !== 'prep') return false;
  dev.azimuth = (azimuth + 360) % 360;
  dev.aim = dev.azimuth;
  return true;
}

// Turns a device within ±90° of its central direction. offset is -90..90.
export function setAimOffset(dev, offset) {
  const o = Math.max(-CFG.rotLimit, Math.min(CFG.rotLimit, offset));
  dev.aim = (dev.azimuth + o + 360) % 360;
}

export const aimOffset = (dev) => Math.round(angleDiff(dev.azimuth, dev.aim));

// What a jammer is doing right now, for the panel and the map.
export function jammerState(j) {
  if (j.broken) return 'broken';
  if (j.polTimer > 0) return 'switching';
  return j.on ? 'on' : 'off';
}

// Can this jammer reach the drone at all, if turned and tuned right?
export function canReach(j, d) {
  if (j.broken || j.band !== d.band) return false;
  if (Math.hypot(d.x - j.x, d.y - j.y) > CFG.jammerRange) return false;
  if (Math.abs(angleDiff(j.azimuth, bearing(j.x, j.y, d.x, d.y))) > CFG.rotLimit) return false;
  return lineOfSight(j.x, j.y, CFG.antennaHeight, d.x, d.y, d.alt);
}

export function setPolarization(j, pol) {
  if (pol === j.polTarget) return;
  j.polTarget = pol;
  j.polTimer = CFG.polSwitch;
}

// ---------- Drones ----------

function makeDrone(state) {
  const wing = Math.random() < wingShare(state.day);
  const op = randomTakeoff();
  const town = pick(TOWNS);
  // Link settings come from the RFMD table 90% of the time.
  let row = pick(state.rfmdTable);
  if (wing && Math.random() < 0.8) row = state.rfmdTable.find((r) => r.freq >= 2380 && r.freq <= 2420) || row;
  let freq = row.freq, lora = row.lora;
  if (Math.random() > CFG.rfmdAccuracy) {
    freq = wing ? wingCentre() : randomCentre(randomBand());
    lora = pick(LORAS);
  }
  let pol = Math.random() < 0.8 ? (wing ? 'V' : 'H') : (wing ? 'H' : 'V');
  let vtx = 1000 + 20 * Math.floor(Math.random() * 251);
  // Some drones reuse a known video channel, usually with its old settings.
  if (state.videoLog.length && Math.random() < 0.5) {
    const known = pick(state.videoLog);
    vtx = known.vtx;
    if (Math.random() < 0.9) ({ freq, lora, pol } = known);
  }
  const kmh = wing ? CFG.wingSpeedKmh : CFG.quadSpeedKmh;
  return {
    id: state.nextId++, type: wing ? 'wing' : 'quad', vtx, band: bandOfFreq(freq), freq, lora, pol,
    alt: wing ? CFG.wingAlt : CFG.quadAlt,
    lossDelay: wing ? CFG.wingLossDelay : CFG.quadLossDelay,
    rfmd: Math.floor(rnd(row.from, row.to + 1)),
    op, x: op.x, y: op.y,
    shownX: op.x, shownY: op.y, // last reported position on the map
    goal: { x: town.x + rnd(-1, 1), y: town.y + rnd(-1, 1) }, town,
    phase: 'transit', searchLeft: wing ? rnd(60, 120) : rnd(40, 90),
    speed: (kmh * CFG.speedMult) / 3600 * rnd(0.8, 1.2), // km per s
    lq: 1, margin: null, zeroFor: 0, state: 'flying', fallT: 0,
    detected: false, everDetected: false,
  };
}

function searchPoint(d) {
  const town = d.town, reach = d.type === 'wing' ? 4 : 1.8; // wings turn wide
  if (Math.random() < 0.5) return { x: town.x + rnd(-reach, reach), y: town.y + rnd(-reach, reach) };
  // along a road close to the town
  const road = pick(ROADS).pts;
  let best = road[0];
  for (const p of road) if (Math.hypot(p[0] - town.x, p[1] - town.y) < Math.hypot(best[0] - town.x, best[1] - town.y)) best = p;
  return { x: best[0] + rnd(-2.5, 2.5), y: best[1] + rnd(-0.4, 0.4) };
}

function moveDrone(state, d) {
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
    d.goal = searchPoint(d);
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
    if (Math.abs(angleDiff(s.aim ?? s.azimuth, bearing(s.x, s.y, d.x, d.y))) > CFG.sensorHalf) continue;
    if (!lineOfSight(s.x, s.y, CFG.antennaHeight, d.x, d.y, d.alt)) continue;
    d.detected = true;
    break;
  }
  if (d.detected && !d.everDetected) {
    d.shownX = d.x; d.shownY = d.y; // first contact shows at once
    d.everDetected = true;
    state.stats.detected++;
    log(state, `Виявлено VTX ${d.vtx}${d.type === 'wing' ? ' · крило' : ''}`);
  }
}

export const jamming = (j) => j.on && !j.broken && j.polTimer <= 0;

// Works out a drone's LQ from every jammer this tick.
export function droneLink(state, d) {
  const S = operatorSignal(Math.hypot(d.x - d.op.x, d.y - d.op.y), d.band);
  const powers = [];
  for (const j of state.devices) {
    if (j.kind !== 'jammer' || !jamming(j) || j.band !== d.band) continue;
    const dKm = Math.hypot(d.x - j.x, d.y - j.y);
    const p = jammerAtDrone({
      cover: coverage(j.freq, d.freq), jammerLora: j.lora, droneLora: d.lora,
      jammerPol: j.pol, dronePol: d.pol,
      offDeg: angleDiff(j.aim, bearing(j.x, j.y, d.x, d.y)),
      los: dKm <= CFG.jammerRange && lineOfSight(j.x, j.y, CFG.antennaHeight, d.x, d.y, d.alt),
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

export function flyingCount(state) {
  return state.drones.filter((d) => d.state === 'flying').length;
}

export function spawnDrone(state) {
  if (flyingCount(state) >= CFG.maxDrones) return null;
  const d = makeDrone(state);
  state.drones.push(d);
  state.stats.launched++;
  state.plan.launched++;
  return d;
}

// Heat builds while a jammer is on. Hotter jammers fail more often;
// a failed one repairs itself after a cooldown.
function updateHeat(state, j) {
  if (j.broken) {
    j.repairLeft -= CFG.tick;
    j.heat = Math.max(0, j.heat - CFG.heatLoss * CFG.tick);
    if (j.repairLeft <= 0) { j.broken = false; j.repairLeft = 0; log(state, `${j.name} відремонтовано`); }
    return;
  }
  j.heat = j.on ? Math.min(100, j.heat + CFG.heatGain * CFG.tick) : Math.max(0, j.heat - CFG.heatLoss * CFG.tick);
  if (!j.on) return;
  const perMin = CFG.baseFailure + (CFG.fullHeatFailure - CFG.baseFailure) * (j.heat / 100);
  if (Math.random() < (perMin / 100) * (CFG.tick / 60)) {
    j.broken = true;
    j.repairLeft = CFG.repairTime;
    log(state, `${j.name} відмовила — ремонт ${CFG.repairTime} с`);
  }
}

export function tick(state) {
  if (state.phase !== 'battle') return;
  state.t += CFG.tick;

  for (const j of state.devices) {
    if (j.kind !== 'jammer') continue;
    if (j.polTimer > 0) {
      j.polTimer -= CFG.tick;
      if (j.polTimer <= 0) { j.polTimer = 0; j.pol = j.polTarget; }
    }
    updateHeat(state, j);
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

  // Tracks jump to a new position every few seconds, like sensor reports.
  if (state.t % CFG.trackUpdate === 0) {
    for (const d of state.drones) if (d.state === 'flying') { d.shownX = d.x; d.shownY = d.y; }
  }

  for (const d of state.drones) {
    if (d.state !== 'flying') continue;
    const link = droneLink(state, d);
    d.lq = link.lq;
    d.margin = link.margin;
    // A wing keeps flying on autopilot until the link has been lost long enough.
    d.zeroFor = d.lq <= 0 ? d.zeroFor + CFG.tick : 0;
    if (d.zeroFor >= d.lossDelay) suppress(state, d);
  }

  // Drop finished drones after a while; keep the newest for the panel.
  state.drones = state.drones.filter((d) => d.state === 'flying' || d.state === 'falling' || state.t - d.endT < 20);

  // Launch the day's drones with gaps, at most 3 in the air.
  const { plan } = state;
  if (plan.launched < plan.total && flyingCount(state) < CFG.maxDrones) {
    plan.nextIn -= CFG.tick;
    if (plan.nextIn <= 0) {
      spawnDrone(state);
      plan.nextIn = rnd(CFG.launchGap[0], CFG.launchGap[1]);
    }
  }
  // The day ends once every drone has been jammed or has hit something.
  if (plan.launched >= plan.total && !state.drones.some((d) => d.state === 'flying' || d.state === 'falling')) endDay(state);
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

// ---------- Saving ----------

export const SAVE_KEY = 'ewgame.save.v1';

// The state as JSON. The map is rebuilt from the seed on load.
export function serialize(state) {
  return JSON.stringify(state, (k, v) => (k === 'shadow' ? undefined : v));
}

export function deserialize(json) {
  const state = JSON.parse(json);
  if (!state || state.version !== 1) return null;
  generateMap(state.seed);
  // Drones point at their town by name, so restore the shared objects.
  for (const d of state.drones) d.town = TOWNS.find((t) => t.name === d.town.name) || d.town;
  for (const dev of state.devices) {
    if (dev.kind === 'jammer') { dev.shadow = null; delete dev.target; }
    dev.aim ??= dev.azimuth;
  }
  state.counters ??= {
    jammer: state.devices.filter((d) => d.kind === 'jammer').length,
    sensor: state.devices.filter((d) => d.kind === 'sensor').length,
  };
  return state;
}
