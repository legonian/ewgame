// Headless run of the simulation: one jammed drone, one unjammed drone,
// and a radio shadow check. Run: node tools/sim_test.mjs
import { newGame, tick, addJammer, addSensor, spawnDrone, computeShadow } from '../public/js/game.js';
import { TOWNS } from '../public/js/terrain.js';

function run(jam) {
  const s = newGame();
  const town = TOWNS[0];
  for (const az of [0, 60, 120, 180, 240, 300]) addSensor(s, town.x, town.y + 0.5, az);
  const d = spawnDrone(s);
  d.town = town; d.goal = { x: town.x, y: town.y }; // the town this test defends
  // 6 km south of the town, facing north: the whole search area is in the beam.
  const j = addJammer(s, town.x, town.y + 6, d.band, 0);
  if (jam) { j.freq = Math.min(Math.max(d.freq, j.band === 'high' ? 2240 : 240), j.band === 'high' ? 2560 : 860); j.lora = d.lora; j.pol = d.pol; j.polTarget = d.pol; j.target = d.id; }
  else j.on = false; // its default settings could match the drone by chance
  let minLq = 1;
  for (let i = 0; i < 1200 && d.state === 'flying'; i++) { tick(s); minLq = Math.min(minLq, d.lq); }
  return { state: d.state, t: s.t, minLq, stats: s.stats, log: s.videoLog.length };
}

const a = run(true);
console.log('jammed run:', a.state, 'after', a.t, 's, min LQ', Math.round(a.minLq * 100) + '%', a.stats, 'log', a.log);
const b = run(false);
console.log('unjammed run:', b.state, 'after', b.t, 's', b.stats);
const s = newGame();
const j = addJammer(s, 18, 11, 'low', 45);
const sh = computeShadow(j);
let cov = 0, shadow = 0;
for (const m of sh.mask) { if (m === 1) cov++; if (m === 2) shadow++; }
console.log('shadow cells from Вишневе:', shadow, 'covered:', cov);
const ok = a.state !== 'flying' && a.stats.jammed === 1 && b.state === 'hit' && shadow > 0;
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
