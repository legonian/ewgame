// Terrain: heights, line of sight, roads, towns and the map picture.
// Coordinates are in km: x to the east, y to the south, (0,0) top-left.
import { CFG } from './config.js';

const N = CFG.grid;
const CELL = CFG.mapKm / N;          // km per height sample
const heights = new Float32Array((N + 1) * (N + 1));

// Fixed relief for the prototype. A ridge cuts the north-east
// take-off point off from the towns, so radio shadow matters.
const HILLS = [
  { x: 10, y: 30, h: 150, s: 3 },
  { x: 32, y: 34, h: 120, s: 2.5 },
  { x: 15, y: 5, h: 90, s: 2 },
  { x: 4, y: 22, h: 100, s: 2.5 },
  { x: 22, y: 18, h: 60, s: 1.5 },
];
const RIDGE = { ax: 26, ay: 3, bx: 33, by: 17, h: 240, s: 0.9 };

function rawHeight(x, y) {
  let h = 120 + 15 * Math.sin(x / 6) + 10 * Math.cos(y / 7);
  for (const k of HILLS) {
    const d2 = (x - k.x) ** 2 + (y - k.y) ** 2;
    h += k.h * Math.exp(-d2 / (2 * k.s * k.s));
  }
  // distance to the ridge segment
  const { ax, ay, bx, by } = RIDGE;
  const vx = bx - ax, vy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy)));
  const d = Math.hypot(x - (ax + t * vx), y - (ay + t * vy));
  h += RIDGE.h * Math.exp(-(d * d) / (2 * RIDGE.s * RIDGE.s));
  return h;
}

for (let j = 0; j <= N; j++) {
  for (let i = 0; i <= N; i++) heights[j * (N + 1) + i] = rawHeight(i * CELL, j * CELL);
}

// Ground height in metres at a point, bilinear between samples.
export function groundAt(x, y) {
  const gx = Math.min(N - 1e-6, Math.max(0, x / CELL));
  const gy = Math.min(N - 1e-6, Math.max(0, y / CELL));
  const i = Math.floor(gx), j = Math.floor(gy);
  const fx = gx - i, fy = gy - j;
  const h00 = heights[j * (N + 1) + i], h10 = heights[j * (N + 1) + i + 1];
  const h01 = heights[(j + 1) * (N + 1) + i], h11 = heights[(j + 1) * (N + 1) + i + 1];
  return (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy;
}

// Yes/no line of sight between two points given heights above ground (m).
export function lineOfSight(ax, ay, aAgl, bx, by, bAgl) {
  const ha = groundAt(ax, ay) + aAgl;
  const hb = groundAt(bx, by) + bAgl;
  const dist = Math.hypot(bx - ax, by - ay);
  const steps = Math.max(2, Math.ceil(dist / CELL));
  for (let s = 1; s < steps; s++) {
    const t = s / steps;
    const line = ha + (hb - ha) * t;
    if (groundAt(ax + (bx - ax) * t, ay + (by - ay) * t) > line) return false;
  }
  return true;
}

export const TOWNS = [
  { name: 'Вишневе', x: 17.8, y: 10 },
  { name: "Кам'янка", x: 28.2, y: 20 },
  { name: 'Степове', x: 5.6, y: 11.8 },
];

export const ROADS = [
  { w: 3, pts: [[0, 12], [5.6, 11.8], [9.2, 11.4], [17.8, 10], [25.6, 11.6], [40, 9.6]] },
  { w: 2, pts: [[17.8, 0], [17.8, 10], [18.8, 22.4], [17.2, 30.4], [16, 40]] },
  { w: 2, pts: [[25.6, 11.6], [28.2, 20], [34, 30.4], [36, 40]] },
];

export const RIVER = [[0, 21], [6, 20], [10, 24], [16, 23.4], [22, 19], [30, 21], [36, 26], [40, 24.6]];

// Seeded random numbers, so the prototype map is the same every time.
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Enemy side: a ragged line near the north and east edges, half the
// map's perimeter. Most drones take off behind it.
function raggedOffsets(rand, count) {
  const out = [];
  let v = 1;
  for (let i = 0; i < count; i++) {
    v += (rand() - 0.5) * 0.9;
    v = Math.max(0.4, Math.min(2.2, v));
    out.push(v);
  }
  return out;
}

export const ENEMY_LINE = (() => {
  const rand = mulberry32(77);
  const step = 0.8;
  const n = Math.round(CFG.mapKm / step) + 1;
  const north = raggedOffsets(rand, n); // y offset from the north edge
  const east = raggedOffsets(rand, n);  // x offset from the east edge
  const nAt = (x) => { const f = x / step, i = Math.min(n - 2, Math.floor(f)); return north[i] + (north[i + 1] - north[i]) * (f - i); };
  const eAt = (y) => { const f = y / step, i = Math.min(n - 2, Math.floor(f)); return east[i] + (east[i + 1] - east[i]) * (f - i); };
  const pts = [];
  for (let x = 0; x <= CFG.mapKm; x += 0.2) {
    const y = nAt(x);
    if (x > CFG.mapKm - eAt(y)) break;
    pts.push({ x, y, side: 'north' });
  }
  for (let y = 0; y <= CFG.mapKm + 1e-9; y += 0.2) {
    const x = CFG.mapKm - eAt(y);
    if (y < nAt(x)) continue;
    pts.push({ x, y, side: 'east' });
  }
  return pts;
})();

// Polygon of the enemy side, for drawing and for "is this enemy ground".
export const ENEMY_AREA = [{ x: 0, y: 0 }, ...ENEMY_LINE, { x: CFG.mapKm, y: CFG.mapKm }, { x: CFG.mapKm, y: 0 }];

export function isEnemySide(x, y) {
  let inside = false;
  const P = ENEMY_AREA;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    if ((P[i].y > y) !== (P[j].y > y) && x < ((P[j].x - P[i].x) * (y - P[i].y)) / (P[j].y - P[i].y) + P[i].x) inside = !inside;
  }
  return inside;
}

export function randomTakeoff() {
  if (Math.random() < 0.85) {
    const p = ENEMY_LINE[Math.floor(Math.random() * ENEMY_LINE.length)];
    const k = 0.2 + Math.random() * 0.4; // somewhere behind the line
    return p.side === 'north' ? { x: p.x, y: p.y * k } : { x: CFG.mapKm - (CFG.mapKm - p.x) * k, y: p.y };
  }
  const s = Math.random() * 80;
  return s < 40 ? { x: 0.3, y: s } : { x: s - 40, y: 39.7 };
}

// Nearest point of the enemy line, to face new devices toward it.
export function nearestEnemyPoint(x, y) {
  let best = ENEMY_LINE[0], bd = Infinity;
  for (const p of ENEMY_LINE) {
    const d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

function hash(i, j) {
  let h = (i * 374761393 + j * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

// Each 6 km area has its own field direction.
function fieldAngle(x, y) {
  return (hash(Math.floor(x / 6), Math.floor(y / 6)) - 0.5) * 0.9;
}

// ---------- Forests: blobs and tree lines. Devices go only here. ----------

const FN = 400;                      // forest cells per side
const FCELL = CFG.mapKm / FN;        // 100 m
const forest = new Uint8Array(FN * FN);

function markForest(x, y) {
  const i = Math.floor(x / FCELL), j = Math.floor(y / FCELL);
  if (i >= 0 && j >= 0 && i < FN && j < FN) forest[j * FN + i] = 1;
}

(() => {
  const rand = mulberry32(2026);
  // patches of woodland
  for (let k = 0; k < 34; k++) {
    const cx = rand() * CFG.mapKm, cy = rand() * CFG.mapKm, r = 0.35 + rand() * 1.1;
    const a = rand() * 6.28, b = rand() * 6.28;
    for (let y = cy - r * 1.5; y <= cy + r * 1.5; y += FCELL) {
      for (let x = cx - r * 1.5; x <= cx + r * 1.5; x += FCELL) {
        const t = Math.atan2(y - cy, x - cx);
        const edge = r * (1 + 0.3 * Math.sin(3 * t + a) + 0.15 * Math.sin(7 * t + b));
        if (Math.hypot(x - cx, y - cy) < edge) markForest(x, y);
      }
    }
  }
  // tree lines along field edges, with gaps
  for (let k = 0; k < 70; k++) {
    const x0 = rand() * CFG.mapKm, y0 = rand() * CFG.mapKm;
    const ang = fieldAngle(x0, y0) + (rand() < 0.5 ? 0 : Math.PI / 2);
    const len = 1.5 + rand() * 4.5;
    const gapAt = rand() * len, gapLen = rand() < 0.5 ? 0.3 + rand() * 0.5 : 0;
    for (let d = 0; d < len; d += FCELL / 2) {
      if (d > gapAt && d < gapAt + gapLen) continue;
      markForest(x0 + Math.cos(ang) * d, y0 + Math.sin(ang) * d);
    }
  }
  // woods on high ground
  for (let j = 0; j < FN; j++) {
    for (let i = 0; i < FN; i++) {
      const x = (i + 0.5) * FCELL, y = (j + 0.5) * FCELL;
      if (groundAt(x, y) > 250 && hash(Math.floor(i / 4), Math.floor(j / 4)) > 0.35) forest[j * FN + i] = 1;
    }
  }
})();

export function isForest(x, y) {
  const i = Math.floor(x / FCELL), j = Math.floor(y / FCELL);
  return i >= 0 && j >= 0 && i < FN && j < FN && forest[j * FN + i] === 1;
}

// Nearest forest point within rKm that is on our side, or null.
export function snapToForest(x, y, rKm) {
  let best = null, bd = rKm * rKm;
  const r = Math.ceil(rKm / FCELL);
  const ci = Math.floor(x / FCELL), cj = Math.floor(y / FCELL);
  for (let j = cj - r; j <= cj + r; j++) {
    for (let i = ci - r; i <= ci + r; i++) {
      if (i < 0 || j < 0 || i >= FN || j >= FN || !forest[j * FN + i]) continue;
      const px = (i + 0.5) * FCELL, py = (j + 0.5) * FCELL;
      const d = (px - x) ** 2 + (py - y) ** 2;
      if (d < bd && !isEnemySide(px, py)) { bd = d; best = { x: px, y: py }; }
    }
  }
  return best;
}

const FIELDS = ['#cdbf95', '#b5a66e', '#9aa063', '#d9cda4', '#8b9356', '#c4b27a', '#a99b62', '#b8ab76', '#7e8650'];

function hex(c) {
  return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
}

// Paints the satellite-style ground once, size×size pixels.
export function paintGround(size = 600) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(size, size);
  const km = CFG.mapKm / size;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = px * km, y = py * km;
      // fields: blocks of strips, each 6 km area turned its own way
      const rx = Math.floor(x / 6), ry = Math.floor(y / 6);
      const ang = fieldAngle(x, y);
      const u = x * Math.cos(ang) + y * Math.sin(ang);
      const v = -x * Math.sin(ang) + y * Math.cos(ang);
      const fj = Math.floor(v / 0.9);
      const fi = Math.floor((u + hash(fj, rx) * 3) / (1.2 + hash(fj, ry) * 1.4));
      let [r, g, b] = hex(FIELDS[Math.floor(hash(fi, fj) * FIELDS.length)]);
      if (isForest(x, y)) {
        const t = hash(Math.floor(x * 14), Math.floor(y * 14));
        [r, g, b] = t > 0.55 ? [74, 84, 34] : t > 0.2 ? [58, 67, 27] : [44, 52, 22];
      }
      // hill shading from the slope
      const dx = groundAt(x + 0.2, y) - groundAt(x - 0.2, y);
      const dy = groundAt(x, y + 0.2) - groundAt(x, y - 0.2);
      const shade = Math.max(-40, Math.min(40, -(dx + dy) * 0.9));
      const grain = (hash(px, py) - 0.5) * 18;
      const o = (py * size + px) * 4;
      img.data[o] = r + shade + grain;
      img.data[o + 1] = g + shade + grain;
      img.data[o + 2] = b + shade + grain;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

// Height tint with 25 m contour lines, shown while placing devices.
export const HEIGHT_RANGE = (() => {
  let lo = Infinity, hi = -Infinity;
  for (const h of heights) { lo = Math.min(lo, h); hi = Math.max(hi, h); }
  return { lo, hi };
})();

export function paintHeights(size = 600) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(size, size);
  const km = CFG.mapKm / size;
  const { lo, hi } = HEIGHT_RANGE;
  const band = (h) => Math.floor(h / 25);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const h = groundAt(px * km, py * km);
      const t = (h - lo) / (hi - lo);
      const o = (py * size + px) * 4;
      // low ground dark olive, high ground pale sand
      img.data[o] = 60 + t * 190;
      img.data[o + 1] = 66 + t * 160;
      img.data[o + 2] = 40 + t * 120;
      img.data[o + 3] = 170;
      const b = band(h);
      if (band(groundAt((px + 1) * km, py * km)) !== b || band(groundAt(px * km, (py + 1) * km)) !== b) {
        img.data[o] = 26; img.data[o + 1] = 26; img.data[o + 2] = 20; img.data[o + 3] = b % 4 === 0 ? 255 : 150;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

// Highlights woodland while placing devices.
export function paintForest(size = 600) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(size, size);
  const km = CFG.mapKm / size;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      if (!isForest(px * km, py * km) || isEnemySide(px * km, py * km)) continue;
      const o = (py * size + px) * 4;
      img.data[o] = 150; img.data[o + 1] = 214; img.data[o + 2] = 80; img.data[o + 3] = 210;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}
