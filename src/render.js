/* =====================================================================
   RENDER helpers: characters, level art, particles. World units are
   metres with y up; callers set up the canvas transform.
   ===================================================================== */
const TAU = Math.PI * 2;
const PAL = {
  paper: '#f6f0e1', grid: 'rgba(64,104,168,0.10)', grid5: 'rgba(64,104,168,0.2)', ink: '#2c2833',
  solid: '#d3bd98', solidHi: '#e6d6b6', shadow: 'rgba(44,40,51,0.16)',
  spike: '#e2553f', gate: '#f3c24f', lift: '#8cbde9', block: '#dc9f57', key: '#f6c431',
  door: '#7d64aa', plateOff: '#f0902f', plateOn: '#36b36a',
};
const COLORS = ['#e8453c', '#f28c28', '#e2b200', '#3aa85a', '#16a297', '#2f7de1', '#4a4fd6', '#8d4fd6', '#e8559a', '#8b5a3c', '#2c2833', '#7c8796'];

function hexRgb(hex) {
  let h = String(hex || '#888').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16) || 0;
  return [n >> 16 & 255, n >> 8 & 255, n & 255];
}
function tint(hex, k) { const c = hexRgb(hex); return 'rgb(' + c.map((v) => Math.round(v + (255 - v) * k)).join(',') + ')'; }
function shade(hex, k) { const c = hexRgb(hex); return 'rgb(' + c.map((v) => Math.round(v * (1 - k))).join(',') + ')'; }
function safeColor(c) { return /^#[0-9a-fA-F]{6}$/.test(String(c)) ? c : '#2f7de1'; }
function hash2(x, y) { const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return h - Math.floor(h); }

// jittered outline (hand-drawn look), deterministic from the coordinates
function wobbly(points, amp, step) {
  const out = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / (step || 0.7)));
    for (let k = 0; k < n; k++) {
      const t = k / n, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
      const j = k === 0 ? 0.35 : 1;
      out.push([x + (hash2(x, y) - 0.5) * amp * j, y + (hash2(y + 3.1, x) - 0.5) * amp * j]);
    }
  }
  return out;
}
const rectPts = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
function pathPts(ctx, pts, close) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  if (close) ctx.closePath();
}
function bodyPath(ctx, body) {
  if (body.t === 'c') { ctx.beginPath(); ctx.arc(0, 0, body.r, 0, TAU); } else pathPts(ctx, body.v, true);
}

/* ---------- characters ---------- */
function drawChar(ctx, ch, color, o) {
  o = o || {};
  color = safeColor(color);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const s0 = ch.strokes[0];
  if (s0 && s0.length > 2) pathPts(ctx, s0, true); else bodyPath(ctx, ch.body);
  ctx.fillStyle = tint(color, 0.8); ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 0.085; ctx.stroke();
  ctx.lineWidth = 0.065;
  for (let i = 1; i < ch.strokes.length; i++) { const s = ch.strokes[i]; if (s.length >= 2) { pathPts(ctx, s, false); ctx.stroke(); } }
  if (o.eyes) drawEyes(ctx, ch.eyes, o.look || 0, o.blink || 0);
  if (o.hitbox) {
    ctx.setLineDash([0.07, 0.07]); bodyPath(ctx, ch.body);
    ctx.strokeStyle = 'rgba(44,40,51,0.45)'; ctx.lineWidth = 0.025; ctx.stroke(); ctx.setLineDash([]);
  }
}
function drawEyes(ctx, e, look, blink) {
  const ry = 0.078 * (1 - blink * 0.85), rx = 0.052;
  for (const sx of [-1, 1]) {
    const x = e.x + sx * e.dx + look * 0.035, y = e.y;
    ctx.beginPath(); ctx.ellipse(x, y, rx, Math.max(0.012, ry), 0, 0, TAU);
    ctx.fillStyle = PAL.ink; ctx.fill();
    if (blink < 0.5) { ctx.beginPath(); ctx.arc(x + 0.014 + look * 0.012, y + 0.03, 0.018, 0, TAU); ctx.fillStyle = '#fff'; ctx.fill(); }
  }
}

/* ---------- text in a y-up world ---------- */
const FONT = '"Patrick Hand", "Comic Neue", "Chalkboard SE", "Comic Sans MS", system-ui, sans-serif';
function worldText(ctx, ppm, str, x, y, size, color, o) {
  if (!str) return;
  o = o || {};
  ctx.save();
  ctx.translate(x, y); ctx.scale(1 / ppm, -1 / ppm);
  if (o.rot) ctx.rotate(o.rot);
  ctx.font = (o.weight || '') + ' ' + Math.max(1, size * ppm).toFixed(1) + 'px ' + FONT;
  ctx.textAlign = o.align || 'center'; ctx.textBaseline = 'middle';
  if (o.outline) { ctx.lineWidth = Math.max(2, size * ppm * 0.22); ctx.strokeStyle = o.outline; ctx.lineJoin = 'round'; ctx.strokeText(str, 0, 0); }
  ctx.fillStyle = color; ctx.globalAlpha *= o.alpha == null ? 1 : o.alpha;
  ctx.fillText(str, 0, 0);
  ctx.restore();
}

/* ---------- level art ---------- */
class LevelArt {
  constructor(def) {
    this.solids = def.solids.map((r) => wobbly(rectPts(r[0], r[1], r[2], r[3]), 0.07, 0.8));
    this.polys = def.polys.map((p) => wobbly(p, 0.07, 0.8));
  }
}
function drawGrid(ctx, ppm, x0, x1, y0, y1) {
  ctx.lineWidth = 1 / ppm;
  for (let x = Math.floor(x0); x <= x1; x++) {
    ctx.strokeStyle = x % 5 === 0 ? PAL.grid5 : PAL.grid;
    ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke();
  }
  for (let y = Math.floor(y0); y <= y1; y++) {
    ctx.strokeStyle = y % 5 === 0 ? PAL.grid5 : PAL.grid;
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
  }
}
function drawSolids(ctx, art) {
  ctx.lineJoin = 'round';
  const all = art.solids.concat(art.polys);
  ctx.fillStyle = PAL.shadow;
  for (const p of all) { ctx.save(); ctx.translate(0.12, -0.12); pathPts(ctx, p, true); ctx.fill(); ctx.restore(); }
  for (const p of all) {
    pathPts(ctx, p, true);
    ctx.fillStyle = PAL.solid; ctx.fill();
    ctx.strokeStyle = PAL.ink; ctx.lineWidth = 0.075; ctx.stroke();
  }
}
function drawSpikes(ctx, spikes) {
  ctx.lineJoin = 'round';
  for (const s of spikes) {
    const n = Math.max(1, Math.round(s[2] / 0.5)), w = s[2] / n;
    ctx.beginPath();
    for (let i = 0; i < n; i++) { const x = s[0] + i * w; ctx.moveTo(x, s[1]); ctx.lineTo(x + w / 2, s[1] + 0.48); ctx.lineTo(x + w, s[1]); }
    ctx.fillStyle = PAL.spike; ctx.fill(); ctx.strokeStyle = PAL.ink; ctx.lineWidth = 0.06; ctx.stroke();
  }
}
function drawDots(ctx, cx, y, req, cnt, col) {
  const n = Math.min(req, 8), sp = 0.27;
  for (let i = 0; i < n; i++) {
    const x = cx + (i - (n - 1) / 2) * sp;
    ctx.beginPath(); ctx.arc(x, y, 0.095, 0, TAU);
    ctx.fillStyle = i < cnt ? col : '#fff'; ctx.fill();
    ctx.strokeStyle = PAL.ink; ctx.lineWidth = 0.04; ctx.stroke();
  }
}
function drawPlates(ctx, plates) {
  for (const p of plates) {
    ctx.fillStyle = PAL.ink; ctx.fillRect(p.x, p.y, p.w, 0.1);
    const hgt = p.on ? 0.06 : 0.17;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(p.x + 0.14, p.y + 0.08, p.w - 0.28, hgt, 0.05) : ctx.rect(p.x + 0.14, p.y + 0.08, p.w - 0.28, hgt);
    ctx.fillStyle = p.on ? PAL.plateOn : PAL.plateOff; ctx.fill();
    ctx.strokeStyle = PAL.ink; ctx.lineWidth = 0.05; ctx.stroke();
    drawDots(ctx, p.x + p.w / 2, p.y + 0.62, p.reqNow || p.req, p.on && p.latched ? 99 : p.cnt, p.on ? PAL.plateOn : PAL.plateOff);
  }
}
function drawGates(ctx, gates) {
  for (const g of gates) {
    const x = g.x + g.ox, y = g.y + g.oy;
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, g.w, g.h); ctx.fillStyle = PAL.gate; ctx.fill();
    ctx.clip();
    ctx.strokeStyle = 'rgba(44,40,51,0.55)'; ctx.lineWidth = 0.16;
    for (let k = -g.h; k < g.w + g.h; k += 0.55) { ctx.beginPath(); ctx.moveTo(x + k, y); ctx.lineTo(x + k + g.h, y + g.h); ctx.stroke(); }
    ctx.restore();
    ctx.strokeStyle = PAL.ink; ctx.lineWidth = 0.07; ctx.strokeRect(x, y, g.w, g.h);
  }
}
function drawLifts(ctx, ppm, lifts) {
  for (const l of lifts) {
    ctx.beginPath(); ctx.rect(l.px, l.py, l.w, l.h); ctx.fillStyle = PAL.lift; ctx.fill();
    ctx.strokeStyle = PAL.ink; ctx.lineWidth = 0.07; ctx.stroke();
    ctx.strokeStyle = 'rgba(44,40,51,0.35)'; ctx.lineWidth = 0.05;
    for (let x = l.px + 0.4; x < l.px + l.w - 0.2; x += 0.5) { ctx.beginPath(); ctx.moveTo(x, l.py + 0.1); ctx.lineTo(x + 0.2, l.py + l.h - 0.1); ctx.stroke(); }
    if (!l.loop) {
      const cx = l.px + l.w / 2, y = l.py - 0.45;
      drawDots(ctx, cx, y, l.reqNow || l.req, l.cnt, '#2f7de1');
    }
  }
}
function drawBlocks(ctx, blocks) {
  for (const b of blocks) {
    const x = b.px, y = b.py;
    ctx.beginPath(); ctx.rect(x, y, b.w, b.h); ctx.fillStyle = PAL.block; ctx.fill();
    ctx.strokeStyle = 'rgba(44,40,51,0.4)'; ctx.lineWidth = 0.05;
    for (let k = 0.5; k < b.h; k += 0.5) { ctx.beginPath(); ctx.moveTo(x, y + k); ctx.lineTo(x + b.w, y + k); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + b.w, y + b.h); ctx.moveTo(x + b.w, y); ctx.lineTo(x, y + b.h); ctx.stroke();
    ctx.strokeStyle = PAL.ink; ctx.lineWidth = 0.08; ctx.strokeRect(x, y, b.w, b.h);
    ctx.fillStyle = 'rgba(246,240,225,0.9)';
    const n = Math.min(b.reqNow || b.req, 8);
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x + b.w / 2 - n * 0.135 - 0.12, y + b.h / 2 - 0.2, n * 0.27 + 0.24, 0.4, 0.1) : ctx.rect(x + b.w / 2 - n * 0.135 - 0.12, y + b.h / 2 - 0.2, n * 0.27 + 0.24, 0.4);
    ctx.fill();
    drawDots(ctx, x + b.w / 2, y + b.h / 2, b.reqNow || b.req, b.push, '#e8453c');
  }
}
function drawKey(ctx, x, y, rot) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot || 0);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.arc(-0.22, 0, 0.2, 0, TAU);
  ctx.moveTo(-0.04, 0.055); ctx.lineTo(0.42, 0.055); ctx.lineTo(0.42, -0.2); ctx.lineTo(0.32, -0.2); ctx.lineTo(0.32, -0.055);
  ctx.lineTo(0.22, -0.055); ctx.lineTo(0.22, -0.16); ctx.lineTo(0.12, -0.16); ctx.lineTo(0.12, -0.055); ctx.lineTo(-0.04, -0.055);
  ctx.fillStyle = PAL.key; ctx.fill();
  ctx.strokeStyle = PAL.ink; ctx.lineWidth = 0.055; ctx.stroke();
  ctx.beginPath(); ctx.arc(-0.22, 0, 0.075, 0, TAU); ctx.fillStyle = PAL.paper; ctx.fill(); ctx.stroke();
  ctx.restore();
}
function drawDoor(ctx, ppm, d, inside, total, t) {
  const x = d.x - 0.7, y = d.y, w = 1.4, h = 2.0;
  ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + h - 0.7); ctx.arc(x + w / 2, y + h - 0.7, w / 2, Math.PI, 0, true); ctx.lineTo(x + w, y); ctx.closePath();
  ctx.fillStyle = d.open ? '#fff1b8' : PAL.door; ctx.fill();
  ctx.strokeStyle = PAL.ink; ctx.lineWidth = 0.09; ctx.stroke();
  if (d.open) {
    ctx.save(); ctx.translate(d.x, y + 1.0); ctx.rotate(t * 0.6);
    ctx.strokeStyle = 'rgba(246,196,49,0.9)'; ctx.lineWidth = 0.06; ctx.lineCap = 'round';
    for (let i = 0; i < 8; i++) { const a = i * TAU / 8; ctx.beginPath(); ctx.moveTo(Math.cos(a) * 0.18, Math.sin(a) * 0.18); ctx.lineTo(Math.cos(a) * 0.38, Math.sin(a) * 0.38); ctx.stroke(); }
    ctx.restore();
    worldText(ctx, ppm, inside + ' / ' + total, d.x, y + h + 0.45, 0.42, PAL.ink, { outline: PAL.paper });
  } else {
    ctx.fillStyle = PAL.ink;
    ctx.beginPath(); ctx.arc(d.x, y + 1.0, 0.12, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.moveTo(d.x - 0.07, y + 1.0); ctx.lineTo(d.x + 0.07, y + 1.0); ctx.lineTo(d.x + 0.1, y + 0.7); ctx.lineTo(d.x - 0.1, y + 0.7); ctx.fill();
  }
}

function drawCargo(ctx, x, y, a, w, h) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(a);
  ctx.beginPath(); ctx.rect(-w / 2, -h / 2, w, h); ctx.fillStyle = '#c98f4e'; ctx.fill();
  ctx.fillStyle = 'rgba(246,240,225,0.75)'; ctx.fillRect(-0.08, -h / 2, 0.16, h); ctx.fillRect(-w / 2, -0.07, w, 0.14);
  ctx.strokeStyle = PAL.ink; ctx.lineWidth = 0.07; ctx.strokeRect(-w / 2, -h / 2, w, h);
  // a little heart sticker: handle with care
  ctx.fillStyle = '#e8453c'; ctx.beginPath(); const hx = w * 0.27, hy = -h * 0.22, r = 0.07;
  ctx.arc(hx - r, hy + r * 0.5, r, 0, TAU); ctx.arc(hx + r, hy + r * 0.5, r, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.moveTo(hx - 2 * r, hy + r * 0.4); ctx.lineTo(hx, hy - 1.9 * r); ctx.lineTo(hx + 2 * r, hy + r * 0.4); ctx.fill();
  ctx.restore();
}
function drawGoal(ctx, ppm, g, done, t) {
  ctx.save();
  ctx.fillStyle = done ? 'rgba(54,179,106,0.16)' : 'rgba(246,196,49,0.14)'; ctx.fillRect(g.x, g.y, g.w, g.h);
  ctx.setLineDash([0.25, 0.18]); ctx.lineWidth = 0.06; ctx.strokeStyle = done ? PAL.plateOn : '#d39b16';
  ctx.strokeRect(g.x, g.y, g.w, g.h); ctx.setLineDash([]);
  const fx = g.x + g.w - 0.3, fy = g.y + g.h;
  ctx.strokeStyle = PAL.ink; ctx.lineWidth = 0.06; ctx.beginPath(); ctx.moveTo(fx, g.y); ctx.lineTo(fx, fy + 0.6); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(fx, fy + 0.6); ctx.lineTo(fx - 0.7, fy + 0.42 + Math.sin(t * 4) * 0.05); ctx.lineTo(fx, fy + 0.22); ctx.closePath();
  ctx.fillStyle = done ? PAL.plateOn : '#e8453c'; ctx.fill(); ctx.stroke();
  if (done) worldText(ctx, ppm, 'Delivered!', g.x + g.w / 2, g.y + g.h / 2, 0.5, '#1f7a46', { outline: PAL.paper });
  ctx.restore();
}
// glue: an axle for wheels (with a dollop of glue when braking), a blob for everything else
function drawGlue(ctx, x, y, wheel, locked, t) {
  if (!wheel || locked) {
    ctx.beginPath();
    for (let i = 0; i <= 10; i++) { const a = i / 10 * TAU, r = 0.15 + 0.035 * Math.sin(a * 3 + 1); i ? ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r) : ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
    ctx.closePath(); ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.fill(); ctx.strokeStyle = PAL.ink; ctx.lineWidth = 0.035; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(x + 0.07, y - 0.17, 0.035, 0.06, 0, 0, TAU); ctx.fill(); ctx.stroke();
  }
  if (wheel) {
    ctx.beginPath(); ctx.arc(x, y, 0.085, 0, TAU); ctx.fillStyle = PAL.ink; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, 0.03, 0, TAU); ctx.fillStyle = '#fff'; ctx.fill();
  }
}

/* ---------- particles ---------- */
class Particles {
  constructor() { this.list = []; }
  puff(x, y, n, color, spread) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, s = (0.5 + Math.random()) * (spread || 2);
      this.list.push({ x, y, vx: Math.cos(a) * s, vy: Math.abs(Math.sin(a)) * s * 0.6, life: 0, max: 0.35 + Math.random() * 0.3, r: 0.08 + Math.random() * 0.1, color: color || '#fff', g: 0 });
    }
  }
  confetti(x, y, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.PI / 2 + (Math.random() - 0.5) * 2.2, s = 6 + Math.random() * 7;
      this.list.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0, max: 1.6 + Math.random(), r: 0.09, color: COLORS[i % COLORS.length], g: 14, rect: true, rot: Math.random() * 6 });
    }
  }
  update(dt) {
    for (const p of this.list) { p.life += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy -= p.g * dt; p.vx *= 1 - dt * 1.5; if (p.rot != null) p.rot += dt * 8; }
    this.list = this.list.filter((p) => p.life < p.max);
  }
  draw(ctx) {
    for (const p of this.list) {
      const k = 1 - p.life / p.max;
      ctx.globalAlpha = Math.max(0, k);
      if (p.rect) { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.color; ctx.fillRect(-p.r, -p.r * 0.6, p.r * 2, p.r * 1.2); ctx.restore(); }
      else {
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (0.6 + 0.6 * (1 - k)), 0, TAU);
        ctx.fillStyle = p.color; ctx.fill(); ctx.strokeStyle = 'rgba(44,40,51,0.5)'; ctx.lineWidth = 0.03; ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }
}

/* ---------- quick shapes for the editor (hand-drawn looking strokes, 0..1 box) ---------- */
function quickShape(kind) {
  const pts = [], R = () => (Math.random() - 0.5) * 0.012;
  const push = (x, y) => pts.push([x + R(), y + R()]);
  const poly = (v, n) => { for (let i = 0; i <= n; i++) { const t = i / n * v.length, k = Math.floor(t) % v.length, f = t - Math.floor(t); const a = v[k], b = v[(k + 1) % v.length]; push(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f); } };
  if (kind === 'circle') for (let i = 0; i <= 72; i++) { const a = i / 72 * TAU; push(0.5 + 0.33 * Math.cos(a), 0.5 + 0.33 * Math.sin(a)); }
  else if (kind === 'square') poly([[0.2, 0.2], [0.8, 0.21], [0.79, 0.8], [0.21, 0.79]], 96);
  else if (kind === 'triangle') poly([[0.5, 0.14], [0.86, 0.8], [0.14, 0.8]], 90);
  else if (kind === 'star') { const v = []; for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.16 : 0.38, a = -Math.PI / 2 + i * Math.PI / 5; v.push([0.5 + r * Math.cos(a), 0.52 + r * Math.sin(a)]); } poly(v, 120); }
  else { // a little ghost: round top, wavy bottom
    const v = [];
    for (let i = 0; i <= 20; i++) { const a = Math.PI + i / 20 * Math.PI; v.push([0.5 + 0.31 * Math.cos(a), 0.45 + 0.31 * Math.sin(a)]); }
    v.push([0.81, 0.8]); for (let i = 1; i < 6; i++) v.push([0.81 - i * 0.124, 0.8 - (i % 2) * 0.08]); v.push([0.19, 0.8]);
    poly(v, 110);
  }
  return pts;
}
