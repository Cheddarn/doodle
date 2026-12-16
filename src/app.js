/* =====================================================================
   APP: audio, input, editor, game loop, HUD.
   ===================================================================== */
const Core = makeCore(planck);
const LEVELS = makeLevels();
const CFG = window.DOODLE_CONFIG || {};
const FB = CFG.firebase || null;
const ONLINE = !!(FB && FB.apiKey && FB.databaseURL && !/PASTE|YOUR_/i.test(FB.apiKey + FB.databaseURL));
const V = Core.V, clamp = Core.clamp, STEP = Core.STEP;
const INTERP_MS = 150, SEND_MS = 100, OBJ_MS = 150, VIEW_MIN = 15, VIEW_MAX = 27; // 10 updates/s keeps Firebase downloads low
const NAMES = ['Blob', 'Pip', 'Mochi', 'Zig', 'Noodle', 'Bean', 'Tofu', 'Bop', 'Kiwi', 'Dot', 'Wiggle', 'Pebble', 'Squish', 'Nugget', 'Sprout', 'Biscuit'];
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('doodlepark.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('doodlepark.' + k, JSON.stringify(v)); } catch (e) {} },
};
const r2 = (v) => Math.round(v * 100) / 100;
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const isTouch = () => matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

/* ---------------- profile ---------------- */
function charFromRaw(raw) { return Core.analyze(raw.map((s) => s.map((q) => [q[0] * 400, q[1] * 400])), 40); }
function loadMe() {
  const p = store.get('me', null);
  if (!p || !Array.isArray(p.raw) || !p.raw.length) return null;
  const ch = charFromRaw(p.raw);
  if (ch.error) return null;
  return { name: String(p.name || 'Doodle').slice(0, 12), color: safeColor(p.color), eyes: p.eyes !== false, raw: p.raw, ch };
}
let me = loadMe();
function netProfile() { return Object.assign({ n: me.name, c: me.color, e: me.eyes ? 1 : 0 }, Core.encodeChar(me.ch)); }

/* ---------------- sound ---------------- */
const Sfx = {
  ctx: null, on: store.get('sound', true),
  init() {
    if (!this.ctx) { try { const AC = window.AudioContext || window.webkitAudioContext; this.ctx = new AC(); } catch (e) { this.ctx = null; } }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  },
  tone(f, d, type, vol, slide, delay) {
    if (!this.on || !this.ctx || this.ctx.state !== 'running') return;
    const c = this.ctx, t = c.currentTime + (delay || 0), o = c.createOscillator(), g = c.createGain();
    o.type = type || 'square'; o.frequency.setValueAtTime(f, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, f + slide), t + d);
    g.gain.setValueAtTime(vol || 0.05, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + d + 0.03);
  },
  jump() { this.tone(400, 0.14, 'square', 0.035, 360); },
  hop() { this.tone(290, 0.09, 'triangle', 0.06, 170); },
  land(k) { this.tone(130, 0.07, 'triangle', 0.05 * (k || 0.5)); },
  key() { [660, 880, 1320].forEach((f, i) => this.tone(f, 0.12, 'square', 0.035, 0, i * 0.07)); },
  door() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.16, 'triangle', 0.07, 0, i * 0.08)); },
  enter() { this.tone(720, 0.13, 'sine', 0.07, -320); },
  die() { this.tone(480, 0.35, 'sawtooth', 0.03, -400); },
  clear() { [523, 659, 784, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.18, 'square', 0.04, 0, i * 0.1)); },
  blip() { this.tone(880, 0.07, 'sine', 0.05); },
  glue() { this.tone(170, 0.13, 'sawtooth', 0.03, 140); this.tone(330, 0.08, 'sine', 0.05, -120, 0.06); },
  unglue() { this.tone(560, 0.1, 'sine', 0.05, -280); },
  press() { this.tone(240, 0.07, 'square', 0.03, 80); },
};

/* ---------------- input ---------------- */
const Input = {
  key: { l: 0, r: 0, j: 0, d: 0, g: 0 }, touch: { l: 0, r: 0, j: 0, d: 0, g: 0 }, pad: { l: 0, r: 0, j: 0, d: 0, g: 0 },
  q: { jump: false, down: false, gd: false, gu: false }, enabled: true,
  dir() { if (!this.enabled) return 0; const l = this.key.l || this.touch.l || this.pad.l, r = this.key.r || this.touch.r || this.pad.r; return (r ? 1 : 0) - (l ? 1 : 0); },
  jumpHeld() { return this.enabled && !!(this.key.j || this.touch.j || this.pad.j); },
  take(n) { const v = this.q[n] && this.enabled; this.q[n] = false; return v; },
  reset() { this.key = { l: 0, r: 0, j: 0, d: 0, g: 0 }; this.touch = { l: 0, r: 0, j: 0, d: 0, g: 0 }; this.q = { jump: false, down: false, gd: false, gu: false }; this.glueCancel = true; tmap.clear(); paintTouch(); },
  pollPad() {
    const gps = navigator.getGamepads ? navigator.getGamepads() : [];
    let gp = null; for (const g of gps) if (g) { gp = g; break; }
    if (!gp) return;
    const b = (i) => !!(gp.buttons[i] && gp.buttons[i].pressed), ax = gp.axes[0] || 0, ay = gp.axes[1] || 0;
    const n = { l: ax < -0.4 || b(14), r: ax > 0.4 || b(15), j: b(0) || b(1), d: ay > 0.6 || b(13), g: b(2) || b(3) };
    if (n.j && !this.pad.j) this.q.jump = true;
    if (n.d && !this.pad.d) this.q.down = true;
    if (n.g && !this.pad.g) this.q.gd = true;
    if (!n.g && this.pad.g) this.q.gu = true;
    if (b(9) && !this.pad.start && game.running) game.openMenu();
    this.pad = n; this.pad.start = b(9);
  },
};
const KEYMAP = { ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r', ArrowUp: 'j', KeyW: 'j', Space: 'j', KeyK: 'j', KeyZ: 'j', ArrowDown: 'd', KeyS: 'd', KeyG: 'g', KeyE: 'g', KeyX: 'g' };
addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') return;
  if (e.code === 'Escape' || e.code === 'KeyP') { if (Modal.isOpen()) Modal.close(); else if (game.running) game.openMenu(); return; }
  const k = KEYMAP[e.code];
  if (!k || !game.running) return;
  e.preventDefault();
  if (k === 'j' && !Input.key.j) Input.q.jump = true;
  if (k === 'd' && !Input.key.d) Input.q.down = true;
  if (k === 'g' && !Input.key.g) Input.q.gd = true;
  Input.key[k] = 1;
  if ($('#touch').classList.contains('on') && !isTouch()) $('#touch').classList.remove('on');
  Sfx.init();
});
addEventListener('keyup', (e) => { const k = KEYMAP[e.code]; if (!k) return; if (k === 'g' && Input.key.g) Input.q.gu = true; Input.key[k] = 0; });
addEventListener('blur', () => Input.reset());

// touch buttons: multi-touch, and you can slide a thumb between left and right
const tmap = new Map();
function touchHit(x, y) {
  let best = null, bd = 1e9;
  for (const b of document.querySelectorAll('#touch [data-b]')) {
    if (b.offsetParent === null) continue;
    const r = b.getBoundingClientRect(), m = 16;
    if (x < r.left - m || x > r.right + m || y < r.top - m || y > r.bottom + m) continue;
    const d = Math.hypot(x - (r.left + r.right) / 2, y - (r.top + r.bottom) / 2);
    if (d < bd) { bd = d; best = b.dataset.b; }
  }
  return best;
}
function paintTouch() { for (const b of document.querySelectorAll('#touch [data-b]')) b.classList.toggle('down', !!Input.touch[b.dataset.b]); }
function touchUpdate() {
  const s = { l: 0, r: 0, j: 0, d: 0, g: 0 };
  for (const v of tmap.values()) if (v) s[v] = 1;
  if (s.j && !Input.touch.j) Input.q.jump = true;
  if (s.d && !Input.touch.d) Input.q.down = true;
  if (s.g && !Input.touch.g) Input.q.gd = true;
  if (!s.g && Input.touch.g) Input.q.gu = true;
  Input.touch = s; paintTouch();
}
for (const b of document.querySelectorAll('#touch [data-b]')) {
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); Sfx.init(); try { b.setPointerCapture(e.pointerId); } catch (er) {} tmap.set(e.pointerId, touchHit(e.clientX, e.clientY)); touchUpdate(); });
  b.addEventListener('pointermove', (e) => { if (!tmap.has(e.pointerId)) return; tmap.set(e.pointerId, touchHit(e.clientX, e.clientY)); touchUpdate(); });
  const end = (e) => { tmap.delete(e.pointerId); touchUpdate(); };
  b.addEventListener('pointerup', end); b.addEventListener('pointercancel', end); b.addEventListener('lostpointercapture', end);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
}
addEventListener('touchstart', () => { if (game.running) $('#touch').classList.add('on'); }, { passive: true });

/* ---------------- small UI helpers ---------------- */
function show(id) { for (const s of document.querySelectorAll('.screen')) s.classList.toggle('on', s.id === id); }
function toast(msg) {
  const d = document.createElement('div'); d.textContent = msg; $('#toast').appendChild(d);
  setTimeout(() => d.remove(), 2600);
  while ($('#toast').children.length > 3) $('#toast').firstChild.remove();
}
const Modal = {
  open(html, bind) {
    $('#modal-card').innerHTML = html; $('#modal').classList.add('on'); Input.reset();
    if (bind) bind($('#modal-card'));
    const f = $('#modal-card').querySelector('[autofocus]'); if (f) setTimeout(() => f.focus(), 30);
  },
  close() { $('#modal').classList.remove('on'); $('#modal-card').innerHTML = ''; },
  isOpen() { return $('#modal').classList.contains('on'); },
  msg(title, text, btn, cb) {
    this.open('<h3>' + esc(title) + '</h3><p>' + esc(text) + '</p><div class="row"><button class="btn primary" data-x>' + esc(btn || 'OK') + '</button></div>',
      (c) => { c.querySelector('[data-x]').onclick = () => { this.close(); if (cb) cb(); }; });
  },
};
$('#modal').addEventListener('pointerdown', (e) => { if (e.target.id === 'modal' && !$('#modal').dataset.lock) Modal.close(); });
function fitCanvas(cv) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2), r = cv.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  return { ctx: cv.getContext('2d'), dpr, w: r.width, h: r.height };
}
const crownSvg = '<svg viewBox="0 0 24 24" fill="#f6c431" stroke="#2c2833" stroke-width="2" stroke-linejoin="round"><path d="M3 18 4.5 7l5 4.5L12 5l2.5 6.5 5-4.5L21 18z"/></svg>';

/* ---------------- posed character drawing (menus) ---------------- */
function pose(kind, t) {
  const p = { dx: 0, dy: 0, a: 0, sq: 0 };
  if (kind === 'roller') { p.a = -t * 2.6; p.dx = Math.sin(t * 0.9) * 0.15; }
  else if (kind === 'hopper') { const ph = (t * 1.3) % 1; p.dy = Math.sin(ph * Math.PI) * 0.55; p.sq = ph < 0.12 ? -0.16 * (1 - ph / 0.12) : 0.05; }
  else if (kind === 'flipper') { const ph = t * 0.9, k = Math.floor(ph), f = ph - k, e = f < 0.6 ? 0 : (f - 0.6) / 0.4; p.a = -(k + e * e * (3 - 2 * e)) * (TAU / 3); p.dy = Math.sin(e * Math.PI) * 0.18; }
  else if (kind === 'clinger') { p.dx = Math.sin(t * 22) * 0.025 * (Math.sin(t * 2) > 0 ? 1 : 0); p.dy = Math.abs(Math.sin(t * 2)) * 0.12; }
  else { p.sq = Math.sin(t * 9) * 0.07; p.dx = Math.sin(t * 1.5) * 0.12; }
  return p;
}
function drawPosed(ctx, ch, color, eyes, x, y, t, o) {
  const p = pose(ch.kind, t);
  ctx.save();
  ctx.translate(x + p.dx, y - ch.bottom + p.dy);
  ctx.translate(0, ch.bottom); ctx.scale(1 - p.sq * 0.5, 1 + p.sq); ctx.translate(0, -ch.bottom);
  ctx.rotate(p.a);
  drawChar(ctx, ch, color, { eyes, look: Math.sin(t * 0.7), blink: (t % 3.2) < 0.12 ? 1 : 0, hitbox: o && o.hitbox });
  ctx.restore();
}

/* ---------------- title screen ---------------- */
const Title = {
  chars: null, raf: 0,
  open() {
    show('scr-title'); game.stop();
    if (!this.chars) this.chars = ['circle', 'square', 'triangle', 'star', 'blob'].map((k, i) => ({ ch: charFromRaw([quickShape(k)]), c: COLORS[[0, 5, 3, 7, 8][i]] }));
    $('#me-name').textContent = me ? me.name : 'You';
    $('#me-kind').textContent = me ? me.ch.shape + ' · ' + me.ch.name : 'Draw your character first';
    $('#net-note').innerHTML = ONLINE
      ? 'Online rooms are on. Share the room code with friends anywhere.'
      : '<b>Online play is not set up yet.</b> Rooms work across tabs on this device for now. Add your Firebase config in config.js to play with friends on other phones and computers.';
    cancelAnimationFrame(this.raf);
    const loop = (ts) => { if (!$('#scr-title').classList.contains('on')) return; this.draw(ts / 1000); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  },
  draw(t) {
    const { ctx, dpr, w, h } = fitCanvas($('#showcase'));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const s = Math.min(w / 11.2, h / 4.9), gy = h * 0.74, W = w / s;
    ctx.save(); ctx.translate(0, gy); ctx.scale(s, -s);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    // ground strip, a door and a key: the whole game in one picture
    pathPts(ctx, wobbly([[0.25, -0.05], [W - 0.25, -0.05], [W - 0.25, -1.1], [0.25, -1.1]], 0.05, 0.6), true);
    ctx.fillStyle = PAL.solid; ctx.fill(); ctx.strokeStyle = PAL.ink; ctx.lineWidth = 0.06; ctx.stroke();
    drawDoor(ctx, s, { x: W - 1.05, y: 0, open: (t % 6) > 3 }, 0, 0, t);
    drawKey(ctx, W - 2.35, 2.15 + Math.sin(t * 3) * 0.12, Math.sin(t * 2) * 0.2);
    const labels = ['rolls', 'hops', 'tumbles', 'clings', 'wobbles'];
    this.chars.forEach((c, i) => {
      const x = 0.95 + i * (W - 3.2) / 4.4;
      if (!c.ch.error) drawPosed(ctx, c.ch, c.c, true, x, 0, t + i * 0.37);
      worldText(ctx, s, labels[i], x, -0.55, 0.42, PAL.ink, { alpha: 0.75 });
    });
    ctx.restore();
    // my character
    const m = fitCanvas($('#me-prev'));
    m.ctx.setTransform(m.dpr, 0, 0, m.dpr, 0, 0); m.ctx.clearRect(0, 0, m.w, m.h);
    if (me) { m.ctx.save(); m.ctx.translate(m.w / 2, m.h * 0.86); const k = m.h / 2.1; m.ctx.scale(k, -k); drawPosed(m.ctx, me.ch, me.color, me.eyes, 0, 0, t); m.ctx.restore(); }
  },
};

/* ---------------- character editor ---------------- */
const Ed = {
  strokes: [], cur: null, color: COLORS[5], eyes: true, res: null, raf: 0, onDone: null, onCancel: null,
  init() {
    const pad = $('#pad');
    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault(); if (this.cur) return;
      try { pad.setPointerCapture(e.pointerId); } catch (er) {}
      this.cur = { id: e.pointerId, pts: [this.pos(e)] }; this.strokes.push(this.cur.pts); this.drawPad();
    });
    pad.addEventListener('pointermove', (e) => {
      if (!this.cur || e.pointerId !== this.cur.id) return;
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of (evs.length ? evs : [e])) {
        const p = this.pos(ev), l = this.cur.pts[this.cur.pts.length - 1];
        if (Math.hypot(p[0] - l[0], p[1] - l[1]) > 0.004) this.cur.pts.push(p);
      }
      this.drawPad();
    });
    const up = (e) => {
      if (!this.cur || e.pointerId !== this.cur.id) return;
      const pts = this.cur.pts;
      if (pts.length === 1) pts.push([pts[0][0] + 0.003, pts[0][1] + 0.001]);
      this.cur = null; this.analyze(); this.drawPad();
    };
    pad.addEventListener('pointerup', up); pad.addEventListener('pointercancel', up);
    $('#t-undo').onclick = () => { this.strokes.pop(); this.analyze(); this.drawPad(); };
    $('#t-clear').onclick = () => { this.strokes = []; this.analyze(); this.drawPad(); };
    for (const b of document.querySelectorAll('.tool.q')) b.onclick = () => { this.strokes = [quickShape(b.dataset.q)]; this.analyze(); this.drawPad(); };
    const sw = $('#swatches');
    sw.innerHTML = COLORS.map((c) => '<button class="sw" data-c="' + c + '" style="background:' + c + '" aria-label="Colour ' + c + '"></button>').join('') +
      '<label class="sw custom" aria-label="Custom colour"><input type="color" id="ed-custom" value="#2f7de1"></label>';
    sw.addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (b) this.setColor(b.dataset.c); });
    $('#ed-custom').addEventListener('input', (e) => this.setColor(e.target.value));
    $('#ed-eyes').onchange = (e) => { this.eyes = e.target.checked; };
    $('#ed-done').onclick = () => this.done();
    $('#ed-cancel').onclick = () => { cancelAnimationFrame(this.raf); if (this.onCancel) this.onCancel(); };
    addEventListener('resize', () => { if ($('#scr-edit').classList.contains('on')) this.drawPad(); });
  },
  pos(e) { const r = $('#pad').getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)]; },
  setColor(c) { this.color = safeColor(c); for (const b of document.querySelectorAll('.sw[data-c]')) b.classList.toggle('on', b.dataset.c === this.color); this.drawPad(); },
  open(opts) {
    this.onDone = opts.onDone; this.onCancel = opts.onCancel;
    $('#ed-cancel').style.display = opts.onCancel ? '' : 'none';
    const src = me || { name: pick(NAMES), color: pick(COLORS), eyes: true, raw: [] };
    this.strokes = src.raw.map((s) => s.map((q) => q.slice()));
    this.eyes = src.eyes; $('#ed-eyes').checked = this.eyes;
    $('#ed-name').value = src.name;
    show('scr-edit'); this.setColor(src.color); this.analyze(); this.drawPad();
    cancelAnimationFrame(this.raf);
    const loop = (ts) => { if (!$('#scr-edit').classList.contains('on')) return; this.drawPreview(ts / 1000); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  },
  analyze() {
    this.res = this.strokes.length ? charFromRaw(this.strokes) : null;
    const ok = this.res && !this.res.error;
    $('#ed-done').disabled = !ok;
    $('#ed-kind').textContent = !this.res ? 'No shape yet' : ok ? this.res.shape + ' → ' + this.res.name : 'Hmm…';
    $('#ed-blurb').textContent = !this.res ? 'Circles roll, squares hop, triangles tumble, stars cling and blobs wobble.' : ok ? this.res.blurb : this.res.error;
    $('#pad-hint').textContent = this.strokes.length ? '' : 'Draw one closed shape for the body';
    if (ok && this.strokes.length === 1) $('#ed-blurb').textContent += ' Draw more lines to add a face or details.';
  },
  drawPad() {
    const { ctx, dpr, w } = fitCanvas($('#pad'));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, w);
    ctx.strokeStyle = 'rgba(64,104,168,0.12)'; ctx.lineWidth = 1;
    for (let i = 1; i < 12; i++) { const v = Math.round(i * w / 12) + 0.5; ctx.beginPath(); ctx.moveTo(v, 0); ctx.lineTo(v, w); ctx.moveTo(0, v); ctx.lineTo(w, v); ctx.stroke(); }
    ctx.save(); ctx.scale(w, w); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const ok = this.res && !this.res.error;
    this.strokes.forEach((s, i) => {
      if (!s.length) return;
      pathPts(ctx, s, i === 0 && ok);
      if (i === 0 && ok) { ctx.fillStyle = tint(this.color, 0.8); ctx.fill(); }
      ctx.strokeStyle = this.color; ctx.lineWidth = i === 0 ? 0.02 : 0.016; ctx.stroke();
    });
    ctx.restore();
  },
  drawPreview(t) {
    const { ctx, dpr, w, h } = fitCanvas($('#preview'));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fffdf6'; ctx.beginPath(); ctx.arc(w / 2, h / 2, w / 2 - 2, 0, TAU); ctx.fill();
    ctx.strokeStyle = PAL.ink; ctx.lineWidth = 2; ctx.stroke();
    if (!this.res || this.res.error) return;
    const k = w / 2.7;
    ctx.save(); ctx.translate(w / 2, h * 0.8); ctx.scale(k, -k);
    ctx.strokeStyle = 'rgba(44,40,51,0.4)'; ctx.lineWidth = 0.04; ctx.beginPath(); ctx.moveTo(-1.1, 0); ctx.lineTo(1.1, 0); ctx.stroke();
    drawPosed(ctx, this.res, this.color, this.eyes, 0, 0, t, { hitbox: true });
    ctx.restore();
  },
  done() {
    if (!this.res || this.res.error) return;
    const raw = this.strokes.map((s) => Core.geom.rdp(s, 0.0015).map((q) => [Math.round(q[0] * 1e4) / 1e4, Math.round(q[1] * 1e4) / 1e4]));
    const name = ($('#ed-name').value || '').replace(/[^\p{L}\p{N} _\-'.!?]/gu, '').trim().slice(0, 12) || pick(NAMES);
    me = { name, color: this.color, eyes: this.eyes, raw, ch: charFromRaw(raw) };
    if (me.ch.error) me.ch = this.res;
    store.set('me', { name, color: this.color, eyes: this.eyes, raw });
    cancelAnimationFrame(this.raf);
    if (this.onDone) this.onDone();
  },
};

/* ---------------- interpolation buffers ---------------- */
function interpPush(buf, t, s) {
  const last = buf[buf.length - 1];
  if (last && t <= last.t) return;
  if (last) s.a += Math.round((last.a + (s.w || 0) * (t - last.t) / 1000 - s.a) / TAU) * TAU;
  s.t = t; buf.push(s);
  if (buf.length > 40) buf.splice(0, buf.length - 40);
}
function interpSample(b, rt) {
  if (!b.length) return null;
  if (rt <= b[0].t) return b[0];
  for (let i = b.length - 1; i >= 0; i--) {
    const p = b[i]; if (p.t > rt) continue;
    const q = b[i + 1];
    if (!q) { const d = Math.min((rt - p.t) / 1000, 0.2); return { x: p.x + p.vx * d, y: p.y + p.vy * d, a: p.a + (p.w || 0) * d, vx: p.vx, vy: p.vy }; }
    const k = (rt - p.t) / (q.t - p.t);
    return { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k, a: p.a + (q.a - p.a) * k, vx: p.vx + (q.vx - p.vx) * k, vy: p.vy + (q.vy - p.vy) * k };
  }
  return b[0];
}

/* ---------------- remote players ---------------- */
class Remote {
  constructor(pid, prof) {
    this.pid = pid; this.buf = []; this.off = null; this.flags = 0; this.rc = 0; this.has = false; this.body = null; this.world = null;
    this.placed = false; this.sq = 0; this.blinkT = 1 + Math.random() * 3; this.blink = 0; this.face = 1; this.prev = null; this.lastTs = 0;
    this.gl = []; this.glued = false; this.hostGlued = false; this.gc = 0; this.gh = 0; this.gcSeen = undefined; this.ghSeen = undefined;
    this.setProf(prof);
  }
  setProf(prof) {
    this.prof = prof; this.ch = Core.decodeChar(prof); this.color = safeColor(prof.c);
    this.name = String(prof.n || '?').slice(0, 14); this.eyes = !!prof.e;
  }
  hidden() { return !!(this.flags & 24); }
  attach(level) {
    this.detach();
    const s = this.buf.length ? this.buf[this.buf.length - 1] : { x: level.def.spawn[0], y: level.def.spawn[1] + 1, a: 0 };
    this.world = level.world;
    this.body = Core.createPlayerBody(level.world, this.ch, s.x, s.y, true, { type: 'player', pid: this.pid });
    this.body.setActive(this.has && !this.hidden());
    this.placed = false; this.prev = null;
  }
  detach() { if (this.body && this.world) { try { this.world.destroyBody(this.body); } catch (e) {} } this.body = null; }
  push(a, now, seq) {
    if (a && !Array.isArray(a) && typeof a === 'object') a = Object.keys(a).sort((x, y) => x - y).map((k) => a[k]);
    if (!Array.isArray(a) || a.length < 10 || (a[9] | 0) !== seq) return;
    const ts = +a[7]; if (!isFinite(ts)) return;
    if (ts < this.lastTs - 3000) { this.buf = []; this.off = null; } // the sender reloaded
    const off = now - ts;
    this.off = this.off === null || off < this.off ? off : this.off + 0.02;
    const t = ts + this.off, last = this.buf[this.buf.length - 1];
    if (last && t <= last.t) return;
    let ang = +a[2] || 0;
    if (last) { const pred = last.a + (+a[5] || 0) * (t - last.t) / 1000; ang += Math.round((pred - ang) / TAU) * TAU; }
    this.buf.push({ t, x: +a[0] || 0, y: +a[1] || 0, a: ang, vx: +a[3] || 0, vy: +a[4] || 0, w: +a[5] || 0 });
    if (this.buf.length > 40) this.buf.splice(0, this.buf.length - 40);
    this.flags = a[6] | 0; this.rc = a[8] | 0; this.gc = a[10] | 0; this.gh = a[11] | 0; this.has = true; this.lastTs = ts;
  }
  sample(rt) { return interpSample(this.buf, rt); }
  setGlued(on) { if (on === this.glued) return; this.glued = on; this.gl = []; }
  drive(dt, rt) {
    if (!this.body || this.hostGlued) return; // the host simulates glued players itself
    const vis = this.has && !this.hidden();
    if (vis !== this.body.isActive()) { this.body.setActive(vis); if (!vis) this.placed = false; }
    const s = this.glued ? interpSample(this.gl, rt) : this.sample(rt); if (!s) return;
    this.vx = s.vx; this.vy = s.vy;
    if (Math.abs(s.vx) > 0.3) this.face = Math.sign(s.vx);
    const p = this.body.getPosition(), a = this.body.getAngle(), dx = s.x - p.x, dy = s.y - p.y;
    if (!this.placed || dx * dx + dy * dy > 2.25) { // big jumps (respawn, lag spike): teleport, never fling
      this.body.setTransform(V(s.x, s.y), s.a); this.body.setLinearVelocity(V(0, 0)); this.body.setAngularVelocity(0);
      this.placed = vis; this.prev = null; return;
    }
    this.body.setLinearVelocity(V(clamp(dx / dt, -22, 22), clamp(dy / dt, -26, 26)));
    this.body.setAngularVelocity(clamp(Core.wrapA(s.a - a) / dt, -40, 40));
  }
}

/* ---------------- the game ---------------- */
class Game {
  constructor() {
    this.cv = $('#view'); this.ctx = this.cv.getContext('2d');
    this.net = null; this.level = null; this.art = null; this.levelIdx = -1; this.seq = 0; this.n = 1;
    this.remotes = new Map(); this.L = null; this.parts = new Particles();
    this.cam = { x: 0, y: 0, w: VIEW_MIN }; this.ppm = 40; this.acc = 0; this.running = false; this.time = 0;
    this.pendingMeta = null; this.pendingObj = null; this.lastSend = 0; this.lastObjSend = 0; this.lastObjReal = 0; this.lastObjJs = '';
    this.clearAt = 0; this.pickLevel = clamp(store.get('pick', 1), 1, LEVELS.length - 1); this.prevHost = '';
    this.frameBound = (t) => this.frame(t);
    addEventListener('resize', () => this.resize());
  }
  /* ----- room lifecycle ----- */
  async enter(kind, code) {
    Sfx.init();
    const net = kind === 'solo' ? new SoloNet() : kind === 'online' ? new FirebaseNet(FB) : new LocalNet();
    this.net = net; this.reset();
    net.onMeta = (m) => { if (this.net === net) this.pendingMeta = m; };
    net.onPlayer = (pid, p) => { if (this.net === net) this.onPlayer(pid, p); };
    net.onState = (pid, a) => { if (this.net !== net) return; const r = this.remotes.get(pid); if (r) r.push(a, performance.now(), this.seq); };
    net.onObj = (o) => { if (this.net === net) this.onObjMsg(o); };
    net.onError = (e) => { console.warn(e); const m = (e && e.message) || String(e); toast(/permission.denied/i.test(m) ? 'Firebase refused access: publish the database rules' : 'Connection problem: ' + m); };
    Modal.open('<h3>' + (code ? 'Joining ' + esc(code) : 'Setting up') + '…</h3><p>One moment.</p>');
    $('#modal').dataset.lock = 1;
    try {
      const prof = netProfile();
      if (code) await net.join(code, prof); else await net.create(prof);
    } catch (e) {
      delete $('#modal').dataset.lock;
      this.net = null; try { net.leave(); } catch (er) {}
      let why = (e && e.message) || String(e);
      if (/permission.denied/i.test(why)) why = 'Firebase refused access. In the Firebase console open Realtime Database > Rules, paste the rules from database.rules.json and press Publish.';
      Modal.msg('Could not ' + (code ? 'join' : 'create') + ' the room', why);
      return;
    }
    delete $('#modal').dataset.lock;
    Modal.close();
    this.makeLocal(netProfile());
    show('scr-game'); this.start();
    if (isTouch()) $('#touch').classList.add('on');
    if (isTouch() && innerHeight > innerWidth && !store.get('rotOk', false)) $('#rotate').classList.add('on');
    if (net.kind !== 'solo' && !code) setTimeout(() => this.invite(true), 600);
    try { if (navigator.wakeLock) this.wake = await navigator.wakeLock.request('screen'); } catch (e) {}
  }
  reset() {
    for (const r of this.remotes.values()) r.detach();
    this.remotes.clear(); this.level = null; this.art = null; this.levelIdx = -1; this.seq = 0; this.L = null;
    this.pendingMeta = null; this.pendingObj = null; this.clearAt = 0; this.prevHost = '';
  }
  leave() {
    if (this.net) { try { this.net.leave(); } catch (e) {} }
    this.net = null; this.stop(); this.reset();
    $('#touch').classList.remove('on'); $('#rotate').classList.remove('on');
    try { if (this.wake) this.wake.release(); } catch (e) {}
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
    Title.open();
  }
  start() { if (this.running) return; this.running = true; this.lastFrame = performance.now(); this.resize(); requestAnimationFrame(this.frameBound); }
  stop() { this.running = false; }
  resize() {
    const { dpr, w, h } = fitCanvas(this.cv); this.dpr = dpr; this.cw = w; this.chh = h;
  }
  makeLocal(prof) {
    this.L = { prof, ch: Core.decodeChar(prof), color: safeColor(prof.c), eyes: !!prof.e, name: prof.n, body: null, mover: null,
      inDoor: false, dead: 0, rc: 0, face: 1, sq: 0, sqv: 0, blinkT: 2, blink: 0, cp: [0, 0], cpi: -1, prev: null, still: 0,
      glued: false, gl: [], gc: 0, gh: 0 };
  }
  onPlayer(pid, p) {
    const net = this.net;
    if (pid === net.pid) { this.hud(); return; }
    if (!p) {
      const r = this.remotes.get(pid);
      if (r) { r.detach(); this.remotes.delete(pid); toast(r.name + ' left'); }
      this.hud(); return;
    }
    let r = this.remotes.get(pid);
    if (!r) {
      r = new Remote(pid, p); this.remotes.set(pid, r);
      if (this.level) r.attach(this.level);
      if (this.level) { toast(r.name + ' joined'); Sfx.blip(); }
    } else {
      const changed = p.b !== r.prof.b || p.k !== r.prof.k || JSON.stringify(p.d) !== JSON.stringify(r.prof.d);
      r.setProf(p);
      if (changed && this.level) r.attach(this.level);
    }
    const order = net.order();
    if (order.indexOf(net.pid) >= MAX_PLAYERS) { this.leave(); Modal.msg('Room is full', 'This room already has 6 players.'); return; }
    this.hud();
  }
  applyMeta(m) {
    const seq = m.seq | 0;
    if (m.host !== this.prevHost) {
      if (this.prevHost && m.host === this.net.pid) toast('You are the host now');
      this.prevHost = m.host; this.hostOff = null; // a new host has a different clock
      if (this.level && this.net.isHost()) { this.glue = new Core.Glue(this.level.world); this.gj = []; }
    }
    if (seq !== this.seq || !this.level) {
      this.loadLevel(m.level | 0, Math.max(1, m.n | 0), seq);
      if ((m.level | 0) === 0 && m.fin) this.banner('You beat every level!', 'Pick one to play again', 4000);
    }
    this.hud();
  }
  loadLevel(idx, n, seq) {
    idx = clamp(idx, 0, LEVELS.length - 1);
    const def = LEVELS[idx].build(n);
    this.level = new Core.Level(def); this.art = new LevelArt(def);
    this.levelIdx = idx; this.seq = seq; this.n = n; this.clearAt = 0; this.lastObjJs = '';
    this.fx = { holder: '', door: this.level.door ? this.level.door.open : false, clear: false, plates: this.level.plates.map(() => false), delivered: false, glue: '' };
    this.glue = new Core.Glue(this.level.world); this.gj = []; this.gin = null;
    const L = this.L, slot = Math.max(0, this.net.order().indexOf(this.net.pid));
    L.cp = [def.spawn[0] + slot * 1.6, def.spawn[1]]; L.cpi = -1;
    this.spawnLocal(L.cp[0], L.cp[1]);
    for (const r of this.remotes.values()) { r.buf = []; r.has = false; r.off = null; r.gl = []; r.glued = false; r.hostGlued = false; r.gcSeen = undefined; r.attach(this.level); }
    this.cam = { x: L.cp[0] + 4, y: L.cp[1] + 2.5, w: VIEW_MIN };
    if (this.pendingObj && this.pendingObj.s === seq) this.level.applySnapshot(this.pendingObj, performance.now());
    this.pendingObj = null;
    if (idx > 0) this.banner('Level ' + idx, LEVELS[idx].name, 2200);
    this.hud();
  }
  spawnLocal(x, y) {
    const L = this.L, lv = this.level;
    // only remove the old body from the world it lives in (after a level change it belongs to the old world)
    if (L.body && L.world === lv.world) { try { lv.world.destroyBody(L.body); } catch (e) {} }
    L.body = Core.createPlayerBody(lv.world, L.ch, x, y - L.ch.bottom, false, { type: 'player', pid: this.net.pid, local: true });
    L.world = lv.world;
    L.mover = new Core.Mover(L.body, L.ch);
    lv.localBody = L.body; L.inDoor = false; L.dead = 0; L.prev = null; L.glued = false; L.gl = [];
  }
  /* ----- glue ----- */
  onObjMsg(o) {
    const now = performance.now();
    if (!o) return;
    if (!this.level || o.s !== this.seq) { this.pendingObj = o; return; }
    this.level.applySnapshot(o, now);
    if (this.net.isHost()) return;
    if (o.t) { const off = now - o.t; this.hostOff = this.hostOff == null || off < this.hostOff ? off : this.hostOff + 0.02; }
    const arr = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : []);
    const list = arr(o.gl).filter(Array.isArray), set = new Set(list.map((e) => String(e[0])));
    for (const [pid, r] of this.remotes) r.setGlued(set.has(pid));
    this.setLocalGlued(set.has(this.net.pid));
    const t = (+o.t || 0) + (this.hostOff || 0);
    for (const e of list) {
      const pid = String(e[0]), smp = { x: +e[1] || 0, y: +e[2] || 0, a: +e[3] || 0, vx: +e[4] || 0, vy: +e[5] || 0, w: +e[6] || 0 };
      if (pid === this.net.pid) interpPush(this.L.gl, t, smp);
      else { const r = this.remotes.get(pid); if (r) interpPush(r.gl, t, smp); }
    }
    this.gj = arr(o.gj).filter(Array.isArray);
  }
  setLocalGlued(on) {
    const L = this.L;
    if (!L || !L.body || this.net.isHost() || !!L.glued === on) return;
    L.glued = on;
    if (on) { L.gl = []; L.body.setKinematic(); L.body.setLinearVelocity(V(0, 0)); L.body.setAngularVelocity(0); }
    else {
      const s = L.gl[L.gl.length - 1], walker = L.ch.kind === 'wobbler' || L.ch.kind === 'clinger';
      L.body.setDynamic(); L.body.setFixedRotation(walker);
      if (walker) L.body.setTransform(L.body.getPosition(), 0);
      if (s) L.body.setLinearVelocity(V(s.vx, s.vy));
      L.mover = new Core.Mover(L.body, L.ch); L.gl = []; L.prev = null;
    }
  }
  glueInput(dt) {
    const g = this.gin || (this.gin = { down: false, t: 0, fired: false });
    let tap = false, hold = false;
    if (Input.glueCancel) { Input.glueCancel = false; g.down = false; }
    if (Input.take('gd')) { g.down = true; g.t = 0; g.fired = false; }
    if (g.down) { g.t += dt; if (g.t >= 0.45 && !g.fired) { g.fired = true; hold = true; } }
    if (Input.take('gu')) { if (g.down && !g.fired) tap = true; g.down = false; }
    return { tap, hold };
  }
  touchingSomeone() {
    const L = this.L, p = L.body.getPosition(), a = Core.charAABB(L.ch, p.x, p.y, L.body.getAngle());
    for (const r of this.remotes.values()) {
      if (!r.body || !r.has || r.hidden()) continue;
      const q = r.body.getPosition(), b = Core.charAABB(r.ch, q.x, q.y, r.body.getAngle());
      if (Math.max(b.x0 - a.x1, a.x0 - b.x1, b.y0 - a.y1, a.y0 - b.y1) < 0.25) return true;
    }
    return false;
  }
  localGlue(gi) {
    const L = this.L;
    if (!L.body || L.dead || L.inDoor) return;
    if (gi.tap) L.gc++;
    if (gi.hold) L.gh++;
    this.lastSend = 0; // tell the host right away
    if (gi.tap && !L.glued && !this.touchingSomeone()) {
      const now = performance.now();
      if (!this.glueHintAt || now - this.glueHintAt > 2500) { toast('Touch a friend, then press glue'); this.glueHintAt = now; }
    }
  }
  followGlue(dt, now) {
    const L = this.L, s = interpSample(L.gl, now - INTERP_MS + dt * 1000);
    if (!s) { L.body.setLinearVelocity(V(0, 0)); L.body.setAngularVelocity(0); return; }
    const p = L.body.getPosition(), a = L.body.getAngle(), dx = s.x - p.x, dy = s.y - p.y;
    if (dx * dx + dy * dy > 2.25) { L.body.setTransform(V(s.x, s.y), s.a); L.body.setLinearVelocity(V(0, 0)); L.body.setAngularVelocity(0); L.prev = null; return; }
    L.body.setLinearVelocity(V(clamp(dx / dt, -22, 22), clamp(dy / dt, -26, 26)));
    L.body.setAngularVelocity(clamp(Core.wrapA(s.a - a) / dt, -40, 40));
    L.vx = s.vx;
  }
  bodyOf(pid) { if (pid === this.net.pid) return this.L.body; const r = this.remotes.get(pid); return r ? r.body : null; }
  hostPre(dt, gi) {
    const G_ = this.glue, me = this.net.pid, L = this.L, P = {};
    if (L.body && !L.dead && !L.inDoor) P[me] = { body: L.body, ch: L.ch, dir: this.curDir, jump: this.curJump };
    for (const [pid, r] of this.remotes) if (r.body && r.has && !r.hidden()) P[pid] = { body: r.body, ch: r.ch, dir: r.flags & 1 ? -1 : r.flags & 2 ? 1 : 0, jump: !!(r.flags & 32) };
    for (const pid of G_.pids()) if (!P[pid]) G_.release(pid); // gone, fell, or went through the door
    const act = (pid, tap, hold) => { if (hold) G_.release(pid); else if (tap && P[pid]) G_.tap(pid, P); };
    if (gi.tap || gi.hold) act(me, gi.tap, gi.hold);
    for (const [pid, r] of this.remotes) {
      if (r.gcSeen === undefined) { if (r.has) { r.gcSeen = r.gc; r.ghSeen = r.gh; } continue; }
      if (r.gh !== r.ghSeen) { r.ghSeen = r.gh; act(pid, false, true); }
      if (r.gc !== r.gcSeen) { r.gcSeen = r.gc; act(pid, true, false); }
    }
    // glued players are simulated here, as one physical team
    const on = G_.pids();
    for (const [pid, r] of this.remotes) {
      if (!r.body) continue;
      const g = on.has(pid);
      if (g && !r.hostGlued) { r.body.setDynamic(); r.body.setFixedRotation(false); r.body.setAwake(true); r.hostGlued = true; r.prev = null; }
      else if (!g && r.hostGlued) { r.body.setKinematic(); r.hostGlued = false; r.placed = true; }
      r.glued = g;
    }
    const mine = on.has(me);
    if (L.body && mine !== !!L.glued) {
      L.glued = mine;
      const walker = L.ch.kind === 'wobbler' || L.ch.kind === 'clinger';
      if (L.body.isKinematic()) L.body.setDynamic();
      L.body.setFixedRotation(!mine && walker);
      if (!mine) { if (walker) L.body.setTransform(L.body.getPosition(), 0); L.mover = new Core.Mover(L.body, L.ch); }
    }
    G_.control(dt, P);
    this.gj = G_.snapshot();
  }
  setProfile() {
    const prof = netProfile();
    this.net.setProfile(prof);
    const L = this.L; const was = L.body && this.level ? L.body.getPosition() : null;
    L.prof = prof; L.ch = Core.decodeChar(prof); L.color = safeColor(prof.c); L.eyes = !!prof.e; L.name = prof.n;
    if (this.level) {
      if (was && !L.dead && !L.inDoor) this.spawnLocal(was.x, was.y + 0.6); else this.spawnLocal(L.cp[0], L.cp[1]);
    }
    this.hud();
  }
  /* ----- frame & fixed step ----- */
  frame() {
    if (!this.running) return;
    requestAnimationFrame(this.frameBound);
    const now = performance.now();
    let dt = (now - this.lastFrame) / 1000; this.lastFrame = now;
    if (dt > 0.25) dt = 0.25;
    Input.pollPad();
    Input.enabled = !Modal.isOpen();
    if (this.pendingMeta) { const m = this.pendingMeta; this.pendingMeta = null; this.applyMeta(m); }
    if (!this.level || !this.L || !this.L.body) { this.renderEmpty(); return; }
    const paused = this.net.kind === 'solo' && Modal.isOpen();
    if (!paused) {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= STEP && steps < 8) { this.simNow = now - (this.acc - STEP) * 1000; this.fixed(STEP); this.acc -= STEP; steps++; }
      if (steps >= 8) this.acc = 0;
      if (now - this.lastSend >= SEND_MS) { this.sendState(now); this.lastSend = now; }
      this.parts.update(dt);
    }
    this.time += dt;
    const alpha = paused ? 1 : this.acc / STEP;
    this.updateCam(dt, alpha);
    this.render(alpha, dt);
    this.perFrameUi();
  }
  fixed(dt) {
    const lv = this.level, L = this.L, host = this.net.isHost(), now = this.simNow;
    const dir = Input.dir(), jumpHeld = Input.jumpHeld(), jumpPressed = Input.take('jump'), downPressed = Input.take('down');
    const gi = this.glueInput(dt);
    this.curDir = L.dead || L.inDoor ? 0 : dir;
    this.curJump = !L.dead && !L.inDoor && jumpHeld;
    if (gi.tap || gi.hold) this.localGlue(gi);
    if (L.dead > 0) { L.dead -= dt; if (L.dead <= 0) this.respawn(); }
    else if (L.inDoor) { if ((dir || jumpPressed) && !lv.cleared) this.exitDoor(); }
    else if (L.glued) {
      if (!host) this.followGlue(dt, now); // the host moves glued teams
      if (downPressed && this.nearDoor()) this.enterDoor();
    } else {
      const free = !lv.cleared;
      L.mover.step(dt, { dir: free ? dir : 0, jump: free && jumpHeld, jumpPressed: free && jumpPressed });
      if (dir && free) L.face = dir;
      if (downPressed && this.nearDoor()) this.enterDoor();
    }
    if (host) this.hostPre(dt, gi);
    const rt = now - INTERP_MS + dt * 1000;
    for (const r of this.remotes.values()) r.drive(dt, rt);
    lv.driveObjects(dt, host, now);
    lv.driveCargo(dt, host, now);
    this.savePrev();
    lv.world.step(dt, 8, 3);
    lv.afterStep();
    if (L.body && !L.dead && !L.inDoor) {
      const p = L.body.getPosition(), bb = Core.charAABB(L.ch, p.x, p.y, L.body.getAngle());
      if (p.y < lv.def.killY || lv.spikeHit(bb)) this.die();
      else { if (!L.glued) this.screenClamp(); this.checkpoint(p); }
    }
    this.moverFx();
    if (host) this.hostStep(dt, now);
    this.cueFx();
  }
  savePrev() {
    const L = this.L;
    if (L.body) { const p = L.body.getPosition(); L.prev = { x: p.x, y: p.y, a: L.body.getAngle() }; }
    for (const r of this.remotes.values()) if (r.body) { const p = r.body.getPosition(); r.prev = { x: p.x, y: p.y, a: r.body.getAngle() }; }
    for (const o of this.level.lifts.concat(this.level.blocks)) { o.ppx = o.px; o.ppy = o.py; }
    for (const g of this.level.gates) { g.pox = g.ox; g.poy = g.oy; }
    const c = this.level.cargo; if (c) { c.ppx = c.x; c.ppy = c.y; c.pa = c.a; }
  }
  hostStep(dt, now) {
    const lv = this.level, ps = this.playersInfo();
    lv.cargoHost(dt, (pid) => this.glue.groupSize(pid), ps.length);
    lv.hostLogic(dt, ps, ps.length);
    if (lv.cleared && !this.clearAt) this.clearAt = now + 3000;
    if (this.clearAt && now >= this.clearAt) {
      this.clearAt = 0;
      const next = this.levelIdx + 1 < LEVELS.length ? this.levelIdx + 1 : 0;
      if (next) { this.pickLevel = next; store.set('pick', next); }
      this.net.setMeta({ level: next, seq: this.seq + 1, n: Object.keys(this.net.players).length, fin: next === 0 ? 1 : 0 });
    }
    const glued = [...this.glue.pids()];
    if (now - this.lastObjSend >= (glued.length ? 100 : OBJ_MS)) {
      this.lastObjSend = now;
      const o = lv.snapshot(this.seq);
      o.gj = this.glue.snapshot();
      o.gl = glued.map((pid) => {
        const b = this.bodyOf(pid); if (!b) return null;
        const p = b.getPosition(), v = b.getLinearVelocity();
        return [pid, Math.round(p.x * 1000) / 1000, Math.round(p.y * 1000) / 1000, Math.round(b.getAngle() * 1000) / 1000, r2(v.x), r2(v.y), r2(b.getAngularVelocity())];
      }).filter(Boolean);
      const js = JSON.stringify(o);
      if (js !== this.lastObjJs || now - this.lastObjReal > 3000) { o.t = Math.round(now); this.net.sendObj(o); this.lastObjJs = js; this.lastObjReal = now; }
    }
  }
  playersInfo() {
    const out = [], L = this.L;
    for (const pid of Object.keys(this.net.players)) {
      if (pid === this.net.pid) {
        if (!L.body) continue;
        const p = L.body.getPosition();
        out.push({ pid, bb: L.dead || L.inDoor ? null : Core.charAABB(L.ch, p.x, p.y, L.body.getAngle()), grounded: L.glued ? Core.bodyGrounded(L.body) : L.mover.grounded, dir: this.curDir, inDoor: L.inDoor, dead: L.dead > 0, rc: L.rc });
        continue;
      }
      const r = this.remotes.get(pid);
      if (!r || !r.has || !r.body) { out.push({ pid, bb: null, grounded: false, dir: 0, inDoor: false, dead: true, rc: 0 }); continue; }
      const f = r.flags, p = r.body.getPosition();
      out.push({ pid, bb: r.hidden() ? null : Core.charAABB(r.ch, p.x, p.y, r.body.getAngle()), grounded: r.hostGlued ? Core.bodyGrounded(r.body) : !!(f & 4), dir: f & 1 ? -1 : f & 2 ? 1 : 0, inDoor: !!(f & 8), dead: !!(f & 16), rc: r.rc });
    }
    return out;
  }
  sendState(now) {
    const L = this.L; if (!L || !L.body || !this.net) return;
    const p = L.body.getPosition(), v = L.body.getLinearVelocity();
    const f = (this.curDir < 0 ? 1 : 0) | (this.curDir > 0 ? 2 : 0) | (L.mover.grounded ? 4 : 0) | (L.inDoor ? 8 : 0) | (L.dead > 0 ? 16 : 0) | (this.curJump ? 32 : 0);
    const moved = Math.abs(p.x - (L.sentX || 0)) + Math.abs(p.y - (L.sentY || 0)) > 0.03;
    const still = Math.abs(v.x) + Math.abs(v.y) < 0.05 && !this.curDir && !moved && f === L.sentF && L.rc === L.sentRc && L.gc === L.sentGc && L.gh === L.sentGh && this.seq === L.sentSeq;
    L.still = still ? L.still + 1 : 0;
    if (L.still > 5 && L.still % 20 !== 0) return; // standing still: one update every 2 s
    L.sentF = f; L.sentRc = L.rc; L.sentX = p.x; L.sentY = p.y; L.sentGc = L.gc; L.sentGh = L.gh; L.sentSeq = this.seq;
    this.net.sendState([r2(p.x), r2(p.y), Math.round(Core.wrapA(L.body.getAngle()) * 1000) / 1000, r2(v.x), r2(v.y), r2(L.body.getAngularVelocity()), f, Math.round(now), L.rc, this.seq, L.gc, L.gh]);
  }
  /* ----- local player events ----- */
  die() {
    const L = this.L, p = L.body.getPosition();
    this.parts.puff(p.x, p.y, 18, tint(L.color, 0.4), 5); Sfx.die();
    L.dead = 0.9; L.body.setActive(false); L.rc++;
  }
  respawn() {
    const L = this.L, slot = Math.max(0, this.net.order().indexOf(this.net.pid)) % 4;
    const x = L.cp[0] + (L.cpi >= 0 ? slot * 0.9 : 0), y = L.cp[1] + 0.6;
    L.body.setTransform(V(x, y - L.ch.bottom), 0); L.body.setLinearVelocity(V(0, 0)); L.body.setAngularVelocity(0);
    L.body.setActive(true); L.dead = 0; L.mover = new Core.Mover(L.body, L.ch); L.prev = null;
    this.parts.puff(x, y, 10, '#fff', 2.5);
  }
  checkpoint(p) {
    const cps = this.level.def.cps || [], L = this.L;
    for (let i = L.cpi + 1; i < cps.length; i++) {
      if (p.x >= cps[i][0] - 0.5 && Math.abs(p.y - cps[i][1] - 0.6) < 2.5 && L.mover.grounded) { L.cpi = i; L.cp = [cps[i][0], cps[i][1] + 0.2]; }
    }
  }
  nearDoor() {
    const d = this.level.door, L = this.L;
    if (!d || !d.open || !L.body || L.inDoor || L.dead) return false;
    const p = L.body.getPosition();
    return Math.abs(p.x - d.x) < 0.95 && p.y > d.y - 0.3 && p.y < d.y + 2.3;
  }
  enterDoor() {
    const L = this.L, p = L.body.getPosition();
    L.inDoor = true; L.body.setActive(false); Sfx.enter(); this.parts.puff(p.x, p.y, 8, '#fff', 2);
  }
  exitDoor() {
    const L = this.L, d = this.level.door;
    L.inDoor = false; L.body.setTransform(V(d.x, d.y - L.ch.bottom + 0.05), 0);
    L.body.setLinearVelocity(V(0, 0)); L.body.setAngularVelocity(0); L.body.setActive(true); L.prev = null;
  }
  screenClamp() {
    const xs = [];
    for (const r of this.remotes.values()) if (r.body && r.has && !r.hidden()) xs.push(r.body.getPosition().x);
    if (!xs.length) return;
    const L = this.L, p = L.body.getPosition(), v = L.body.getLinearVelocity(), span = VIEW_MAX - 2.2;
    const left = Math.max.apply(null, xs) - span, right = Math.min.apply(null, xs) + span;
    // the screen is shared: you can't run further away from the group, but you're never dragged
    const out = (p.x < left && v.x < 0) || (p.x > right && v.x > 0);
    if (out) { L.body.setLinearVelocity(V(0, v.y)); if (L.ch.kind === 'roller') L.body.setAngularVelocity(0); }
  }
  moverFx() {
    const L = this.L; if (!L.mover) return;
    for (const e of L.mover.ev) {
      const p = L.body.getPosition(), foot = p.y + L.ch.bottom;
      if (e[0] === 'jump') { Sfx.jump(); L.sqv += 3.2; this.parts.puff(p.x, foot, 4, '#fff', 1.5); }
      else if (e[0] === 'hop') { Sfx.hop(); L.sqv += 2.2; }
      else if (e[0] === 'land') { Sfx.land(e[1]); L.sqv -= 6 * e[1]; if (e[1] > 0.45) this.parts.puff(p.x, foot, 5, '#fff', 2); }
    }
    L.mover.ev.length = 0;
  }
  cueFx() {
    const lv = this.level, fx = this.fx;
    if (lv.key) {
      const h = lv.key.holder || '';
      if (h && h !== fx.holder) { Sfx.key(); this.parts.puff(lv.key.x, lv.key.y, 10, PAL.key, 3); }
      fx.holder = h;
    }
    if (lv.door && lv.door.open !== fx.door) { if (lv.door.open) { Sfx.door(); this.parts.puff(lv.door.x, lv.door.y + 1, 14, PAL.key, 3.5); } fx.door = lv.door.open; }
    lv.plates.forEach((p, i) => { if (p.on !== fx.plates[i]) { if (p.on) Sfx.press(); fx.plates[i] = p.on; } });
    if (lv.cargo && lv.cargo.delivered !== fx.delivered) { fx.delivered = lv.cargo.delivered; if (fx.delivered) { Sfx.key(); this.parts.confetti(lv.cargo.x, lv.cargo.y, 30); } }
    const gs = (this.gj || []).map((j) => j[0] + '>' + j[1] + (j[5] ? '#' : '')).sort().join(','), was = fx.glue;
    if (gs !== was) {
      const n0 = was ? was.split(',').length : 0, n1 = gs ? gs.split(',').length : 0;
      if (n1 > n0) Sfx.glue(); else if (n1 < n0) Sfx.unglue(); else Sfx.press();
      const me = this.net.pid, wheel = (this.gj || []).find((j) => j[1] === me && j[4]);
      const mineNow = (this.gj || []).some((j) => j[0] === me || j[1] === me), mineBefore = was.split(',').some((k) => k.split('>').map((x) => x.replace('#', '')).includes(me));
      if (mineNow && !mineBefore) toast(wheel ? 'You\u2019re a wheel! \u2190 \u2192 to roll, tap glue to brake' : 'Glued! Hold glue to let go');
      fx.glue = gs;
    }
    if (lv.cleared !== fx.clear) {
      fx.clear = lv.cleared;
      if (lv.cleared) { Sfx.clear(); this.parts.confetti(this.cam.x, this.cam.y - 4, 90); this.banner('Clear!', this.levelIdx + 1 < LEVELS.length ? 'Next level coming up' : 'That was the last one!', 2800); }
    }
  }
  /* ----- camera & drawing ----- */
  pos(o, alpha) {
    const p = o.body.getPosition(), a = o.body.getAngle();
    if (!o.prev) return { x: p.x, y: p.y, a };
    return { x: o.prev.x + (p.x - o.prev.x) * alpha, y: o.prev.y + (p.y - o.prev.y) * alpha, a: o.prev.a + (a - o.prev.a) * alpha };
  }
  updateCam(dt, alpha) {
    if (this.debugCam) { Object.assign(this.cam, this.debugCam); this.ppm = Math.min(this.cw / this.cam.w, this.chh / (this.cam.w * 9 / 16)); return; }
    const def = this.level.def, pts = [], L = this.L;
    if (L.body && !L.dead && !L.inDoor) pts.push(this.pos(L, alpha));
    for (const r of this.remotes.values()) if (r.body && r.has && !r.hidden()) pts.push(this.pos(r, alpha));
    if (!pts.length) { if (this.level.door) pts.push({ x: this.level.door.x, y: this.level.door.y + 1 }); else pts.push({ x: this.cam.x, y: this.cam.y }); }
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const want = clamp(Math.max(x1 - x0 + 9, (y1 - y0 + 7) * 16 / 9), VIEW_MIN, VIEW_MAX);
    const k = 1 - Math.exp(-dt * 4);
    this.cam.w += (want - this.cam.w) * k;
    const portrait = this.chh > this.cw;
    // landscape shows the whole shared view; portrait zooms in a bit and favours your own character
    this.ppm = portrait ? Math.max(this.cw / this.cam.w, this.chh / (this.cam.w * 1.5)) : Math.min(this.cw / this.cam.w, this.chh / (this.cam.w * 9 / 16));
    const hw = this.cw / 2 / this.ppm, hh = this.chh / 2 / this.ppm;
    let tx = (x0 + x1) / 2, ty = (y0 + y1) / 2 + 1.4;
    if (portrait && L.body && !L.dead && !L.inDoor) { const lp = this.pos(L, alpha); tx = (tx + lp.x * 2) / 3; }
    const b = def.bounds;
    tx = b[1] - b[0] > hw * 2 ? clamp(tx, b[0] + hw - 0.6, b[1] - hw + 0.6) : (b[0] + b[1]) / 2;
    ty = Math.max(ty, def.killY + hh + 1.5);
    const kk = 1 - Math.exp(-dt * 6);
    this.cam.x += (tx - this.cam.x) * kk; this.cam.y += (ty - this.cam.y) * kk;
  }
  renderEmpty() {
    const ctx = this.ctx; ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = PAL.paper; ctx.fillRect(0, 0, this.cw, this.chh);
  }
  render(alpha, dt) {
    const ctx = this.ctx, ppm = this.ppm, lv = this.level, def = lv.def, L = this.L, t = this.time;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = PAL.paper; ctx.fillRect(0, 0, this.cw, this.chh);
    ctx.save();
    ctx.translate(this.cw / 2, this.chh / 2); ctx.scale(ppm, -ppm); ctx.translate(-this.cam.x, -this.cam.y);
    const hw = this.cw / 2 / ppm, hh = this.chh / 2 / ppm;
    drawGrid(ctx, ppm, this.cam.x - hw, this.cam.x + hw, this.cam.y - hh, this.cam.y + hh);
    for (const s of def.signs) worldText(ctx, ppm, s.t, s.x, s.y, s.s || 0.5, PAL.ink, { alpha: 0.72 });
    if (this.levelIdx === 0 && this.net.kind !== 'solo') worldText(ctx, ppm, 'Room code: ' + this.net.code, 7.5, 3.75, 0.55, '#e8453c', { outline: PAL.paper });
    const doorIn = [this.L.inDoor ? 1 : 0].concat([...this.remotes.values()].map((r) => (r.has && r.flags & 8 ? 1 : 0))).reduce((a, b) => a + b, 0);
    if (lv.door) drawDoor(ctx, ppm, lv.door, doorIn, 1 + this.remotes.size, t);
    const ip = (a, b) => (b == null ? a : b + (a - b) * alpha);
    drawGates(ctx, lv.gates.map((g) => Object.assign({}, g, { ox: ip(g.ox, g.pox), oy: ip(g.oy, g.poy) })));
    drawSolids(ctx, this.art);
    drawPlates(ctx, lv.plates);
    drawSpikes(ctx, def.spikes);
    drawLifts(ctx, ppm, lv.lifts.map((o) => Object.assign({}, o, { px: ip(o.px, o.ppx), py: ip(o.py, o.ppy) })));
    drawBlocks(ctx, lv.blocks.map((o) => Object.assign({}, o, { px: ip(o.px, o.ppx), py: ip(o.py, o.ppy) })));
    if (lv.goal) drawGoal(ctx, ppm, lv.goal, !!(lv.cargo && lv.cargo.delivered), t);
    if (lv.cargo) { const c = lv.cargo; drawCargo(ctx, ip(c.x, c.ppx), ip(c.y, c.ppy), ip(c.a, c.pa), c.w, c.h); }
    // players
    const drawn = {};
    for (const r of this.remotes.values()) {
      if (!r.body || !r.has || r.hidden()) continue;
      const p = this.pos(r, alpha); drawn[r.pid] = p;
      const air = !(r.flags & 4);
      r.sq += ((air ? clamp((r.vy || 0) * 0.012, -0.1, 0.12) : 0) - r.sq) * Math.min(1, dt * 12);
      this.drawPlayer(r, p, r.sq, false, dt);
    }
    if (L.body && !L.dead && !L.inDoor) {
      const p = this.pos(L, alpha); drawn[this.net.pid] = p;
      L.sqv += (-140 * L.sq - 13 * L.sqv) * dt; L.sq = clamp(L.sq + L.sqv * dt, -0.3, 0.3);
      const v = L.body.getLinearVelocity(); L.vx = v.x;
      this.drawPlayer(L, p, L.sq, true, dt);
    }
    for (const j of this.gj || []) {
      const pa = drawn[j[0]]; if (!pa || !drawn[j[1]]) continue;
      const cs = Math.cos(pa.a), sn = Math.sin(pa.a);
      drawGlue(ctx, pa.x + j[2] * cs - j[3] * sn, pa.y + j[2] * sn + j[3] * cs, j[4], j[5], t);
    }
    // key
    if (lv.key && !lv.key.used) {
      const K = lv.key, hp = K.holder && drawn[K.holder];
      let kx = K.x, ky = K.y + Math.sin(t * 3) * 0.1;
      if (hp) {
        const o = K.holder === this.net.pid ? L : this.remotes.get(K.holder), face = o ? o.face || 1 : 1, top = o ? o.ch.top : 0.5;
        const tx = hp.x - face * 0.75, ty = hp.y + top + 0.35;
        this.keyPos = this.keyPos ? { x: this.keyPos.x + (tx - this.keyPos.x) * Math.min(1, dt * 10), y: this.keyPos.y + (ty - this.keyPos.y) * Math.min(1, dt * 10) } : { x: tx, y: ty };
        kx = this.keyPos.x; ky = this.keyPos.y;
      } else this.keyPos = null;
      drawKey(ctx, kx, ky, Math.sin(t * 2) * 0.15);
    }
    if (this.nearDoor() && !$('#touch').classList.contains('on')) worldText(ctx, ppm, '↓ to enter', lv.door.x, lv.door.y + 2.95, 0.4, PAL.ink, { outline: PAL.paper });
    this.parts.draw(ctx);
    ctx.restore();
  }
  drawPlayer(o, p, sq, local, dt) {
    const ctx = this.ctx, ch = o.ch;
    o.blinkT -= dt; if (o.blinkT < 0) { o.blink = 1; if (o.blinkT < -0.12) { o.blink = 0; o.blinkT = 2 + Math.random() * 3.5; } }
    const vx = local ? (o.vx || 0) : (o.vx || 0);
    let s = sq;
    if (ch.kind === 'wobbler') s += Math.sin(this.time * 15) * 0.05 * Math.min(1, Math.abs(vx) / 3);
    const bb = Core.charAABB(ch, p.x, p.y, p.a);
    ctx.save();
    ctx.translate(p.x, bb.y0); ctx.scale(1 - s * 0.5, 1 + s); ctx.translate(0, p.y - bb.y0);
    ctx.rotate(p.a);
    drawChar(ctx, ch, o.color, { eyes: o.eyes, look: clamp(vx / 3, -1, 1), blink: o.blink });
    ctx.restore();
    const ty = bb.y1 + 0.38;
    worldText(this.ctx, this.ppm, o.name, p.x, ty, 0.34, shade(o.color, 0.25), { outline: PAL.paper });
    if (local && this.remotes.size) {
      ctx.beginPath(); ctx.moveTo(p.x - 0.12, ty + 0.36); ctx.lineTo(p.x + 0.12, ty + 0.36); ctx.lineTo(p.x, ty + 0.2); ctx.closePath();
      ctx.fillStyle = o.color; ctx.fill();
    }
  }
  /* ----- HUD ----- */
  banner(big, small, ms) {
    const b = $('#banner');
    b.innerHTML = '<b>' + esc(big) + '</b>' + (small ? '<small>' + esc(small) + '</small>' : '');
    b.classList.add('on'); clearTimeout(this.bannerT);
    this.bannerT = setTimeout(() => b.classList.remove('on'), ms || 2000);
  }
  hud() {
    const net = this.net; if (!net) return;
    $('#h-level').textContent = this.levelIdx <= 0 ? (net.kind === 'solo' ? 'Solo practice' : 'Lobby') : this.levelIdx + '. ' + LEVELS[this.levelIdx].name;
    const code = $('#h-code');
    code.style.display = net.kind === 'solo' ? 'none' : '';
    code.innerHTML = 'Room <b style="font-weight:400;letter-spacing:.08em">' + esc(net.code) + '</b>';
    const host = net.meta && net.meta.host;
    $('#h-players').innerHTML = net.order().map((pid) => {
      const p = net.players[pid] || {}, c = safeColor(p.c), r = this.remotes.get(pid);
      const inDoor = pid === net.pid ? this.L && this.L.inDoor : r && r.flags & 8;
      return '<span class="chip' + (inDoor ? ' in' : '') + '"><i style="background:' + tint(c, 0.75) + ';border-color:' + c + '"></i>' + esc(String(p.n || '?').slice(0, 12)) + (pid === host ? crownSvg : '') + '</span>';
    }).join('');
    this.doorSig = this.doorSignature();
    const lobby = this.levelIdx === 0;
    $('#lobby').classList.toggle('on', lobby);
    const isHost = net.isHost();
    $('#lobby-host').style.display = isHost ? '' : 'none';
    $('#lv-start').style.display = isHost ? '' : 'none';
    $('#lobby-wait').style.display = isHost ? 'none' : '';
    $('#lv-name').textContent = this.pickLevel + '. ' + LEVELS[this.pickLevel].name;
  }
  doorSignature() { return (this.L && this.L.inDoor ? '1' : '0') + [...this.remotes.values()].map((r) => (r.flags & 8 ? 1 : 0)).join(''); }
  perFrameUi() {
    const nd = this.nearDoor();
    $('#touch [data-b=d]').classList.toggle('show', nd || !!(this.L && this.L.inDoor));
    if (this.doorSignature() !== this.doorSig) this.hud();
  }
  openMenu() {
    if (!this.net || Modal.isOpen()) return;
    const host = this.net.isHost(), inLevel = this.levelIdx > 0, solo = this.net.kind === 'solo';
    const b = (a, label) => '<button class="btn" data-a="' + a + '">' + label + '</button>';
    Modal.open('<h3>Paused</h3>' + (solo ? '' : '<p>Room ' + esc(this.net.code) + ' · ' + Object.keys(this.net.players).length + ' of 6 players' + (this.net.kind === 'local' ? ' (this device)' : '') + '</p>') +
      '<div class="menu">' + b('resume', 'Resume') + (inLevel ? b('respawn', 'Respawn me') : '') + b('redraw', 'Redraw my character') +
      (host && inLevel ? b('restart', 'Restart level') + b('lobby', solo ? 'Level select' : 'Back to lobby') : '') +
      (solo ? '' : b('invite', 'Invite friends')) + b('sound', 'Sound: ' + (Sfx.on ? 'on' : 'off')) + b('full', 'Full screen') + b('leave', solo ? 'Quit to title' : 'Leave room') + '</div>',
      (c) => c.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]'); if (!a) return;
        const act = a.dataset.a;
        if (act === 'sound') { Sfx.on = !Sfx.on; store.set('sound', Sfx.on); a.textContent = 'Sound: ' + (Sfx.on ? 'on' : 'off'); Sfx.init(); return; }
        if (act === 'full') { const el = document.documentElement; try { if (document.fullscreenElement) document.exitFullscreen(); else if (el.requestFullscreen) el.requestFullscreen().catch(() => toast('Full screen is not available here')); else toast('Full screen is not available here'); } catch (er) {} Modal.close(); return; }
        Modal.close();
        if (act === 'respawn') { if (this.L.body && !this.L.dead) { if (this.L.inDoor) this.exitDoor(); this.die(); } }
        else if (act === 'redraw') Ed.open({ onDone: () => { show('scr-game'); this.setProfile(); }, onCancel: () => show('scr-game') });
        else if (act === 'restart') this.net.setMeta({ seq: this.seq + 1, n: Object.keys(this.net.players).length });
        else if (act === 'lobby') this.net.setMeta({ level: 0, seq: this.seq + 1, fin: 0 });
        else if (act === 'invite') this.invite();
        else if (act === 'leave') this.leave();
      }));
  }
  inviteLink() { return location.origin + location.pathname + '?room=' + this.net.code; }
  invite(first) {
    if (!this.net || this.net.kind === 'solo') return;
    const local = this.net.kind === 'local';
    Modal.open('<h3>' + (first ? 'Room ready!' : 'Invite friends') + '</h3>' +
      '<p>' + (local ? 'This is a same-device test room. Open this page in another tab or window and join with this code:' : 'Friends join with this code, or open the link:') + '</p>' +
      '<div class="code-in" style="border-style:dashed">' + esc(this.net.code) + '</div>' +
      (local ? '' : '<input class="link-in" readonly value="' + esc(this.inviteLink()) + '">') +
      '<div class="row">' + (local ? '' : '<button class="btn" data-a="copy">Copy link</button>' + (navigator.share ? '<button class="btn" data-a="share">Share</button>' : '')) + '<button class="btn primary" data-a="ok">Let’s play</button></div>',
      (c) => c.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]'); if (!a) return;
        if (a.dataset.a === 'copy') { navigator.clipboard.writeText(this.inviteLink()).then(() => toast('Link copied'), () => { const i = c.querySelector('.link-in'); i.select(); toast('Select the link and copy it'); }); }
        else if (a.dataset.a === 'share') navigator.share({ title: 'Doodle Park', text: 'Join my Doodle Park room ' + this.net.code, url: this.inviteLink() }).catch(() => {});
        else Modal.close();
      }));
  }
}
const game = new Game();

/* ---------------- wiring ---------------- */
function needChar(then) {
  if (me) return then();
  Ed.open({ onDone: then, onCancel: () => Title.open() });
}
function askCode(prefill) {
  Modal.open('<h3>Join a room</h3><p>Type the 4-letter room code' + (ONLINE ? '' : ' (rooms on this device only until Firebase is set up)') + '.</p>' +
    '<input class="code-in" id="code-in" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" autofocus value="' + esc(prefill || '') + '">' +
    '<div class="row"><button class="btn" data-a="x">Cancel</button><button class="btn primary" data-a="go">Join</button></div>',
    (c) => {
      const inp = c.querySelector('#code-in');
      inp.addEventListener('input', () => { inp.value = inp.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
      const go = () => { const code = inp.value.trim().toUpperCase(); if (code.length !== 4) { inp.focus(); return; } Modal.close(); game.enter(ONLINE ? 'online' : 'local', code); };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      c.querySelector('[data-a=go]').onclick = go; c.querySelector('[data-a=x]').onclick = () => Modal.close();
    });
}
$('#b-create').onclick = () => needChar(() => game.enter(ONLINE ? 'online' : 'local'));
$('#b-join').onclick = () => needChar(() => { Title.open(); askCode(); });
$('#b-solo').onclick = () => needChar(() => game.enter('solo'));
$('#b-edit').onclick = () => Ed.open({ onDone: () => Title.open(), onCancel: () => Title.open() });
$('#h-menu').onclick = () => game.openMenu();
$('#h-code').onclick = () => game.invite();
$('#rotate-x').onclick = () => { $('#rotate').classList.remove('on'); store.set('rotOk', true); };
$('#lv-prev').onclick = () => { game.pickLevel = game.pickLevel <= 1 ? LEVELS.length - 1 : game.pickLevel - 1; store.set('pick', game.pickLevel); game.hud(); };
$('#lv-next').onclick = () => { game.pickLevel = game.pickLevel >= LEVELS.length - 1 ? 1 : game.pickLevel + 1; store.set('pick', game.pickLevel); game.hud(); };
$('#lv-start').onclick = () => { if (game.net && game.net.isHost()) game.net.setMeta({ level: game.pickLevel, seq: game.seq + 1, n: Object.keys(game.net.players).length, fin: 0 }); };
addEventListener('beforeunload', () => { if (game.net) { try { game.net.leave(); } catch (e) {} } });
document.addEventListener('pointerdown', () => Sfx.init(), { passive: true });

Ed.init();
(function boot() {
  const q = new URLSearchParams(location.search).get('room') || (/^#[A-Za-z0-9]{4}$/.test(location.hash) ? location.hash.slice(1) : '');
  const code = (q || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  if (code.length === 4) needChar(() => { Title.open(); game.enter(ONLINE ? 'online' : 'local', code); });
  else if (!me) Ed.open({ onDone: () => Title.open() });
  else Title.open();
})();
// handy for debugging from the browser console
window.DoodlePark = { game, Core, LEVELS, Ed };
