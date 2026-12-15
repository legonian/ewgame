// Terrain: a map generated from a seed. Heights, line of sight, towns,
// roads, river, forests and the enemy side, plus the map pictures.
// Coordinates are in km: x to the east, y to the south, (0,0) top-left.
// Call generateMap(seed) before using anything else here.
import { CFG } from './config.js';

const N = CFG.grid;
const CELL = CFG.mapKm / N;          // km per height sample
const heights = new Float32Array((N + 1) * (N + 1));
const FN = 400;                      // forest / enemy cells per side
const FCELL = CFG.mapKm / FN;        // 100 m
const forest = new Uint8Array(FN * FN);
const enemy = new Uint8Array(FN * FN);

// These change with each map. ES module exports are live, so other
// modules always see the current map.
export let TOWNS = [];
export let ROADS = [];
export let RIVER = [];
export let ENEMY_LINE = [];
export let ENEMY_AREA = [];
export let HEIGHT_RANGE = { lo: 0, hi: 1 };
export let MAP_SEED = 0;
let HILLS = [];
let RIDGES = [];

const TOWN_NAMES = ['Вишневе', "Кам'янка", 'Степове', 'Зелений Гай', 'Тихе', 'Липове', 'Нове Поле',
  'Ясенове', 'Дубове', 'Березівка', 'Садове', 'Озерне', 'Калинівка', 'Соснівка'];

// Seeded random numbers.
export function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(i, j) {
  let h = (i * 374761393 + j * 668265263 + MAP_SEED * 2654435761) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

// ---------- Heights ----------

function rawHeight(x, y) {
  let h = 120 + 15 * Math.sin(x / 6) + 10 * Math.cos(y / 7);
  for (const k of HILLS) {
    const d2 = (x - k.x) ** 2 + (y - k.y) ** 2;
    h += k.h * Math.exp(-d2 / (2 * k.s * k.s));
  }
  for (const r of RIDGES) {
    const vx = r.bx - r.ax, vy = r.by - r.ay;
    const t = Math.max(0, Math.min(1, ((x - r.ax) * vx + (y - r.ay) * vy) / (vx * vx + vy * vy)));
    const d = Math.hypot(x - (r.ax + t * vx), y - (r.ay + t * vy));
    h += r.h * Math.exp(-(d * d) / (2 * r.s * r.s));
  }
  return h;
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

// ---------- Enemy side: a ragged line near the north and east edges ----------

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

function makeEnemyLine(rand) {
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
}

function insidePolygon(P, x, y) {
  let inside = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    if ((P[i].y > y) !== (P[j].y > y) && x < ((P[j].x - P[i].x) * (y - P[i].y)) / (P[j].y - P[i].y) + P[i].x) inside = !inside;
  }
  return inside;
}

export function isEnemySide(x, y) {
  const i = Math.floor(x / FCELL), j = Math.floor(y / FCELL);
  if (i < 0 || j < 0 || i >= FN || j >= FN) return true;
  return enemy[j * FN + i] === 1;
}

// Distance in km from a point to the enemy line.
export function distToEnemy(x, y) {
  let bd = Infinity;
  for (const p of ENEMY_LINE) bd = Math.min(bd, (p.x - x) ** 2 + (p.y - y) ** 2);
  return Math.sqrt(bd);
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

// ---------- Towns, roads, river ----------

function makeTowns(rand) {
  const count = 5 + Math.floor(rand() * 3); // 5–7
  const names = [...TOWN_NAMES];
  const towns = [];
  for (let tries = 0; towns.length < count && tries < 2000; tries++) {
    const x = 3 + rand() * 34, y = 3 + rand() * 34;
    if (insidePolygon(ENEMY_AREA, x, y) || distToEnemy(x, y) < 6) continue;
    if (towns.some((t) => Math.hypot(t.x - x, t.y - y) < 7)) continue;
    const name = names.splice(Math.floor(rand() * names.length), 1)[0];
    towns.push({ name, x, y });
  }
  return towns;
}

// A slightly bent road between two points.
function bentRoad(rand, a, b, w) {
  const mx = (a.x + b.x) / 2 + (rand() - 0.5) * 3, my = (a.y + b.y) / 2 + (rand() - 0.5) * 3;
  return { w, pts: [[a.x, a.y], [mx, my], [b.x, b.y]] };
}

function makeRoads(rand, towns) {
  const roads = [];
  // Join all towns with the shortest network (Prim's algorithm).
  const inTree = [towns[0]];
  const rest = towns.slice(1);
  while (rest.length) {
    let best = null;
    for (const a of inTree) for (const b of rest) {
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (!best || d < best.d) best = { a, b, d };
    }
    roads.push(bentRoad(rand, best.a, best.b, 3));
    inTree.push(best.b);
    rest.splice(rest.indexOf(best.b), 1);
  }
  // Two roads leave the map from towns, to the west and the south.
  const west = towns.reduce((m, t) => (t.x < m.x ? t : m));
  const south = towns.reduce((m, t) => (t.y > m.y ? t : m));
  roads.push(bentRoad(rand, west, { x: 0, y: west.y + (rand() - 0.5) * 8 }, 2));
  roads.push(bentRoad(rand, south, { x: south.x + (rand() - 0.5) * 8, y: CFG.mapKm }, 2));
  return roads;
}

function makeRiver(rand) {
  const pts = [];
  let x = 0, y = 12 + rand() * 20, ang = (rand() - 0.5) * 0.6;
  pts.push([x, y]);
  while (x < CFG.mapKm && y > 0 && y < CFG.mapKm && pts.length < 40) {
    ang += (rand() - 0.5) * 0.9;
    ang = Math.max(-0.9, Math.min(0.9, ang));
    x += Math.cos(ang) * 3; y += Math.sin(ang) * 3;
    pts.push([x, y]);
  }
  return pts;
}

// ---------- Forests: blobs and tree lines. Devices go only here. ----------

// Each 6 km area has its own field direction.
function fieldAngle(x, y) {
  return (hash(Math.floor(x / 6), Math.floor(y / 6)) - 0.5) * 0.9;
}

function markForest(x, y) {
  const i = Math.floor(x / FCELL), j = Math.floor(y / FCELL);
  if (i >= 0 && j >= 0 && i < FN && j < FN) forest[j * FN + i] = 1;
}

function makeForests(rand) {
  forest.fill(0);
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
  for (let j = 0; j < FN; j++) {
    for (let i = 0; i < FN; i++) {
      const x = (i + 0.5) * FCELL, y = (j + 0.5) * FCELL;
      if (groundAt(x, y) > 250 && hash(Math.floor(i / 4), Math.floor(j / 4)) > 0.35) forest[j * FN + i] = 1;
    }
  }
  // no woods inside towns
  for (const t of TOWNS) {
    for (let y = t.y - 0.5; y <= t.y + 0.5; y += FCELL) for (let x = t.x - 0.5; x <= t.x + 0.5; x += FCELL) {
      const i = Math.floor(x / FCELL), j = Math.floor(y / FCELL);
      if (i >= 0 && j >= 0 && i < FN && j < FN) forest[j * FN + i] = 0;
    }
  }
}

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
      if (i < 0 || j < 0 || i >= FN || j >= FN || !forest[j * FN + i] || enemy[j * FN + i]) continue;
      const px = (i + 0.5) * FCELL, py = (j + 0.5) * FCELL;
      const d = (px - x) ** 2 + (py - y) ** 2;
      if (d < bd) { bd = d; best = { x: px, y: py }; }
    }
  }
  return best;
}

// ---------- Generation ----------

export function generateMap(seed) {
  MAP_SEED = seed >>> 0;
  const rand = mulberry32(MAP_SEED || 1);

  HILLS = [];
  const hillCount = 6 + Math.floor(rand() * 4);
  for (let k = 0; k < hillCount; k++) {
    HILLS.push({ x: rand() * 40, y: rand() * 40, h: 60 + rand() * 110, s: 1.5 + rand() * 2 });
  }
  RIDGES = [];
  const ridgeCount = 1 + Math.floor(rand() * 2);
  for (let k = 0; k < ridgeCount; k++) {
    const ax = 5 + rand() * 30, ay = 5 + rand() * 30, a = rand() * Math.PI, len = 6 + rand() * 8;
    RIDGES.push({ ax, ay, bx: ax + Math.cos(a) * len, by: ay + Math.sin(a) * len, h: 150 + rand() * 90, s: 0.7 + rand() * 0.4 });
  }
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) heights[j * (N + 1) + i] = rawHeight(i * CELL, j * CELL);
  }
  let lo = Infinity, hi = -Infinity;
  for (const h of heights) { lo = Math.min(lo, h); hi = Math.max(hi, h); }
  HEIGHT_RANGE = { lo, hi };

  ENEMY_LINE = makeEnemyLine(rand);
  ENEMY_AREA = [{ x: 0, y: 0 }, ...ENEMY_LINE, { x: CFG.mapKm, y: CFG.mapKm }, { x: CFG.mapKm, y: 0 }];
  for (let j = 0; j < FN; j++) {
    for (let i = 0; i < FN; i++) enemy[j * FN + i] = insidePolygon(ENEMY_AREA, (i + 0.5) * FCELL, (j + 0.5) * FCELL) ? 1 : 0;
  }

  TOWNS = makeTowns(rand);
  ROADS = makeRoads(rand, TOWNS);
  RIVER = makeRiver(rand);
  makeForests(rand);
}

// ---------- Pictures ----------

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

// Highlights woodland on our side while placing devices.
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
