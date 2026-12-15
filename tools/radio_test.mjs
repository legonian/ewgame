// Checks radio.js against the LQ tests in the tuning sheet.
// Run: node tools/radio_test.mjs
import { operatorSignal, jammerAtDrone, computeLQ } from '../public/js/radio.js';

const base = { cover: 1, jammerLora: 7, droneLora: 7, jammerPol: 'H', dronePol: 'H', offDeg: 0, los: true, band: 'low' };
const cases = [
  // name, operator km, jammer km, jammer count, overrides, expected LQ % (from the sheet, operator 45 dBm)
  ['Half the operator distance', 20, 10, 1, {}, 0],
  ['Same distance', 10, 10, 1, {}, 8],
  ['Diagonal', 20, 10, 1, { jammerPol: 'D' }, 0],
  ['LoRa5–10', 20, 10, 1, { jammerLora: 'U' }, 23],
  ['LoRa5–10 + diagonal', 20, 10, 1, { jammerLora: 'U', jammerPol: 'D' }, 46],
  ['H against V', 20, 10, 1, { jammerPol: 'V' }, 100],
  ['Burn-through', 3, 12, 1, {}, 100],
  ['Two jammers', 10, 10, 2, {}, 0],
  ['Wrong slot', 20, 10, 1, { cover: 0 }, 100],
  // Not in the sheet: half the drone's channel covered costs 3 dB.
  ['Same distance, half covered', 10, 10, 1, { cover: 0.5 }, 31],
  ['Radio shadow', 20, 10, 1, { los: false }, 100],
  ['25° off centre', 15, 10, 1, { offDeg: 25 }, 0],
  ['High band wing', 25, 12, 1, { band: 'high' }, 0],
];

let failed = 0;
for (const [name, op, jam, n, over, want] of cases) {
  const o = { ...base, ...over, dKm: jam };
  const S = operatorSignal(op, o.band);
  const powers = [];
  for (let i = 0; i < n; i++) {
    const p = jammerAtDrone(o);
    if (p !== null) powers.push(p);
  }
  const got = Math.round(computeLQ(S, powers).lq * 100);
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(28)} LQ ${got}% (sheet ${want}%)`);
}
process.exit(failed ? 1 : 0);
