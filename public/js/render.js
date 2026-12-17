// Draws the tactical map and the drone camera on canvases.
import { CFG } from './config.js';
import { paintGround, paintHeights, paintForest, groundAt, HEIGHT_RANGE, TOWNS, ROADS, RIVER, ENEMY_LINE, ENEMY_AREA, nearestEnemyPoint } from './terrain.js';

export const COLORS = {
  ink: '#1a1a14', sand: '#e8dcb8', bone: '#f6f1e2', muted: '#b3a785',
  low: '#f5c400', high: '#ff5a00', sensor: '#5ec8f2', accent: '#ff6a13', river: '#5b7a86', enemy: '#9b2d20',
};
const bandColor = (b) => (b === 'high' ? COLORS.high : COLORS.low);
const rad = (deg) => ((deg - 90) * Math.PI) / 180; // 0° = north, clockwise

function chip(ctx, text, x, y, fg, bg, font = '500 13px Oswald, "Arial Narrow", sans-serif') {
  ctx.font = font;
  const w = ctx.measureText(text).width + 10;
  ctx.fillStyle = bg;
  ctx.fillRect(x, y - 15, w, 20);
  ctx.fillStyle = fg;
  ctx.fillText(text, x + 5, y);
}

function hatchPattern(ctx) {
  const p = document.createElement('canvas');
  p.width = p.height = 10;
  const c = p.getContext('2d');
  c.strokeStyle = 'rgba(26,26,20,0.55)';
  c.lineWidth = 3;
  c.beginPath(); c.moveTo(0, 10); c.lineTo(10, 0); c.stroke();
  return ctx.createPattern(p, 'repeat');
}

export class MapRenderer {
  constructor(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.resetMap();
    this.heightsImg = null; // painted on first use
    this.forestImg = null;
    this.hatch = hatchPattern(this.ctx);
    this.resize();
  }

  // Repaints the map pictures for a newly generated map.
  resetMap() {
    this.ground = paintGround(600);
    this.heightsImg = null;
    this.forestImg = null;
  }

  resize() {
    const r = this.cv.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.cv.width = Math.max(1, Math.round(r.width * dpr));
    this.cv.height = Math.max(1, Math.round(r.height * dpr));
    this.cv.style.width = r.width + 'px';
    this.cv.style.height = r.height + 'px';
    this.w = r.width; this.h = r.height;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.scale = Math.min(this.w, this.h) / CFG.mapKm; // px per km
    this.ox = (this.w - CFG.mapKm * this.scale) / 2;
    this.oy = (this.h - CFG.mapKm * this.scale) / 2;
  }

  px(x, y) { return [this.ox + x * this.scale, this.oy + y * this.scale]; }
  km(px, py) { return [(px - this.ox) / this.scale, (py - this.oy) / this.scale]; }

  wedge(x, y, aimDeg, halfDeg, rKm) {
    const [cx, cy] = this.px(x, y);
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, rKm * this.scale, rad(aimDeg - halfDeg), rad(aimDeg + halfDeg));
    ctx.closePath();
  }

  draw(state, alpha, ui) {
    const { ctx } = this;
    const S = this.scale;
    ctx.fillStyle = COLORS.ink;
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.drawImage(this.ground, this.ox, this.oy, CFG.mapKm * S, CFG.mapKm * S);

    ctx.save();
    ctx.beginPath(); ctx.rect(this.ox, this.oy, CFG.mapKm * S, CFG.mapKm * S); ctx.clip();
    if (ui.placing) {
      if (!this.heightsImg) { this.heightsImg = paintHeights(600); this.forestImg = paintForest(600); }
      ctx.drawImage(this.heightsImg, this.ox, this.oy, CFG.mapKm * S, CFG.mapKm * S);
      ctx.drawImage(this.forestImg, this.ox, this.oy, CFG.mapKm * S, CFG.mapKm * S);
    }
    this.drawGeography();
    this.drawEnemyBorder();
    if (ui.shadow) this.drawShadow(ui.shadow, ui.shadowFor);
    for (const d of state.devices) if (d.kind === 'sensor') this.drawSensorSector(d, ui);
    for (const d of state.devices) if (d.kind === 'jammer') this.drawJammerBeam(d, ui);
    for (const d of state.devices) this.drawDevice(d, ui);
    for (const d of state.drones) this.drawDrone(d, alpha, ui);
    if (ui.placing && ui.mouse) this.drawGhost(ui);
    ctx.restore();
    this.drawScale();
    if (ui.placing) this.drawHeightKey(ui);
  }

  drawEnemyBorder() {
    const { ctx } = this;
    const path = (pts) => {
      ctx.beginPath();
      pts.forEach((p, i) => { const [a, b] = this.px(p.x, p.y); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); });
    };
    path(ENEMY_AREA); ctx.closePath();
    ctx.fillStyle = 'rgba(155,45,32,0.3)'; ctx.fill();
    path(ENEMY_LINE);
    ctx.strokeStyle = COLORS.enemy; ctx.lineWidth = 3.5; ctx.setLineDash([12, 5]); ctx.stroke(); ctx.setLineDash([]);
    const [x0, y0] = this.px(0, 0);
    chip(ctx, 'Ворожа територія', x0 + CFG.mapKm * this.scale - 200, y0 + 3 * this.scale, COLORS.bone, COLORS.enemy);
  }

  drawHeightKey(ui) {
    const { ctx } = this;
    const { lo, hi } = HEIGHT_RANGE;
    const x = this.ox + CFG.mapKm * this.scale - 262, y = this.oy + CFG.mapKm * this.scale - 34;
    ctx.fillStyle = COLORS.ink; ctx.fillRect(x - 10, y - 26, 256, 50);
    for (let i = 0; i < 236; i++) {
      const t = i / 235;
      ctx.fillStyle = `rgb(${60 + t * 190},${66 + t * 160},${40 + t * 120})`;
      ctx.fillRect(x + i, y, 1, 12);
    }
    ctx.font = '500 13px Oswald, "Arial Narrow", sans-serif'; ctx.fillStyle = COLORS.sand;
    ctx.fillText(`Висота ${Math.round(lo)}–${Math.round(hi)} м · лінії через 25 м`, x, y - 8);
    if (ui.mouse) {
      const [mx, my] = ui.mouse;
      if (mx >= 0 && my >= 0 && mx <= CFG.mapKm && my <= CFG.mapKm) {
        const [px, py] = this.px(mx, my);
        chip(ctx, `${Math.round(groundAt(mx, my))} м`, px + 14, py - 12, COLORS.ink, COLORS.bone, '500 13px "IBM Plex Mono", monospace');
      }
    }
  }

  drawGeography() {
    const { ctx } = this;
    const line = (pts) => {
      ctx.beginPath();
      pts.forEach(([x, y], i) => { const [a, b] = this.px(x, y); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); });
      ctx.stroke();
    };
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = COLORS.river; ctx.lineWidth = Math.max(3, 0.25 * this.scale);
    line(RIVER);
    ctx.strokeStyle = COLORS.ink;
    for (const r of ROADS) { ctx.lineWidth = r.w; line(r.pts); }
    for (const t of TOWNS) {
      const [x, y] = this.px(t.x, t.y);
      ctx.fillStyle = COLORS.ink;
      for (const [dx, dy, w, h] of [[-9, -7, 6, 5], [-1, -9, 6, 6], [5, -2, 5, 5], [-7, 1, 7, 5], [1, 4, 6, 4]]) ctx.fillRect(x + dx, y + dy, w, h);
      chip(ctx, t.name, x + 12, y - 8, COLORS.sand, COLORS.ink);
    }
  }

  drawShadow(sh, j) {
    const { ctx } = this;
    const size = (CFG.mapKm / sh.cells) * this.scale;
    ctx.fillStyle = this.hatch;
    for (let cy = 0; cy < sh.cells; cy++) {
      for (let cx = 0; cx < sh.cells; cx++) {
        if (sh.mask[cy * sh.cells + cx] !== 2) continue;
        ctx.fillRect(this.ox + cx * size, this.oy + cy * size, size + 0.5, size + 0.5);
      }
    }
    const [x, y] = this.px(j.x, j.y);
    ctx.setLineDash([6, 6]); ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x, y, CFG.jammerRange * this.scale, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }

  drawSensorSector(s, ui) {
    const { ctx } = this;
    if (s.omni) {
      const [ox, oy] = this.px(s.x, s.y);
      ctx.beginPath(); ctx.arc(ox, oy, CFG.omniRange * this.scale, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(94,200,242,0.10)'; ctx.fill();
      ctx.setLineDash([8, 6]); ctx.strokeStyle = COLORS.sensor;
      ctx.lineWidth = ui.selected?.id === s.id ? 2.5 : 1.5; ctx.stroke(); ctx.setLineDash([]);
      return;
    }
    // ±90° turning range around the central direction
    const [sx, sy] = this.px(s.x, s.y);
    ctx.setLineDash([5, 4]); ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(sx, sy, 2.2 * this.scale, rad(s.azimuth - CFG.rotLimit), rad(s.azimuth + CFG.rotLimit)); ctx.stroke();
    ctx.setLineDash([]);
    this.wedge(s.x, s.y, s.aim, CFG.sensorHalf, CFG.sensorRange);
    ctx.fillStyle = 'rgba(94,200,242,0.12)'; ctx.fill();
    ctx.setLineDash([8, 6]); ctx.strokeStyle = COLORS.sensor;
    ctx.lineWidth = ui.selected?.id === s.id ? 2.5 : 1.5; ctx.stroke(); ctx.setLineDash([]);
  }

  drawJammerBeam(j, ui) {
    const { ctx } = this;
    const col = bandColor(j.band);
    const [x, y] = this.px(j.x, j.y);
    // rotation limit ±90° around the central azimuth
    ctx.setLineDash([5, 4]); ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x, y, 2.6 * this.scale, rad(j.azimuth - CFG.rotLimit), rad(j.azimuth + CFG.rotLimit)); ctx.stroke();
    ctx.setLineDash([]);
    const active = j.on && !j.broken && j.polTimer <= 0;
    this.wedge(j.x, j.y, j.aim, CFG.beamHalf, CFG.jammerRange);
    ctx.globalAlpha = active ? 0.2 : 0.06;
    ctx.fillStyle = col; ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = col; ctx.lineWidth = ui.selected?.id === j.id ? 2.5 : 1.2;
    if (!active) ctx.setLineDash([4, 6]);
    ctx.stroke(); ctx.setLineDash([]);
  }

  drawDevice(d, ui) {
    const { ctx } = this;
    const [x, y] = this.px(d.x, d.y);
    const sel = ui.selected?.id === d.id;
    if (d.kind === 'jammer') {
      // switched off (setup): hollow square in the band colour; working: solid
      const working = d.on && !d.broken && d.polTimer <= 0;
      ctx.lineWidth = 3;
      if (d.on && !d.broken) {
        ctx.fillStyle = bandColor(d.band); ctx.strokeStyle = COLORS.ink;
        ctx.fillRect(x - 9, y - 9, 18, 18); ctx.strokeRect(x - 9, y - 9, 18, 18);
      } else {
        ctx.fillStyle = COLORS.ink; ctx.fillRect(x - 9, y - 9, 18, 18);
        ctx.strokeStyle = bandColor(d.band); ctx.strokeRect(x - 7.5, y - 7.5, 15, 15);
      }
      const label = d.broken ? `${d.name} · ремонт ${Math.ceil(d.repairLeft)} с`
        : d.polTimer > 0 ? `${d.name} · поляр. ${Math.ceil(d.polTimer)} с`
        : d.heat >= CFG.overheatWarn ? `${d.name} · перегрів`
        : working ? d.name : `${d.name} · вимк.`;
      if (d.broken) {
        ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(x - 9, y - 9); ctx.lineTo(x + 9, y + 9); ctx.stroke();
      }
      chip(ctx, label, x + 13, y + 18, d.broken || d.heat >= CFG.overheatWarn ? COLORS.bone : bandColor(d.band), d.broken || d.heat >= CFG.overheatWarn ? COLORS.enemy : COLORS.ink);
    } else {
      ctx.fillStyle = COLORS.sand; ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = COLORS.sensor; ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
      if (d.omni) { ctx.strokeStyle = COLORS.sensor; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2); ctx.stroke(); }
      chip(ctx, d.name, x + 13, y + 18, COLORS.sensor, COLORS.ink);
    }
    if (sel) { ctx.strokeStyle = COLORS.bone; ctx.lineWidth = 2; ctx.strokeRect(x - 15, y - 15, 30, 30); }
  }

  drawDrone(d, alpha, ui) {
    const visible = d.detected || ui.showAll || d.state !== 'flying';
    if (!visible) return;
    if (d.state !== 'flying' && !d.everDetected && !ui.showAll) return;
    const { ctx } = this;
    const [x, y] = this.px(d.shownX, d.shownY);
    const ghost = d.state === 'flying' && !d.detected;
    ctx.globalAlpha = ghost ? 0.45 : 1;
    if (d.state === 'flying') {
      ctx.fillStyle = COLORS.bone; ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 3;
      ctx.beginPath();
      if (d.type === 'wing') {
        // a swept wing: wide and flat, nose forward
        ctx.moveTo(x, y - 8); ctx.lineTo(x + 15, y + 6); ctx.lineTo(x, y + 2); ctx.lineTo(x - 15, y + 6);
      } else {
        ctx.moveTo(x, y - 11); ctx.lineTo(x + 10, y + 8); ctx.lineTo(x - 10, y + 8);
      }
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      chip(ctx, ghost ? `${d.vtx} (не виявлено)` : String(d.vtx), x + 14, y + 4, COLORS.bone, COLORS.ink, '500 13px "IBM Plex Mono", monospace');
    } else if (d.state === 'hit') {
      ctx.fillStyle = COLORS.accent; ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2); ctx.fill();
      chip(ctx, 'влучання', x + 14, y + 4, COLORS.accent, COLORS.ink);
    } else {
      ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(x - 9, y - 9); ctx.lineTo(x + 9, y + 9); ctx.moveTo(x + 9, y - 9); ctx.lineTo(x - 9, y + 9); ctx.stroke();
      chip(ctx, `${d.vtx} · подавлено`, x + 14, y + 4, COLORS.bone, COLORS.ink, '500 13px "IBM Plex Mono", monospace');
    }
    ctx.globalAlpha = 1;
    if (ui.selected?.id === d.id) {
      ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(x, y, 20, 0, Math.PI * 2); ctx.stroke();
    }
  }

  drawGhost(ui) {
    const { ctx } = this;
    if (!ui.snap) {
      const [x, y] = this.px(ui.mouse[0], ui.mouse[1]);
      ctx.strokeStyle = COLORS.enemy; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(x - 8, y - 8); ctx.lineTo(x + 8, y + 8); ctx.moveTo(x + 8, y - 8); ctx.lineTo(x - 8, y + 8); ctx.stroke();
      chip(ctx, 'Лише в лісі або лісосмузі', x + 14, y + 20, COLORS.bone, COLORS.enemy);
      return;
    }
    const [x, y] = this.px(ui.snap.x, ui.snap.y);
    // Preview what the new sensor will cover: a 10 km circle, or a 60° cone toward the enemy.
    if (ui.placing.kind === 'sensor') {
      ctx.setLineDash([8, 6]); ctx.strokeStyle = COLORS.sensor; ctx.lineWidth = 1.5;
      ctx.fillStyle = 'rgba(94,200,242,0.10)';
      if (ui.placing.omni) {
        ctx.beginPath(); ctx.arc(x, y, CFG.omniRange * this.scale, 0, Math.PI * 2);
      } else {
        const e = nearestEnemyPoint(ui.snap.x, ui.snap.y);
        const az = (Math.atan2(e.x - ui.snap.x, -(e.y - ui.snap.y)) * 180) / Math.PI;
        this.wedge(ui.snap.x, ui.snap.y, az, CFG.sensorHalf, CFG.sensorRange);
      }
      ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 3;
    if (ui.placing.kind === 'jammer') {
      ctx.fillStyle = bandColor(ui.placing.band);
      ctx.fillRect(x - 9, y - 9, 18, 18); ctx.strokeRect(x - 9, y - 9, 18, 18);
    } else {
      ctx.fillStyle = COLORS.sensor;
      ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }

  drawScale() {
    const { ctx } = this;
    const x = this.ox + 16, y = this.oy + CFG.mapKm * this.scale - 28;
    const w = 10 * this.scale;
    ctx.fillStyle = COLORS.ink; ctx.fillRect(x, y, w, 8);
    ctx.fillStyle = COLORS.sand; ctx.fillRect(x, y, w / 2, 8);
    chip(ctx, '10 км', x, y - 6, COLORS.sand, COLORS.ink);
  }
}

// ---------- Camera ----------

function seeded(n) {
  return () => { n = (n * 1664525 + 1013904223) >>> 0; return n / 4294967296; };
}

// Generic, road-free FPV picture with static. Video is a separate
// channel, so it never degrades with jamming.
export function drawCamera(cv, d, alpha) {
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  const r = seeded(d.vtx);
  const horizon = H * (0.38 + r() * 0.12);
  let tilt = 0, frame = -1;
  if (d.state === 'falling') {
    frame = Math.min(3, Math.floor((d.fallT + alpha) * 2)); // 4 frames over 2 s
    tilt = [0, 0.35, 0.9, 0][frame];
  }
  if (d.state === 'down' || d.state === 'hit' || frame === 3) {
    ctx.fillStyle = COLORS.ink; ctx.fillRect(0, 0, W, H);
    noise(ctx, W, H, 0.5);
    const label = d.state === 'hit' ? 'Сигнал зник' : 'Немає сигналу';
    ctx.font = '600 26px Oswald, "Arial Narrow", sans-serif';
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = COLORS.ink; ctx.fillRect((W - tw) / 2 - 12, H / 2 - 22, tw + 24, 40);
    ctx.fillStyle = COLORS.accent; ctx.fillText(label, (W - tw) / 2, H / 2 + 8);
    overlay(ctx, d, W, H);
    return;
  }
  ctx.save();
  ctx.translate(W / 2, H / 2); ctx.rotate(tilt); ctx.translate(-W / 2, -H / 2 + tilt * 60);
  ctx.fillStyle = '#cbbf97'; ctx.fillRect(-W, -H, W * 3, H * 3);
  ctx.fillStyle = '#8a8f5a'; ctx.fillRect(-W, horizon, W * 3, H * 3);
  ctx.fillStyle = '#4b5320';
  ctx.beginPath(); ctx.moveTo(-W, horizon);
  for (let i = 0; i <= 8; i++) ctx.lineTo((W / 8) * i, horizon - 4 - r() * 10);
  ctx.lineTo(W * 2, horizon); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#7e8650'; ctx.fillRect(-W, horizon + H * 0.3, W * 3, H * 3);
  ctx.restore();
  noise(ctx, W, H, 0.28);
  ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(W / 2 - 10, H / 2); ctx.lineTo(W / 2 + 10, H / 2); ctx.moveTo(W / 2, H / 2 - 10); ctx.lineTo(W / 2, H / 2 + 10); ctx.stroke();
  overlay(ctx, d, W, H);
}

function noise(ctx, W, H, strength) {
  const n = Math.floor(W * H * 0.04 * strength);
  for (let i = 0; i < n; i++) {
    const v = Math.random() < 0.5 ? 255 : 0;
    ctx.fillStyle = `rgba(${v},${v},${v},${0.25 + Math.random() * 0.5})`;
    ctx.fillRect(Math.random() * W, Math.random() * H, 2, 2);
  }
}

function overlay(ctx, d, W, H) {
  chip(ctx, `VTX ${d.vtx}`, 8, 24, COLORS.sand, COLORS.ink, '500 15px "IBM Plex Mono", monospace');
  ctx.font = '500 18px "IBM Plex Mono", monospace';
  const text = `${d.rfmd}:${Math.round(d.lq * 100)}%`;
  const w = ctx.measureText(text).width + 12;
  ctx.fillStyle = COLORS.accent; ctx.fillRect(W - w - 8, H - 32, w, 24);
  ctx.fillStyle = COLORS.ink; ctx.fillText(text, W - w - 2, H - 14);
}

// Build stamp: set by tools/stamp.mjs, checked by index.html.
export const BUILD = '2026-12-17.0739';
