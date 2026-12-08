'use strict';
/* ==========================================================
   NEON GRID — a small cyber-themed tower defense
   ========================================================== */

const TILE = 40, COLS = 20, ROWS = 12, W = COLS * TILE, H = ROWS * TILE;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
canvas.width = W;
canvas.height = H;
const $ = id => document.getElementById(id);

/* ---------------- Data ---------------- */

// Paths are grid waypoints [col,row]; consecutive points must share a row or column.
// The last waypoint is where the core sits.
const LEVELS = [
  { name: 'BOOT SEQUENCE',  path: [[-1,2],[6,2],[6,9],[13,9],[13,4],[19,4]] },
  { name: 'DATA STREAM',    path: [[-1,9],[4,9],[4,2],[10,2],[10,9],[16,9],[16,3],[19,3]] },
  { name: 'FIREWALL',       path: [[3,-1],[3,8],[9,8],[9,3],[15,3],[15,10],[19,10]] },
  { name: 'PROXY MAZE',     path: [[-1,1],[17,1],[17,5],[2,5],[2,9],[18,9]] },
  { name: 'NEURAL SPINE',   path: [[-1,6],[3,6],[3,1],[8,1],[8,10],[12,10],[12,1],[16,1],[16,6],[19,6]] },
  { name: 'DARK NODE',      path: [[10,-1],[10,3],[2,3],[2,9],[17,9],[17,5],[13,5]] },
  { name: 'GHOST PROTOCOL', path: [[-1,10],[5,10],[5,6],[1,6],[1,1],[9,1],[9,8],[14,8],[14,2],[18,2],[18,10]] },
  { name: 'ZIGZAG RELAY',   path: [[-1,3],[4,3],[4,8],[8,8],[8,3],[12,3],[12,8],[16,8],[16,3],[19,3]] },
  { name: 'REVERSE FLUX',   path: [[20,10],[15,10],[15,1],[11,1],[11,10],[7,10],[7,1],[3,1],[3,10],[0,10]] },
  { name: 'CORE BREACH',    path: [[-1,1],[18,1],[18,10],[1,10],[1,4],[15,4],[15,7],[5,7]] },
];

const TOWERS = {
  pulse: { name: 'PULSE', color: '#00f0ff', cost: 50,  dmg: 8,  range: 2.6, rate: 2.2,  kind: 'bolt',   desc: 'Rapid plasma bolts' },
  rail:  { name: 'RAIL',  color: '#ff2bd6', cost: 110, dmg: 45, range: 4.6, rate: 0.55, kind: 'beam',   desc: 'Piercing long-range beam' },
  nova:  { name: 'NOVA',  color: '#ffb300', cost: 130, dmg: 20, range: 2.8, rate: 0.7,  kind: 'splash', splash: 1.1, desc: 'Explosive area damage' },
  cryo:  { name: 'CRYO',  color: '#7dff6a', cost: 80,  dmg: 3,  range: 2.3, rate: 1.4,  kind: 'slow',   slow: 0.4, slowDur: 1.6, desc: 'Slows enemy movement' },
};
const TOWER_KEYS = Object.keys(TOWERS);
const MAX_TIER = 10;
const MK = ['I','II','III','IV','V','VI','VII','VIII','IX','X'];

const ENEMIES = {
  drone:  { hp: 28,  speed: 1.5,  reward: 5,   color: '#00f0ff', size: 9,  shape: 'diamond' },
  runner: { hp: 18,  speed: 2.7,  reward: 6,   color: '#7dff6a', size: 8,  shape: 'tri' },
  tank:   { hp: 110, speed: 0.85, reward: 14,  color: '#ffb300', size: 12, shape: 'square', armor: 2 },
  shield: { hp: 60,  speed: 1.25, reward: 10,  color: '#b388ff', size: 11, shape: 'hex',    armor: 5 },
  boss:   { hp: 900, speed: 0.6,  reward: 120, color: '#ff2b4f', size: 20, shape: 'oct',    armor: 4 },
};

/* ---------------- Save data ---------------- */

const SAVE_KEY = 'neongrid_save_v1';
let save;
try { save = JSON.parse(localStorage.getItem(SAVE_KEY)) || null; } catch (e) { save = null; }
if (!save) save = { unlocked: 1, best: {}, stars: {} };
function persist() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {} }

/* ---------------- Tower math ---------------- */

function towerStats(t) {
  const b = TOWERS[t.type], L = t.tier;
  return {
    dmg: b.dmg * Math.pow(1.32, L - 1),
    range: b.range * (1 + 0.05 * (L - 1)) * TILE,
    rate: b.rate * (1 + 0.07 * (L - 1)),
    splash: b.splash ? b.splash * (1 + 0.04 * (L - 1)) * TILE : 0,
    slow: b.slow ? Math.min(0.75, b.slow + 0.035 * (L - 1)) : 0,
    slowDur: b.slowDur || 0,
  };
}
const upgradeCost = t => t.tier >= MAX_TIER ? null : Math.round(TOWERS[t.type].cost * (0.5 + 0.35 * t.tier));
const sellValue = t => Math.floor(t.spent * 0.7);

/* ---------------- Game state ---------------- */

let G = null;
let nextId = 1;
let selSig = '';

function startLevel(idx) {
  const def = LEVELS[idx];
  const pts = def.path.map(([c, r]) => ({ x: (c + 0.5) * TILE, y: (r + 0.5) * TILE }));
  const pathSet = new Set();
  for (let i = 0; i < def.path.length - 1; i++) {
    const [c1, r1] = def.path[i], [c2, r2] = def.path[i + 1];
    const dc = Math.sign(c2 - c1), dr = Math.sign(r2 - r1);
    let c = c1, r = r1;
    for (;;) {
      if (c >= 0 && c < COLS && r >= 0 && r < ROWS) pathSet.add(c + ',' + r);
      if (c === c2 && r === r2) break;
      c += dc; r += dr;
    }
  }
  G = {
    level: idx, def, pts, pathSet,
    towers: [], enemies: [], projectiles: [], beams: [], particles: [], rings: [], texts: [],
    points: 200 + idx * 120, lives: 20, score: 0, kills: 0,
    wave: 0, waves: 5 + Math.floor(idx / 3),
    spawnQueue: [], spawnTimer: 0, waveActive: false,
    speed: 1, paused: false, state: 'play',
    buildType: null, selected: null, hover: null,
    time: 0, shake: 0, coreHit: 0,
    banner: { text: `SECTOR ${pad(idx + 1)} // ${def.name}`, sub: 'Deploy towers, then launch the first wave', life: 3, max: 3 },
    bg: renderBackground(pts),
  };
  selSig = '';
  hideOverlay();
  refreshUI();
}

const pad = n => String(n).padStart(2, '0');

/* ---------------- Waves ---------------- */

function buildWave(lv, w, total) {
  const pool = ['drone', 'drone'];
  if (lv >= 2 || w >= 3) pool.push('runner');
  if (lv >= 3 || w >= 4) pool.push('tank');
  if (lv >= 5) pool.push('shield');
  if (lv >= 7) pool.push('tank', 'shield', 'runner');
  const n = 6 + w * 2 + lv * 2;
  const gap = Math.max(0.28, 0.95 - lv * 0.05 - w * 0.02);
  const q = [];
  for (let i = 0; i < n; i++) {
    const type = pool[Math.floor(Math.random() * pool.length)];
    q.push({ type, gap: type === 'runner' ? gap * 0.6 : gap });
  }
  if (w === total) {
    const bosses = 1 + Math.floor((lv - 1) / 4);
    for (let i = 0; i < bosses; i++) q.push({ type: 'boss', gap: 2.5 });
  }
  return q;
}

function launchWave() {
  if (!G || G.state !== 'play' || G.waveActive || G.wave >= G.waves) return;
  G.wave++;
  G.waveActive = true;
  G.spawnQueue = buildWave(G.level + 1, G.wave, G.waves);
  G.spawnTimer = 0.4;
  const boss = G.wave === G.waves;
  G.banner = { text: boss ? `FINAL WAVE ${G.wave}` : `WAVE ${G.wave}`, sub: boss ? '!! BOSS SIGNATURE DETECTED !!' : `${G.spawnQueue.length} hostiles inbound`, life: 2, max: 2, color: boss ? '#ff2b4f' : null };
  refreshUI();
}

function spawnEnemy(type) {
  const d = ENEMIES[type], lv = G.level + 1;
  let hp = d.hp * (1 + (lv - 1) * 0.65) * (1 + (G.wave - 1) * 0.15);
  if (type === 'boss' && lv === 1) hp *= 0.5;
  G.enemies.push({
    type, d, x: G.pts[0].x, y: G.pts[0].y, wp: 1,
    hp, maxHp: hp,
    speed: d.speed * TILE,
    armor: (d.armor || 0) * (1 + (lv - 1) * 0.25),
    reward: Math.round(d.reward * (1 + 0.2 * (lv - 1))),
    slowT: 0, slowF: 0, dist: 0, rot: 0, hitFlash: 0, dead: false,
  });
}

function waveCleared() {
  G.waveActive = false;
  const bonus = 20 + G.wave * 5 + G.level * 5;
  G.points += bonus;
  G.score += bonus * 5;
  if (G.wave >= G.waves) { levelComplete(); return; }
  G.banner = { text: 'WAVE CLEARED', sub: `+${bonus} POINTS BONUS`, life: 2, max: 2, color: '#7dff6a' };
  refreshUI();
}

/* ---------------- Combat ---------------- */

function damage(e, amount, src) {
  if (e.dead) return;
  const dealt = Math.max(amount * 0.25, amount - e.armor);
  e.hp -= dealt;
  e.hitFlash = 0.07;
  if (e.hp <= 0) {
    e.dead = true;
    G.points += e.reward;
    G.score += e.reward * 10;
    G.kills++;
    if (src) src.kills++;
    burst(e.x, e.y, e.d.color, e.type === 'boss' ? 60 : 16, e.type === 'boss' ? 260 : 150);
    ring(e.x, e.y, e.d.color, e.type === 'boss' ? 80 : 24, 0.4);
    floatText(e.x, e.y - 10, '+' + e.reward, '#ffe08a');
    if (e.type === 'boss') G.shake = 10;
  }
}

function findTarget(t, range) {
  let best = null;
  for (const e of G.enemies) {
    if (e.dead) continue;
    const dx = e.x - t.x, dy = e.y - t.y;
    if (dx * dx + dy * dy <= range * range && (!best || e.dist > best.dist)) best = e;
  }
  return best;
}

function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let u = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  u = Math.max(0, Math.min(1, u));
  return Math.hypot(px - (x1 + u * dx), py - (y1 + u * dy));
}

function fire(t, s, target) {
  const b = TOWERS[t.type];
  t.flash = 0.08;
  const mx = t.x + Math.cos(t.angle) * 16, my = t.y + Math.sin(t.angle) * 16;

  if (b.kind === 'bolt' || b.kind === 'splash') {
    G.projectiles.push({
      x: mx, y: my, target, tx: target.x, ty: target.y,
      speed: b.kind === 'bolt' ? 560 : 340, dmg: s.dmg, splash: s.splash,
      kind: b.kind, color: b.color, src: t, size: b.kind === 'bolt' ? 2.5 + t.tier * 0.15 : 4 + t.tier * 0.25,
    });
  } else if (b.kind === 'beam') {
    const ex = t.x + Math.cos(t.angle) * s.range, ey = t.y + Math.sin(t.angle) * s.range;
    for (const e of G.enemies) {
      if (!e.dead && distToSeg(e.x, e.y, mx, my, ex, ey) < e.d.size + 4) {
        damage(e, s.dmg, t);
        burst(e.x, e.y, b.color, 5, 90);
      }
    }
    G.beams.push({ x1: mx, y1: my, x2: ex, y2: ey, life: 0.18, max: 0.18, color: b.color, w: 2 + t.tier * 0.25 });
  } else if (b.kind === 'slow') {
    const apply = e => {
      damage(e, s.dmg, t);
      e.slowF = Math.max(e.slowF, s.slow);
      e.slowT = s.slowDur;
    };
    apply(target);
    if (t.tier >= 5) { // high-tier cryo chills nearby enemies too
      for (const e of G.enemies) if (e !== target && !e.dead && Math.hypot(e.x - target.x, e.y - target.y) < TILE * 0.9) apply(e);
      ring(target.x, target.y, b.color, TILE * 0.9, 0.3);
    }
    G.beams.push({ x1: mx, y1: my, x2: target.x, y2: target.y, life: 0.12, max: 0.12, color: b.color, w: 1.5 + t.tier * 0.15 });
  }
}

/* ---------------- Effects ---------------- */

function burst(x, y, color, n, spd) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = Math.random() * spd;
    const life = 0.3 + Math.random() * 0.5;
    G.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, color, size: 1 + Math.random() * 2.2 });
  }
}
const ring = (x, y, color, maxR, life) => G.rings.push({ x, y, maxR, life, max: life, color });
const floatText = (x, y, txt, color) => G.texts.push({ x, y, txt, color, life: 0.9, max: 0.9 });

/* ---------------- Update ---------------- */

function update(dt) {
  G.time += dt;

  // spawning
  if (G.waveActive) {
    if (G.spawnQueue.length) {
      G.spawnTimer -= dt;
      if (G.spawnTimer <= 0) {
        const s = G.spawnQueue.shift();
        spawnEnemy(s.type);
        G.spawnTimer = s.gap;
      }
    } else if (G.enemies.length === 0) {
      waveCleared();
      if (G.state !== 'play') return;
    }
  }

  // enemies
  const last = G.pts.length;
  for (const e of G.enemies) {
    if (e.slowT > 0) { e.slowT -= dt; if (e.slowT <= 0) e.slowF = 0; }
    e.hitFlash = Math.max(0, e.hitFlash - dt);
    let move = e.speed * (1 - e.slowF) * dt;
    while (move > 0 && e.wp < last) {
      const t = G.pts[e.wp];
      const dx = t.x - e.x, dy = t.y - e.y, dd = Math.hypot(dx, dy);
      if (dd <= move) { e.x = t.x; e.y = t.y; e.wp++; move -= dd; e.dist += dd; }
      else { e.x += dx / dd * move; e.y += dy / dd * move; e.dist += move; e.rot = Math.atan2(dy, dx); move = 0; }
    }
    if (e.wp >= last && !e.dead) {
      e.dead = true;
      G.lives = Math.max(0, G.lives - (e.type === 'boss' ? 5 : 1));
      G.shake = Math.max(G.shake, e.type === 'boss' ? 14 : 5);
      G.coreHit = 0.4;
      burst(e.x, e.y, '#ff2b4f', 20, 180);
    }
  }

  // towers
  for (const t of G.towers) {
    const s = towerStats(t);
    t.cd -= dt;
    t.flash = Math.max(0, t.flash - dt);
    const target = findTarget(t, s.range);
    if (target) {
      t.angle = Math.atan2(target.y - t.y, target.x - t.x);
      if (t.cd <= 0) { fire(t, s, target); t.cd = 1 / s.rate; }
    }
  }

  // projectiles
  for (const p of G.projectiles) {
    if (p.target && !p.target.dead) { p.tx = p.target.x; p.ty = p.target.y; }
    const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy), step = p.speed * dt;
    p.ang = Math.atan2(dy, dx);
    if (d <= step) {
      p.x = p.tx; p.y = p.ty; p.done = true;
      if (p.kind === 'splash') {
        for (const e of G.enemies) if (!e.dead && Math.hypot(e.x - p.x, e.y - p.y) < p.splash + e.d.size) damage(e, p.dmg, p.src);
        ring(p.x, p.y, p.color, p.splash, 0.35);
        burst(p.x, p.y, p.color, 14, 140);
        G.shake = Math.max(G.shake, 2);
      } else {
        if (p.target && !p.target.dead) damage(p.target, p.dmg, p.src);
        burst(p.x, p.y, p.color, 4, 80);
      }
    } else {
      p.x += dx / d * step;
      p.y += dy / d * step;
    }
  }

  // fx
  for (const p of G.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.94; p.vy *= 0.94; p.life -= dt; }
  for (const r of G.rings) r.life -= dt;
  for (const b of G.beams) b.life -= dt;
  for (const t of G.texts) { t.life -= dt; t.y -= 30 * dt; }
  if (G.banner) { G.banner.life -= dt; if (G.banner.life <= 0) G.banner = null; }
  G.shake = Math.max(0, G.shake - dt * 30);
  G.coreHit = Math.max(0, G.coreHit - dt);

  // cleanup
  G.enemies = G.enemies.filter(e => !e.dead);
  G.projectiles = G.projectiles.filter(p => !p.done);
  G.particles = G.particles.filter(p => p.life > 0);
  G.rings = G.rings.filter(r => r.life > 0);
  G.beams = G.beams.filter(b => b.life > 0);
  G.texts = G.texts.filter(t => t.life > 0);

  if (G.lives <= 0) gameOver();
}

/* ---------------- Rendering ---------------- */

function tracePath(c, pts) {
  c.beginPath();
  c.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i].x, pts[i].y);
}

function drawGrid(c) {
  const grad = c.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, W * 0.7);
  grad.addColorStop(0, '#0b1030');
  grad.addColorStop(1, '#03040c');
  c.fillStyle = grad;
  c.fillRect(0, 0, W, H);
  c.strokeStyle = 'rgba(0,240,255,0.07)';
  c.lineWidth = 1;
  c.beginPath();
  for (let x = 0; x <= W; x += TILE) { c.moveTo(x + 0.5, 0); c.lineTo(x + 0.5, H); }
  for (let y = 0; y <= H; y += TILE) { c.moveTo(0, y + 0.5); c.lineTo(W, y + 0.5); }
  c.stroke();
  c.fillStyle = 'rgba(0,240,255,0.25)';
  for (let x = 0; x <= W; x += TILE) for (let y = 0; y <= H; y += TILE) c.fillRect(x - 1, y - 1, 2, 2);
}

function renderBackground(pts) {
  const off = document.createElement('canvas');
  off.width = W; off.height = H;
  const g = off.getContext('2d');
  drawGrid(g);
  g.lineJoin = 'miter';
  g.lineCap = 'butt';
  // glow
  tracePath(g, pts);
  g.strokeStyle = 'rgba(0,240,255,0.18)';
  g.lineWidth = TILE + 8;
  g.shadowColor = '#00f0ff';
  g.shadowBlur = 25;
  g.stroke();
  g.shadowBlur = 0;
  // bright border
  tracePath(g, pts);
  g.strokeStyle = 'rgba(0,240,255,0.6)';
  g.lineWidth = TILE - 2;
  g.stroke();
  // dark lane
  tracePath(g, pts);
  g.strokeStyle = '#060a1a';
  g.lineWidth = TILE - 6;
  g.stroke();
  return off;
}

function poly(c, n, r, rot = 0) {
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const a = rot + i * Math.PI * 2 / n;
    i ? c.lineTo(Math.cos(a) * r, Math.sin(a) * r) : c.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  c.closePath();
}

function drawTowerShape(c, type, tier, angle, flash, time) {
  const b = TOWERS[type], col = b.color, dark = '#080c1f';
  c.save();
  // base
  c.shadowColor = col;
  c.shadowBlur = 6 + tier * 1.5;
  c.fillStyle = dark;
  c.strokeStyle = col;
  c.lineWidth = 2;
  poly(c, 8, 15, Math.PI / 8); c.fill(); c.stroke();
  c.shadowBlur = 0;
  c.globalAlpha = 0.3;
  poly(c, 8, 10, Math.PI / 8); c.stroke();
  c.globalAlpha = 1;
  // tier pips
  for (let i = 0; i < MAX_TIER; i++) {
    const a = -Math.PI / 2 + i * (Math.PI * 2 / MAX_TIER);
    c.fillStyle = i < tier ? col : 'rgba(255,255,255,0.08)';
    c.beginPath(); c.arc(Math.cos(a) * 18.5, Math.sin(a) * 18.5, 1.6, 0, Math.PI * 2); c.fill();
  }
  if (tier >= MAX_TIER) {
    c.strokeStyle = col;
    c.globalAlpha = 0.7;
    c.setLineDash([4, 6]);
    c.lineDashOffset = -time * 20;
    c.beginPath(); c.arc(0, 0, 22, 0, Math.PI * 2); c.stroke();
    c.setLineDash([]);
    c.globalAlpha = 1;
  }
  // turret
  c.rotate(angle);
  c.shadowColor = col;
  c.shadowBlur = 10;
  c.fillStyle = col;
  c.strokeStyle = col;
  c.lineWidth = 1.5;
  let muzzle = 16;
  switch (type) {
    case 'pulse':
      c.fillRect(4, -2.5, 12, 5);
      c.fillStyle = dark; c.beginPath(); c.arc(0, 0, 6.5, 0, Math.PI * 2); c.fill(); c.stroke();
      c.fillStyle = col; c.beginPath(); c.arc(0, 0, 2.5, 0, Math.PI * 2); c.fill();
      break;
    case 'rail':
      c.fillRect(0, -4, 19, 2.2); c.fillRect(0, 1.8, 19, 2.2);
      c.fillStyle = dark; c.fillRect(-7, -6, 12, 12); c.strokeRect(-7, -6, 12, 12);
      c.fillStyle = col; c.fillRect(-3, -1.5, 4, 3);
      muzzle = 19;
      break;
    case 'nova':
      c.fillRect(3, -4.5, 10, 9);
      c.fillStyle = dark; poly(c, 6, 8); c.fill(); c.stroke();
      c.fillStyle = col; poly(c, 6, 3.5); c.fill();
      muzzle = 13;
      break;
    case 'cryo':
      c.fillRect(4, -5, 11, 2); c.fillRect(4, 3, 11, 2);
      c.fillStyle = dark; poly(c, 4, 8); c.fill(); c.stroke();
      c.fillStyle = col; c.beginPath(); c.arc(0, 0, 2.5, 0, Math.PI * 2); c.fill();
      muzzle = 15;
      break;
  }
  if (flash > 0) {
    c.globalAlpha = flash / 0.08;
    c.fillStyle = '#fff';
    c.beginPath(); c.arc(muzzle, 0, 4, 0, Math.PI * 2); c.fill();
  }
  c.restore();
}

function shapePath(shape, s) {
  ctx.beginPath();
  switch (shape) {
    case 'diamond': ctx.moveTo(s, 0); ctx.lineTo(0, s * 0.7); ctx.lineTo(-s, 0); ctx.lineTo(0, -s * 0.7); ctx.closePath(); break;
    case 'tri': ctx.moveTo(s, 0); ctx.lineTo(-s * 0.8, s * 0.75); ctx.lineTo(-s * 0.35, 0); ctx.lineTo(-s * 0.8, -s * 0.75); ctx.closePath(); break;
    case 'square': ctx.rect(-s, -s, s * 2, s * 2); break;
    case 'hex': poly(ctx, 6, s); break;
    case 'oct': poly(ctx, 8, s, Math.PI / 8); break;
  }
}

function drawEnemy(e) {
  const d = e.d;
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.save();
  ctx.rotate(e.type === 'boss' ? G.time * 0.8 : e.type === 'shield' ? G.time * 1.5 : e.rot);
  ctx.shadowColor = d.color;
  ctx.shadowBlur = 12;
  ctx.lineWidth = 2;
  ctx.strokeStyle = d.color;
  ctx.fillStyle = e.hitFlash > 0 ? '#ffffff' : 'rgba(8,12,31,0.9)';
  shapePath(d.shape, d.size); ctx.fill(); ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 0.65;
  ctx.fillStyle = d.color;
  shapePath(d.shape, d.size * 0.42); ctx.fill();
  if (e.type === 'boss') {
    ctx.rotate(-G.time * 1.6);
    ctx.globalAlpha = 0.8;
    ctx.strokeStyle = '#ff8aa0';
    poly(ctx, 4, d.size * 0.7, Math.PI / 4); ctx.stroke();
  }
  ctx.restore();

  if (e.armor > 0 && (e.type === 'shield' || e.type === 'boss')) {
    ctx.strokeStyle = d.color;
    ctx.globalAlpha = 0.3 + 0.15 * Math.sin(G.time * 6);
    ctx.beginPath(); ctx.arc(0, 0, d.size + 5, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (e.slowF > 0) {
    ctx.strokeStyle = '#7dff6a';
    ctx.globalAlpha = 0.7;
    ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.arc(0, 0, d.size + 3, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }
  if (e.hp < e.maxHp) {
    const w = d.size * 2 + 8, ratio = Math.max(0, e.hp / e.maxHp);
    const y = -d.size - 9;
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(-w / 2, y, w, 3);
    ctx.fillStyle = ratio > 0.5 ? '#7dff6a' : ratio > 0.25 ? '#ffb300' : '#ff2b4f';
    ctx.fillRect(-w / 2, y, w * ratio, 3);
  }
  ctx.restore();
}

function drawPortalAndCore() {
  const s = G.pts[0], e = G.pts[G.pts.length - 1];
  const px = Math.max(10, Math.min(W - 10, s.x)), py = Math.max(10, Math.min(H - 10, s.y));
  // portal
  ctx.save();
  ctx.translate(px, py);
  ctx.strokeStyle = '#ff2bd6';
  ctx.shadowColor = '#ff2bd6';
  ctx.shadowBlur = 15;
  ctx.lineWidth = 2;
  for (let i = 0; i < 3; i++) {
    ctx.save();
    ctx.rotate(G.time * (i % 2 ? -1.5 : 1.5) + i);
    ctx.globalAlpha = 0.9 - i * 0.25;
    ctx.setLineDash([6, 6]);
    ctx.beginPath(); ctx.arc(0, 0, 8 + i * 6, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // core
  ctx.save();
  ctx.translate(e.x, e.y);
  const hit = G.coreHit > 0;
  const col = hit ? '#ff2b4f' : '#00f0ff';
  const pulse = 1 + Math.sin(G.time * 3) * 0.08;
  ctx.shadowColor = col;
  ctx.shadowBlur = 25;
  ctx.lineWidth = 2;
  ctx.strokeStyle = col;
  ctx.fillStyle = hit ? 'rgba(255,43,79,0.35)' : 'rgba(0,240,255,0.12)';
  ctx.save(); ctx.rotate(G.time * 0.5); poly(ctx, 6, 17 * pulse); ctx.fill(); ctx.stroke(); ctx.restore();
  ctx.save(); ctx.rotate(-G.time); ctx.strokeStyle = '#ff2bd6'; ctx.shadowColor = '#ff2bd6'; poly(ctx, 6, 10); ctx.stroke(); ctx.restore();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(0, 0, 3.5, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawRange(x, y, r, color) {
  ctx.save();
  ctx.fillStyle = color + '14';
  ctx.strokeStyle = color + 'aa';
  ctx.setLineDash([5, 5]);
  ctx.lineDashOffset = -G.time * 15;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.restore();
}

function render() {
  if (!G) { drawIdle(performance.now() / 1000); return; }

  ctx.save();
  if (G.shake > 0) ctx.translate((Math.random() - 0.5) * G.shake, (Math.random() - 0.5) * G.shake);
  ctx.drawImage(G.bg, 0, 0);

  // flowing data on the path
  ctx.save();
  tracePath(ctx, G.pts);
  ctx.strokeStyle = 'rgba(0,240,255,0.45)';
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 18]);
  ctx.lineDashOffset = -G.time * 60;
  ctx.stroke();
  ctx.restore();

  drawPortalAndCore();

  // placement ghost
  const h = G.hover;
  if (h && G.buildType && G.state === 'play') {
    const ok = canBuild(h.c, h.r);
    const b = TOWERS[G.buildType];
    const x = (h.c + 0.5) * TILE, y = (h.r + 0.5) * TILE;
    ctx.fillStyle = ok ? 'rgba(125,255,106,0.15)' : 'rgba(255,43,79,0.25)';
    ctx.strokeStyle = ok ? '#7dff6a' : '#ff2b4f';
    ctx.fillRect(h.c * TILE + 1, h.r * TILE + 1, TILE - 2, TILE - 2);
    ctx.strokeRect(h.c * TILE + 1.5, h.r * TILE + 1.5, TILE - 3, TILE - 3);
    if (ok) {
      drawRange(x, y, towerStats({ type: G.buildType, tier: 1 }).range, b.color);
      ctx.save(); ctx.globalAlpha = 0.6; ctx.translate(x, y);
      drawTowerShape(ctx, G.buildType, 1, -Math.PI / 2, 0, G.time);
      ctx.restore();
    }
  } else if (h && !G.buildType && towerAt(h.c, h.r)) {
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.strokeRect(h.c * TILE + 1.5, h.r * TILE + 1.5, TILE - 3, TILE - 3);
  }

  if (G.selected) drawRange(G.selected.x, G.selected.y, towerStats(G.selected).range, TOWERS[G.selected.type].color);

  for (const t of G.towers) {
    ctx.save();
    ctx.translate(t.x, t.y);
    drawTowerShape(ctx, t.type, t.tier, t.angle, t.flash, G.time);
    ctx.restore();
  }
  for (const e of G.enemies) drawEnemy(e);

  // additive glow layer
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of G.projectiles) {
    ctx.fillStyle = p.color;
    ctx.shadowColor = p.color;
    ctx.shadowBlur = 12;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = p.color;
    ctx.lineWidth = p.size;
    ctx.globalAlpha = 0.4;
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - Math.cos(p.ang) * 12, p.y - Math.sin(p.ang) * 12); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  for (const b of G.beams) {
    const a = b.life / b.max;
    ctx.shadowColor = b.color;
    ctx.shadowBlur = 15;
    ctx.strokeStyle = b.color;
    ctx.globalAlpha = a;
    ctx.lineWidth = b.w * 2;
    ctx.beginPath(); ctx.moveTo(b.x1, b.y1); ctx.lineTo(b.x2, b.y2); ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = b.w * 0.5;
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
  for (const r of G.rings) {
    const a = r.life / r.max;
    ctx.globalAlpha = a;
    ctx.strokeStyle = r.color;
    ctx.lineWidth = 2 + 3 * a;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.maxR * (1 - a * a), 0, Math.PI * 2); ctx.stroke();
  }
  for (const p of G.particles) {
    ctx.globalAlpha = p.life / p.max;
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }
  ctx.restore();

  // floating texts
  ctx.save();
  ctx.font = 'bold 12px Consolas, monospace';
  ctx.textAlign = 'center';
  for (const t of G.texts) {
    ctx.globalAlpha = Math.min(1, t.life / t.max * 2);
    ctx.fillStyle = t.color;
    ctx.shadowColor = t.color;
    ctx.shadowBlur = 6;
    ctx.fillText(t.txt, t.x, t.y);
  }
  ctx.restore();

  ctx.restore(); // shake

  // core damage vignette
  if (G.coreHit > 0) {
    ctx.fillStyle = `rgba(255,43,79,${G.coreHit * 0.35})`;
    ctx.fillRect(0, 0, W, H);
  }

  // banner
  if (G.banner) {
    const b = G.banner, t = b.max - b.life;
    const a = Math.min(1, t * 4, b.life * 2);
    const col = b.color || '#00f0ff';
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(3,4,12,0.6)';
    ctx.fillRect(0, H / 2 - 42, W, 76);
    ctx.fillStyle = col;
    ctx.fillRect(0, H / 2 - 42, W, 1);
    ctx.fillRect(0, H / 2 + 33, W, 1);
    ctx.textAlign = 'center';
    ctx.font = 'bold 30px Consolas, monospace';
    ctx.shadowColor = col;
    ctx.shadowBlur = 18;
    ctx.fillText(b.text, W / 2 + (Math.random() < 0.04 ? 4 : 0), H / 2);
    ctx.font = '13px Consolas, monospace';
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#cfe9ff';
    ctx.fillText(b.sub, W / 2, H / 2 + 22);
    ctx.restore();
  }

  if (G.paused && G.state === 'play') {
    ctx.fillStyle = 'rgba(3,4,12,0.55)';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = 'bold 40px Consolas, monospace';
    ctx.fillStyle = '#00f0ff';
    ctx.shadowColor = '#00f0ff';
    ctx.shadowBlur = 20;
    ctx.fillText('// PAUSED', W / 2, H / 2);
    ctx.restore();
  }
}

function drawIdle(t) {
  drawGrid(ctx);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 8; i++) {
    const row = (i * 5 + 2) % ROWS, dir = i % 2 ? -1 : 1;
    const x = ((t * (60 + i * 15) * dir + i * 200) % (W + 200) + W + 200) % (W + 200) - 100;
    const y = (row + 0.5) * TILE;
    const g = ctx.createLinearGradient(x - 80 * dir, y, x, y);
    const col = i % 3 === 0 ? '255,43,214' : '0,240,255';
    g.addColorStop(0, `rgba(${col},0)`);
    g.addColorStop(1, `rgba(${col},0.8)`);
    ctx.strokeStyle = g;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x - 80 * dir, y); ctx.lineTo(x, y); ctx.stroke();
  }
  ctx.restore();
}

/* ---------------- Building / selection ---------------- */

const towerAt = (c, r) => G.towers.find(t => t.c === c && t.r === r);
const canBuild = (c, r) => c >= 0 && c < COLS && r >= 0 && r < ROWS && !G.pathSet.has(c + ',' + r) && !towerAt(c, r);

function selectBuild(k) {
  if (!G || G.state !== 'play') return;
  G.buildType = G.buildType === k ? null : k;
  G.selected = null;
  refreshUI();
}

function tryBuild(c, r, keepMode) {
  const k = G.buildType, b = TOWERS[k];
  if (!canBuild(c, r)) return;
  const x = (c + 0.5) * TILE, y = (r + 0.5) * TILE;
  if (G.points < b.cost) { floatText(x, y, 'INSUFFICIENT POINTS', '#ff2b4f'); return; }
  G.points -= b.cost;
  const t = { id: nextId++, type: k, tier: 1, c, r, x, y, angle: -Math.PI / 2, cd: 0, flash: 0, spent: b.cost, kills: 0 };
  G.towers.push(t);
  ring(x, y, b.color, 30, 0.4);
  burst(x, y, b.color, 12, 100);
  if (!keepMode) { G.buildType = null; G.selected = t; }
  refreshUI();
}

function upgradeSelected() {
  const t = G && G.selected;
  if (!t || G.state !== 'play') return;
  const cost = upgradeCost(t);
  if (cost == null || G.points < cost) return;
  G.points -= cost;
  t.spent += cost;
  t.tier++;
  const col = TOWERS[t.type].color;
  ring(t.x, t.y, col, 45, 0.5);
  burst(t.x, t.y, col, 20, 130);
  floatText(t.x, t.y - 22, 'MK-' + MK[t.tier - 1], col);
  refreshUI();
}

function sellSelected() {
  const t = G && G.selected;
  if (!t || G.state !== 'play') return;
  const v = sellValue(t);
  G.points += v;
  G.towers = G.towers.filter(x => x !== t);
  G.selected = null;
  burst(t.x, t.y, '#ffe08a', 16, 120);
  floatText(t.x, t.y, '+' + v, '#ffe08a');
  refreshUI();
}

const togglePause = () => { if (G && G.state === 'play') { G.paused = !G.paused; refreshUI(); } };
const cycleSpeed = () => { if (G) { G.speed = G.speed >= 3 ? 1 : G.speed + 1; refreshUI(); } };

/* ---------------- End states & screens ---------------- */

function levelComplete() {
  G.state = 'won';
  const lvNum = G.level + 1;
  const stars = G.lives >= 18 ? 3 : G.lives >= 10 ? 2 : 1;
  save.unlocked = Math.max(save.unlocked, Math.min(LEVELS.length, lvNum + 1));
  save.best[lvNum] = Math.max(save.best[lvNum] || 0, G.score);
  save.stars[lvNum] = Math.max(save.stars[lvNum] || 0, stars);
  persist();
  const last = G.level === LEVELS.length - 1;
  showOverlay(`
    <h2 class="win">${last ? 'NETWORK SECURED' : 'SECTOR CLEARED'}</h2>
    <p class="sub">SECTOR ${pad(lvNum)} // ${G.def.name}</p>
    <div class="stars">${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}</div>
    <div class="stats">SCORE <b>${G.score}</b> &nbsp;·&nbsp; KILLS <b>${G.kills}</b> &nbsp;·&nbsp; CORE <b>${G.lives}/20</b>
      ${last ? '<br><br>All 10 sectors defended. You are the grid.' : ''}</div>
    <div class="btns">
      ${last ? '' : '<button data-action="next">NEXT SECTOR ▶</button>'}
      <button data-action="retry">REPLAY</button>
      <button data-action="menu">MENU</button>
    </div>`);
  refreshUI();
}

function gameOver() {
  G.state = 'lost';
  showOverlay(`
    <h2 class="lose">CORE BREACHED</h2>
    <p class="sub">SECTOR ${pad(G.level + 1)} // ${G.def.name} — WAVE ${G.wave}/${G.waves}</p>
    <div class="stats">SCORE <b>${G.score}</b> &nbsp;·&nbsp; KILLS <b>${G.kills}</b></div>
    <div class="btns">
      <button data-action="retry">RETRY</button>
      <button data-action="menu">MENU</button>
    </div>`);
  refreshUI();
}

function showMenu() {
  G = null;
  selSig = '';
  ['hudLevel', 'hudWave', 'hudLives', 'hudPoints', 'hudScore'].forEach(id => $(id).textContent = '--');
  $('selInfo').innerHTML = '<p class="muted">Select a sector to begin.</p>';
  document.querySelectorAll('.tbtn').forEach(el => el.classList.remove('active', 'poor'));
  $('btnWave').disabled = true;
  $('btnWave').textContent = 'LAUNCH WAVE [SPACE]';
  const lv = LEVELS.map((l, i) => {
    const n = i + 1, locked = n > save.unlocked, st = save.stars[n] || 0;
    return `<button class="lvl ${locked ? 'locked' : ''}" data-action="play" data-lvl="${i}" ${locked ? 'disabled' : ''}>
      <b>${locked ? '🔒' : pad(n)}</b><small>${l.name}</small>
      <em>${st ? '★'.repeat(st) + '☆'.repeat(3 - st) : ''}</em></button>`;
  }).join('');
  showOverlay(`
    <h1>NEON<span>GRID</span></h1>
    <p class="sub">CYBER DEFENSE PROTOCOL v0.1</p>
    <div class="levels">${lv}</div>
    <div class="help">
      Hostile programs travel the data lane toward your <b>CORE</b>. Deploy towers on empty grid tiles.<br>
      Destroying enemies earns <b>POINTS</b> — spend them to build and upgrade towers through <b>10 weapon tiers (MK-I → MK-X)</b>.<br>
      Clear every wave to unlock the next sector.
    </div>
    <button class="linkbtn" data-action="reset">reset progress</button>`);
}

function showOverlay(html) { const o = $('overlay'); o.innerHTML = html; o.classList.add('show'); }
function hideOverlay() { $('overlay').classList.remove('show'); }

/* ---------------- UI ---------------- */

function buildTowerButtons() {
  const list = $('towerList');
  list.innerHTML = '';
  TOWER_KEYS.forEach((k, i) => {
    const b = TOWERS[k];
    const el = document.createElement('button');
    el.className = 'tbtn';
    el.dataset.type = k;
    el.style.setProperty('--c', b.color);
    el.innerHTML = `<span class="key">${i + 1}</span><canvas width="36" height="36"></canvas>
      <div><b>${b.name}</b><small>${b.desc}</small></div><span class="cost">${b.cost}</span>`;
    el.addEventListener('click', () => selectBuild(k));
    list.appendChild(el);
    const ic = el.querySelector('canvas').getContext('2d');
    ic.translate(18, 18);
    ic.scale(0.8, 0.8);
    drawTowerShape(ic, k, 1, -Math.PI / 4, 0, 0);
  });
}

function refreshUI() {
  if (!G) return;
  $('hudLevel').textContent = pad(G.level + 1);
  $('hudWave').textContent = `${G.wave}/${G.waves}`;
  $('hudLives').textContent = G.lives;
  $('hudPoints').textContent = G.points;
  $('hudScore').textContent = G.score;
  document.querySelectorAll('.tbtn').forEach(el => {
    const k = el.dataset.type;
    el.classList.toggle('poor', G.points < TOWERS[k].cost);
    el.classList.toggle('active', G.buildType === k);
  });
  const wb = $('btnWave');
  wb.disabled = G.waveActive || G.state !== 'play';
  wb.textContent = G.waveActive ? `WAVE ${G.wave} IN PROGRESS` : `LAUNCH WAVE ${Math.min(G.wave + 1, G.waves)} [SPACE]`;
  $('btnSpeed').textContent = 'SPEED x' + G.speed;
  $('btnPause').textContent = G.paused ? 'RESUME' : 'PAUSE';
  renderSelInfo();
}

function renderSelInfo() {
  const box = $('selInfo'), t = G.selected;
  const sig = t ? [t.id, t.tier, t.kills, G.points >= (upgradeCost(t) ?? Infinity)].join(':') : 'none:' + (G.buildType || '');
  if (sig === selSig) return;
  selSig = sig;

  if (!t) {
    if (G.buildType) {
      const b = TOWERS[G.buildType], s = towerStats({ type: G.buildType, tier: 1 });
      box.innerHTML = `<div class="sel-title" style="--c:${b.color}">${b.name} <span>MK-I · ${b.cost} PTS</span></div>
        <p class="muted" style="margin-top:6px">${b.desc}.<br>DMG ${s.dmg.toFixed(0)} · RANGE ${(s.range / TILE).toFixed(1)} · RATE ${s.rate.toFixed(2)}/s<br><br>
        Click an empty tile to deploy.<br>Right-click / ESC to cancel.</p>`;
    } else {
      box.innerHTML = '<p class="muted">Select a tower on the grid to view stats and upgrades.</p>';
    }
    return;
  }

  const b = TOWERS[t.type], s = towerStats(t), cost = upgradeCost(t);
  const n = cost != null ? towerStats({ type: t.type, tier: t.tier + 1 }) : null;
  const row = (label, cur, next, fmt) =>
    `<div class="srow"><span>${label}</span><b>${fmt(cur)}</b>${n ? `<i>→ ${fmt(next)}</i>` : ''}</div>`;
  box.innerHTML = `
    <div class="sel-title" style="--c:${b.color}">${b.name} <span>MK-${MK[t.tier - 1]}</span></div>
    <div class="tierbar" style="--cyan:${b.color}">${Array.from({ length: MAX_TIER }, (_, i) => `<i class="${i < t.tier ? 'on' : ''}"></i>`).join('')}</div>
    ${row('DAMAGE', s.dmg, n && n.dmg, v => v.toFixed(1))}
    ${row('RANGE', s.range / TILE, n && n.range / TILE, v => v.toFixed(2))}
    ${row('FIRE RATE', s.rate, n && n.rate, v => v.toFixed(2) + '/s')}
    ${b.slow ? row('SLOW', s.slow, n && n.slow, v => Math.round(v * 100) + '%') : ''}
    ${b.splash ? row('BLAST', s.splash / TILE, n && n.splash / TILE, v => v.toFixed(2)) : ''}
    <div class="srow"><span>KILLS</span><b>${t.kills}</b></div>
    <button class="act up" data-act="up" ${cost == null || G.points < cost ? 'disabled' : ''}>
      <span>${cost == null ? 'MAX TIER REACHED' : `UPGRADE → MK-${MK[t.tier]}`}</span><span>${cost == null ? '' : cost + ' <kbd>U</kbd>'}</span></button>
    <button class="act sell" data-act="sell"><span>SELL</span><span>+${sellValue(t)} <kbd>S</kbd></span></button>`;
}

/* ---------------- Input ---------------- */

function cellFromEvent(e) {
  const r = canvas.getBoundingClientRect();
  const x = (e.clientX - r.left) * W / r.width, y = (e.clientY - r.top) * H / r.height;
  return { c: Math.floor(x / TILE), r: Math.floor(y / TILE) };
}

canvas.addEventListener('mousemove', e => { if (G) G.hover = cellFromEvent(e); });
canvas.addEventListener('mouseleave', () => { if (G) G.hover = null; });
canvas.addEventListener('click', e => {
  if (!G || G.state !== 'play') return;
  const { c, r } = cellFromEvent(e);
  const t = towerAt(c, r);
  if (t) { G.buildType = null; G.selected = t; }
  else if (G.buildType) tryBuild(c, r, e.shiftKey);
  else G.selected = null;
  refreshUI();
});
canvas.addEventListener('contextmenu', e => {
  e.preventDefault();
  if (G) { G.buildType = null; G.selected = null; refreshUI(); }
});

$('selInfo').addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || !G) return;
  if (el.dataset.act === 'up') upgradeSelected();
  if (el.dataset.act === 'sell') sellSelected();
});

$('btnWave').addEventListener('click', launchWave);
$('btnSpeed').addEventListener('click', cycleSpeed);
$('btnPause').addEventListener('click', togglePause);
$('btnMenu').addEventListener('click', () => {
  if (!G || G.state !== 'play' || confirm('Abort this sector and return to menu?')) showMenu();
});

$('overlay').addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  if (a === 'play') startLevel(+el.dataset.lvl);
  else if (a === 'menu') showMenu();
  else if (a === 'retry') startLevel(G.level);
  else if (a === 'next') startLevel(G.level + 1);
  else if (a === 'reset' && confirm('Reset all progress?')) {
    save = { unlocked: 1, best: {}, stars: {} };
    persist();
    showMenu();
  }
});

// keep keyboard shortcuts from re-triggering focused buttons
document.addEventListener('mouseup', () => { if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur(); });

window.addEventListener('keydown', e => {
  if (!G || G.state !== 'play') return;
  const k = e.key.toLowerCase();
  if (k >= '1' && k <= String(TOWER_KEYS.length)) selectBuild(TOWER_KEYS[+k - 1]);
  else if (k === ' ') { e.preventDefault(); launchWave(); }
  else if (k === 'u') upgradeSelected();
  else if (k === 's') sellSelected();
  else if (k === 'p') togglePause();
  else if (k === 'f') cycleSpeed();
  else if (k === 'escape') { G.buildType = null; G.selected = null; }
  refreshUI();
});

/* ---------------- Main loop ---------------- */

let lastT = performance.now(), uiT = 0;
function loop(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  if (G && G.state === 'play' && !G.paused) {
    for (let i = 0; i < G.speed && G.state === 'play'; i++) update(dt);
  }
  render();
  uiT += dt;
  if (uiT > 0.1) { uiT = 0; refreshUI(); }
  requestAnimationFrame(loop);
}

buildTowerButtons();
showMenu();
requestAnimationFrame(loop);
