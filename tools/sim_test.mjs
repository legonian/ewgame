// Headless checks of the game rules. Run: node tools/sim_test.mjs
import { CFG, JAM_BW } from '../public/js/config.js';
import {
  newGame, tick, addJammer, addSensor, spawnDrone, computeShadow, startDay, nextDay,
  addPick, picksDone, dronesForDay, serialize, deserialize,
  deleteDevice, setAimOffset, aimOffset, setCentre, jammerState,
} from '../public/js/game.js';
import { TOWNS, randomTakeoff, ENEMY_LINE, snapToForest } from '../public/js/terrain.js';

let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info ? ' — ' + info : ''}`);
};

// One drone flying at a town, with or without a well-set jammer south of it.
function oneDrone(jam, type = 'quad') {
  const s = newGame(12345);
  s.inventory = { jammer: 10, sensor: 10 };
  const town = TOWNS[0];
  for (const az of [0, 60, 120, 180, 240, 300]) addSensor(s, town.x, town.y + 0.5, az);
  startDay(s);
  s.plan.total = 1;
  const d = spawnDrone(s);
  if (type === 'wing') { d.type = 'wing'; d.alt = CFG.wingAlt; d.lossDelay = CFG.wingLossDelay; }
  d.town = town; d.goal = { x: town.x, y: town.y };
  const j = addJammer(s, town.x, town.y + 6, d.band, 0);
  if (jam) {
    const lo = j.band === 'high' ? 2200 + JAM_BW / 2 : 200 + JAM_BW / 2;
    const hi = j.band === 'high' ? 2600 - JAM_BW / 2 : 900 - JAM_BW / 2;
    j.freq = Math.min(Math.max(d.freq, lo), hi);
    j.lora = d.lora; j.pol = d.pol; j.polTarget = d.pol; j.target = d.id; j.on = true;
  } else j.on = false;
  let zeroAt = null, downAt = null;
  for (let i = 0; i < 1500 && d.state !== 'down' && d.state !== 'hit'; i++) {
    tick(s);
    if (d.lq <= 0 && zeroAt === null) zeroAt = s.t;
    if (d.state === 'falling' && downAt === null) downAt = s.t;
  }
  return { s, d, zeroAt, downAt };
}

const a = oneDrone(true);
check('jammed quad goes down', a.d.state === 'down', `LQ 0 at ${a.zeroAt}s, falls at ${a.downAt}s`);
check('quad falls ~2 s after LQ 0', a.downAt - a.zeroAt <= CFG.quadLossDelay + 1, `${a.downAt - a.zeroAt}s`);
check('channel goes into the log', a.s.videoLog.length === 1);
const b = oneDrone(false);
check('unjammed quad hits', b.d.state === 'hit');
const w = oneDrone(true, 'wing');
check('jammed wing goes down', w.d.state === 'down');
check('wing flies on ~15 s after LQ 0', w.downAt - w.zeroAt >= CFG.wingLossDelay - 1, `${w.downAt - w.zeroAt}s`);

// Start kit and inventory
const g = newGame(7);
check('start kit is 3 jammers + 2 sensors', g.inventory.jammer === 3 && g.inventory.sensor === 2);
for (let i = 0; i < 4; i++) addJammer(g, 20, 20, 'low', 0);
check('cannot place more than the inventory', g.devices.length === 3);
check('new jammers start switched off', g.devices.every((d) => !d.on));

// A whole day, untouched: drones launch, the day ends, picks, next day
startDay(g);
let guard = 0;
while (g.phase === 'battle' && guard++ < 20000) tick(g);
check('day 1 ends by itself', g.phase === 'end', `after ${g.t}s`);
check(`day 1 launched ${dronesForDay(1)} drones`, g.stats.launched === dronesForDay(1));
check('jammed + hits = launched', g.stats.jammed + g.stats.hits === g.stats.launched, JSON.stringify(g.stats));
addPick(g, 'jammer'); addPick(g, 'sensor');
check('picks not done at 2 of 3', !picksDone(g));
addPick(g, 'jammer'); addPick(g, 'jammer');
check('only 3 picks', g.picks.length === 3);
nextDay(g);
check('day 2 in prep with picks added', g.day === 2 && g.phase === 'prep' && g.inventory.jammer === 2 && g.inventory.sensor === 3);

// Heat: a jammer left on warms up; failures happen and repair
const h = newGame(9);
h.inventory.jammer = 1;
const hj = addJammer(h, 20, 20, 'low', 0);
hj.on = true;
startDay(h); h.plan.total = 999; h.plan.nextIn = 1e9;
let broke = 0;
let maxHeat = 0;
for (let i = 0; i < 12000; i++) { const was = hj.broken; tick(h); maxHeat = Math.max(maxHeat, hj.heat); if (!was && hj.broken) broke++; }
check('jammer heats to 100%', maxHeat >= 99, `max heat ${maxHeat}`);
check('hot jammer fails sometimes', broke > 0, `${broke} failures in 12000 s`);

// Save and load round trip
const sv = newGame(4242);
addJammer(sv, 10, 10, 'high', 45); startDay(sv); for (let i = 0; i < 30; i++) tick(sv);
const back = deserialize(serialize(sv));
check('save/load keeps state', back && back.seed === 4242 && back.devices.length === 1 && back.t === sv.t && back.drones.length === sv.drones.length);

// Radio shadow exists somewhere on a generated map
const m = newGame(3);
m.inventory.jammer = 1;
const mj = addJammer(m, TOWNS[0].x, TOWNS[0].y, 'low', 0);
const sh = computeShadow(mj);
check('radio shadow on a generated map', sh.mask.some((v) => v === 2));

// Manual turning, central direction, delete
const r = newGame(11);
const rj = addJammer(r, 20, 20, 'low', 0);
setAimOffset(rj, 200);
check('turning stops at +90°', aimOffset(rj) === 90 && Math.round(rj.aim) === 90);
setAimOffset(rj, -45);
check('turning to −45° from centre', Math.round(rj.aim) === 315);
check('jammer state starts as setup (off)', jammerState(rj) === 'off');
startDay(r);
check('central direction locked during a day', setCentre(r, rj, 90) === false && rj.azimuth === 0);
check('cannot delete during a day', deleteDevice(r, rj) === false);
r.phase = 'prep';
const before = r.inventory.jammer;
check('delete between days returns to stock', deleteDevice(r, rj) && r.inventory.jammer === before + 1 && r.devices.length === 0);

// Take-offs: none from the bottom; most from behind the top line
let side = 0, bottom = 0;
for (let i = 0; i < 6000; i++) { const p = randomTakeoff(); if (p.y > 25) bottom++; if (p.x < 0.5 || p.x > 39.5) side++; }
check('no take-offs from the bottom', bottom === 0);
check('about 1 in 6 from the sides', side / 6000 > 0.1 && side / 6000 < 0.25, `${Math.round((side / 6000) * 100)}%`);
check('enemy line runs along the top', ENEMY_LINE.every((p) => p.y < 3));

// Omni sensor: sees all around, 10 km
const o = newGame(21);
startDay(o); o.plan.total = 1; o.plan.nextIn = 1e9;
const od = spawnDrone(o);
const os = addSensor(o, od.x, Math.min(39, od.y + 6), 0, true);
od.goal = { x: od.x, y: od.y }; // hover
tick(o);
check('omni sensor detects a drone behind it within 10 km', od.detected === true && os.omni);
os.y = Math.min(39.9, od.y + 15);
tick(o);
check('omni sensor misses a drone 15 km away', od.detected === false);

process.exit(failed ? 1 : 0);
