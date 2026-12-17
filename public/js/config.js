// All tuning values, copied from the "EW Tower Defense — signal tuning" sheet.
// Seconds are real seconds the player sees.
export const CFG = {
  // Signal
  operatorPower: 45,     // dBm
  jammerPower: 47,       // dBm (50 W)
  lossLow: 86.4,         // dB at 1 km, low band
  lossHigh: 100,         // dB at 1 km, high band
  universalLoss: 8,      // dB, LoRa5–10 mode
  diagLoss: 3,           // dB, diagonal vs H or V
  crossLoss: 18,         // dB, H vs V
  // Jammer
  beamHalf: 30,          // degrees (beam is 60° wide)
  beamEdgeLoss: 3,       // dB at the beam edge
  rotLimit: 90,          // ± degrees from central azimuth
  jammerRange: 20,       // km
  polSwitch: 10,         // s, no jamming meanwhile
  // LQ
  lqFullAt: -10,         // margin (dB) at which LQ is 100%
  lqZeroAt: 3,           // margin (dB) at which LQ is 0%
  quadLossDelay: 2,      // s at 0% before a quad falls
  wingLossDelay: 15,     // s at 0% before a wing goes down (it flies on meanwhile)
  // Sensor
  sensorRange: 20,       // km
  sensorHalf: 30,        // degrees (sector is 60° wide)
  omniRange: 10,         // km, omni-directional sensor (360°)
  // Drone
  quadSpeedKmh: 60,
  speedMult: 4,
  quadAlt: 100,          // m above ground
  wingSpeedKmh: 150,
  wingAlt: 200,          // m above ground
  // Jammer heat and failures
  heatGain: 1,           // % per s while switched on
  heatLoss: 2,           // % per s while off
  baseFailure: 0.1,      // % per minute at zero heat
  fullHeatFailure: 5,    // % per minute at full heat
  overheatWarn: 80,      // % heat for the warning
  repairTime: 60,        // s
  // Days
  dronesDay1: 4,
  dronesPerDay: 2,       // added each day
  launchGap: [20, 60],   // s between launches
  startJammers: 3,
  startSensors: 2,
  picksPerDay: 3,
  // Day
  rfmdAccuracy: 0.9,
  tick: 1,               // s, simulation step
  trackUpdate: 3,        // s between drone position reports on the map
  maxDrones: 3,
  jammerLimit: 40,
  sensorLimit: 10,
  // Map
  mapKm: 40,
  grid: 200,             // height samples per side (200 m cells)
  antennaHeight: 5,      // m, jammer and sensor masts
};

// Control frequencies, MHz. A drone's control channel is 40 MHz wide; a
// jammer covers 80 MHz. Both are set in 10 MHz steps.
export const BANDS = {
  low: { from: 200, to: 900 },
  high: { from: 2200, to: 2600 },
};
export const DRONE_BW = 40;
export const JAM_BW = 80;
export const FREQ_STEP = 10;
export const LORAS = [5, 6, 7, 8, 9, 10];

export function bandOfFreq(f) {
  return f >= 2000 ? 'high' : 'low';
}

// Centres that keep a channel of width bw inside the band.
export function centreRange(band, bw) {
  const b = BANDS[band];
  return { min: b.from + bw / 2, max: b.to - bw / 2 };
}

// Share (0..1) of the drone's channel that the jammer window covers.
export function coverage(jamCentre, droneCentre) {
  const lo = Math.max(jamCentre - JAM_BW / 2, droneCentre - DRONE_BW / 2);
  const hi = Math.min(jamCentre + JAM_BW / 2, droneCentre + DRONE_BW / 2);
  return Math.max(0, hi - lo) / DRONE_BW;
}

// Build stamp: set by tools/stamp.mjs, checked by index.html.
export const BUILD = '2026-12-17.0739';
