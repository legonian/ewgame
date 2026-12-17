// Radio maths: path loss, polarization, LoRa, pointing and LQ.
// Pure functions, no game state, so they can be tested with node.
import { CFG } from './config.js';

export function pathLoss(dKm, band) {
  const k = band === 'high' ? CFG.lossHigh : CFG.lossLow;
  return 20 * Math.log10(Math.max(dKm, 0.05)) + k;
}

// Loss in dB between a jammer antenna and the drone's RX antenna.
export function polLoss(jammerPol, dronePol) {
  if (jammerPol === dronePol) return 0;
  if (jammerPol === 'D') return CFG.diagLoss;
  return CFG.crossLoss;
}

// Loss in dB for the jammer's LoRa setting, or null when it has no effect.
// jammerLora is 5..10, or 'U' for the LoRa5–10 universal mode.
export function loraLoss(jammerLora, droneLora) {
  if (jammerLora === 'U') return CFG.universalLoss;
  return jammerLora === droneLora ? 0 : null;
}

// Loss in dB for a drone off the beam centre, or null outside the beam.
export function pointingLoss(offDeg) {
  const a = Math.abs(offDeg);
  if (a > CFG.beamHalf) return null;
  return CFG.beamEdgeLoss * (a / CFG.beamHalf) ** 2;
}

export function operatorSignal(dKm, band) {
  return CFG.operatorPower - pathLoss(dKm, band);
}

// Sum of dBm values as linear power, back in dBm. null when empty.
export function sumDbm(values) {
  if (values.length === 0) return null;
  let mw = 0;
  for (const v of values) mw += 10 ** (v / 10);
  return 10 * Math.log10(mw);
}

// LQ from 0 to 1 for a jamming margin in dB.
export function lqFromMargin(margin) {
  const { lqFullAt, lqZeroAt } = CFG;
  const lq = (lqZeroAt - margin) / (lqZeroAt - lqFullAt);
  return Math.min(1, Math.max(0, lq));
}

// Loss in dB when the jammer covers only part of the drone's channel:
// the share of jamming power that lands in it. null when none does.
export function coverageLoss(cover) {
  if (cover <= 0) return null;
  return -10 * Math.log10(Math.min(1, cover));
}

// One jammer's power at the drone in dBm, or null if it adds nothing.
// opts: { cover, jammerLora, droneLora, jammerPol, dronePol, offDeg, los, dKm, band }
export function jammerAtDrone(o) {
  const cov = coverageLoss(o.cover);
  if (cov === null || !o.los || o.dKm > CFG.jammerRange) return null;
  const lora = loraLoss(o.jammerLora, o.droneLora);
  if (lora === null) return null;
  const point = pointingLoss(o.offDeg);
  if (point === null) return null;
  return CFG.jammerPower - pathLoss(o.dKm, o.band) - polLoss(o.jammerPol, o.dronePol) - lora - point - cov;
}

// LQ (0..1) from operator signal S and a list of jammer powers (dBm).
export function computeLQ(S, jammerPowers) {
  const J = sumDbm(jammerPowers);
  if (J === null) return { lq: 1, margin: null, J: null };
  const margin = J - S;
  return { lq: lqFromMargin(margin), margin, J };
}

// Build stamp: set by tools/stamp.mjs, checked by index.html.
export const BUILD = '2026-12-17.0739';
