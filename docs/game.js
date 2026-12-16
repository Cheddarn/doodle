/* Doodle Park: co-op physics puzzle game. Physics by planck.js (MIT).
   Source files are concatenated by tools/build.py: core, levels, render, net, app. */
(function () {
'use strict';
/* =====================================================================
   CORE: shape recognition, movement physics, level world, host logic.
   No DOM in here, so it also runs in Node for tests.
   ===================================================================== */
function makeCore(planck) {
  'use strict';
  const V = (x, y) => new planck.Vec2(x, y);
  const G = 30;          // gravity (m/s²)
  const STEP = 1 / 60;   // physics step
  const A0 = 1.0;        // every character is normalised to this area (m²)
  const PI = Math.PI, TAU = PI * 2;
  const CAT = { WORLD: 1, PLAYER: 2, OBJ: 4 };
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const wrapA = (a) => { a = (a + PI) % TAU; if (a < 0) a += TAU; return a - PI; };
  const r3 = (v) => Math.round(v * 1000) / 1000;

  /* ------------------------------------------------------------------
     Geometry helpers (points are [x, y], y up)
     ------------------------------------------------------------------ */
  function area(p) {
    let a = 0;
    for (let i = 0, n = p.length; i < n; i++) { const q = p[i], r = p[(i + 1) % n]; a += q[0] * r[1] - r[0] * q[1]; }
    return a / 2;
  }
  function perim(p) {
    let s = 0;
    for (let i = 0, n = p.length; i < n; i++) { const q = p[i], r = p[(i + 1) % n]; s += Math.hypot(r[0] - q[0], r[1] - q[1]); }
    return s;
  }
  function centroid(p) {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0, n = p.length; i < n; i++) {
      const q = p[i], r = p[(i + 1) % n], c = q[0] * r[1] - r[0] * q[1];
      a += c; cx += (q[0] + r[0]) * c; cy += (q[1] + r[1]) * c;
    }
    if (Math.abs(a) < 1e-9) {
      let sx = 0, sy = 0; for (const q of p) { sx += q[0]; sy += q[1]; }
      return [sx / p.length, sy / p.length];
    }
    return [cx / (3 * a), cy / (3 * a)];
  }
  function bbox(p) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of p) {
      if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0];
      if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1];
    }
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
  }
  function hull(pts) {
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    up.pop(); lo.pop();
    return lo.concat(up); // counter-clockwise
  }
  function resample(p, n, closed) {
    const pts = closed ? p.concat([p[0]]) : p;
    const seg = []; let L = 0;
    for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(d); L += d; }
    const out = [], step = L / (closed ? n : n - 1);
    let si = 0, acc = 0;
    for (let k = 0; k < n; k++) {
      const t0 = k * step;
      while (si < seg.length - 1 && acc + seg[si] < t0) { acc += seg[si]; si++; }
      const t = seg[si] > 0 ? clamp((t0 - acc) / seg[si], 0, 1) : 0;
      const a = pts[si], b = pts[si + 1];
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    return out;
  }
  function minRect(h) {
    let best = null;
    for (let i = 0, n = h.length; i < n; i++) {
      const a = h[i], b = h[(i + 1) % n];
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const c = Math.cos(-ang), s = Math.sin(-ang);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const q of h) {
        const x = q[0] * c - q[1] * s, y = q[0] * s + q[1] * c;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      const ar = (x1 - x0) * (y1 - y0);
      if (!best || ar < best.area) {
        const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, cb = Math.cos(ang), sb = Math.sin(ang);
        best = { area: ar, w: x1 - x0, h: y1 - y0, ang, cx: mx * cb - my * sb, cy: mx * sb + my * cb };
      }
    }
    // keep the rotation as small as possible (-45°..45°)
    let { ang, w, h: hh } = best;
    while (ang > PI / 4) { ang -= PI / 2; [w, hh] = [hh, w]; }
    while (ang <= -PI / 4) { ang += PI / 2; [w, hh] = [hh, w]; }
    return Object.assign(best, { ang, w, h: hh });
  }
  function rdp(pts, eps) {
    if (pts.length < 3) return pts.slice();
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const A = pts[a], B = pts[b], dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy) || 1e-9;
      let md = -1, mi = -1;
      for (let i = a + 1; i < b; i++) {
        const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + B[0] * A[1] - B[1] * A[0]) / L;
        if (d > md) { md = d; mi = i; }
      }
      if (md > eps) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
    }
    return pts.filter((_, i) => keep[i]);
  }
  // Visvalingam simplification of a closed polygon
  function simplifyPoly(poly, maxV, minEdge) {
    const p = poly.slice();
    const tri = (a, b, c) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    const d = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
    while (p.length > 3) {
      const n = p.length;
      let short = false, mi = -1, ms = Infinity;
      for (let i = 0; i < n; i++) {
        const a = p[(i - 1 + n) % n], b = p[i], c = p[(i + 1) % n];
        const s = Math.min(d(a, b), d(b, c)) < minEdge;
        if (s) short = true;
        const sc = tri(a, b, c) * (s ? 0.001 : 1);
        if (sc < ms) { ms = sc; mi = i; }
      }
      if (n <= maxV && !short && ms > 1e-7) break;
      p.splice(mi, 1);
    }
    return p;
  }
  function chord(poly, y) {
    const xs = [];
    for (let i = 0, n = poly.length; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n];
      if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
    }
    if (xs.length < 2) return { w: 0, c: 0 };
    const x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
    return { w: x1 - x0, c: (x0 + x1) / 2 };
  }
  function cornersOf(h) {
    const N = 64, K = 4, p = resample(h, N, true), t = new Array(N);
    for (let i = 0; i < N; i++) {
      const a = p[(i - K + N) % N], b = p[i], c = p[(i + K) % N];
      const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
      t[i] = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
    }
    const cs = [];
    for (let i = 0; i < N; i++) {
      if (t[i] < 0.75) continue;
      let ok = true;
      for (let j = 1; j <= K && ok; j++) if (t[(i + j) % N] > t[i] || t[(i - j + N) % N] >= t[i]) ok = false;
      if (ok) cs.push(p[i]);
    }
    return cs;
  }
  function closeStroke(p, diag) {
    const n = p.length, s = p[0];
    let bi = n - 1, bd = Infinity;
    for (let i = Math.floor(n * 0.7); i < n; i++) {
      const dd = Math.hypot(p[i][0] - s[0], p[i][1] - s[1]);
      if (dd < bd) { bd = dd; bi = i; }
    }
    return bd < diag * 0.15 ? p.slice(0, bi + 1) : p;
  }

  /* ------------------------------------------------------------------
     Character kinds
     ------------------------------------------------------------------ */
  const KINDS = {
    roller:  { name: 'Roller',  shape: 'Circle',   jump: 11.6, fric: 1.0, rest: 0.12, blurb: 'Rolls everywhere. Fast and bouncy, but hard to stop.' },
    hopper:  { name: 'Hopper',  shape: 'Square',   jump: 12.6, fric: 0.9, rest: 0,    blurb: 'Can only move by hopping. Flat and steady: the best base for stacking.' },
    flipper: { name: 'Flipper', shape: 'Triangle', jump: 11.3, fric: 1.1, rest: 0,    blurb: 'Tumbles corner over corner. Grips slopes well.' },
    clinger: { name: 'Clinger', shape: 'Star',     jump: 11.3, fric: 0.9, rest: 0,    blurb: 'Grabs walls: slides down slowly and can wall-jump.' },
    wobbler: { name: 'Wobbler', shape: 'Blob',     jump: 11.6, fric: 0.9, rest: 0,    blurb: 'Walks with a jiggle. The all-rounder.' },
  };

  /* ------------------------------------------------------------------
     Drawing analysis: strokes (canvas coords, y down) -> character
     ------------------------------------------------------------------ */
  function analyze(rawStrokes, minDiag) {
    const strokes = rawStrokes.filter((s) => s && s.length >= 2);
    if (!strokes.length) return { error: 'Draw your character’s body as one closed shape.' };
    let body = strokes[0].map((q) => [q[0], -q[1]]);
    const b0 = bbox(body), diag = Math.hypot(b0.w, b0.h);
    if (body.length < 6 || diag < (minDiag || 0)) return { error: 'Draw a bigger shape.' };
    body = closeStroke(body, diag);
    const H = hull(body);
    if (H.length < 3) return { error: 'Draw a closed shape.' };
    const Ah = area(H), mr = minRect(H);
    if (Math.min(mr.w, mr.h) < 0.14 * Math.max(mr.w, mr.h) || Ah < diag * diag * 0.02)
      return { error: 'That looks like a line. Draw a closed shape.' };
    const As = Math.abs(area(body)), Ph = perim(H);
    const m = { circ: 4 * PI * Ah / (Ph * Ph), fill: Ah / (mr.w * mr.h), conc: As / Ah, cs: cornersOf(H).length };
    let kind;
    if (m.conc < 0.72) kind = 'clinger';
    else if ((m.cs === 3 && m.fill < 0.7) || (m.cs < 3 && m.fill < 0.64)) kind = 'flipper';
    else if (m.cs === 4 && m.fill > 0.72) kind = 'hopper';
    else if ((m.cs === 0 && m.circ > 0.8) || (m.cs <= 1 && m.circ > 0.9)) kind = 'roller';
    else if (m.fill > 0.86 && m.cs >= 3) kind = 'hopper';
    else if (m.circ > 0.905) kind = 'roller';
    else kind = 'wobbler';
    const ch = buildChar(kind, H, mr, strokes);
    ch.metrics = m;
    return ch;
  }

  function buildChar(kind, H, mr, strokes) {
    const R = Math.sqrt(A0 / PI);
    let cx, cy, th = 0, sx, sy;
    const hb = bbox(H);
    if (kind === 'roller') {
      cx = (hb.x0 + hb.x1) / 2; cy = (hb.y0 + hb.y1) / 2;
      sx = 2 * R / hb.w; sy = 2 * R / hb.h;
      const k = Math.sqrt(sx * sy); sx = clamp(sx, k / 1.6, k * 1.6); sy = clamp(sy, k / 1.6, k * 1.6);
    } else {
      if (kind === 'hopper') { th = mr.ang; cx = mr.cx; cy = mr.cy; } else { [cx, cy] = centroid(H); }
      sx = sy = Math.sqrt(A0 / area(H));
    }
    const c = Math.cos(-th), s = Math.sin(-th);
    let T = (q) => { const x = q[0] - cx, y = q[1] - cy; return [(x * c - y * s) * sx, (x * s + y * c) * sy]; };
    let h2 = H.map(T);
    if (kind === 'flipper') {
      // rotate a little so the side facing down is flat
      const sp = simplifyPoly(h2, 3, 0.05);
      let best = null;
      for (let i = 0; i < sp.length; i++) {
        const a = sp[i], b = sp[(i + 1) % sp.length];
        const nAng = Math.atan2(b[1] - a[1], b[0] - a[0]) - PI / 2;
        const dev = wrapA(nAng + PI / 2);
        if (!best || Math.abs(dev) < Math.abs(best)) best = dev;
      }
      if (best !== null && Math.abs(best) < PI / 3) {
        const rc = Math.cos(-best), rs = Math.sin(-best), T0 = T;
        T = (q) => { const p = T0(q); return [p[0] * rc - p[1] * rs, p[0] * rs + p[1] * rc]; };
        h2 = H.map(T);
      }
    }
    if (kind !== 'roller') {
      const b2 = bbox(h2), ext = Math.max(b2.w, b2.h);
      if (ext > 1.9) { const k = 1.9 / ext, T1 = T; T = (q) => { const p = T1(q); return [p[0] * k, p[1] * k]; }; h2 = H.map(T); }
    }
    let body;
    if (kind === 'roller') body = { t: 'c', r: r3(R) };
    else {
      let poly = simplifyPoly(h2, 8, 0.09);
      if (area(poly) < 0) poly.reverse();
      body = { t: 'p', v: poly.map((q) => [r3(q[0]), r3(q[1])]) };
    }
    const local = strokes.map((st) => rdp(st.map((q) => T([q[0], -q[1]])), 0.012).map((q) => [r3(q[0]), r3(q[1])]));
    return finishChar({ kind, body, strokes: local });
  }

  function eyesFor(body) {
    if (body.t === 'c') return { x: 0, y: body.r * 0.3, dx: body.r * 0.34 };
    const v = body.v, bb = bbox(v);
    let maxW = 0;
    for (let y = bb.y0 + 0.02; y < bb.y1; y += 0.02) maxW = Math.max(maxW, chord(v, y).w);
    let ye = bb.y0 + bb.h * 0.5;
    for (let y = bb.y1 - 0.02; y > bb.y0; y -= 0.02) { if (chord(v, y).w >= maxW * 0.55) { ye = y - 0.15; break; } }
    ye = clamp(ye, bb.y0 + bb.h * 0.35, bb.y1 - 0.15);
    const ch = chord(v, ye);
    return { x: ch.c, y: ye, dx: clamp(ch.w * 0.2, 0.08, 0.2) };
  }
  function finishChar(ch) {
    const K = KINDS[ch.kind] || KINDS.wobbler;
    if (!KINDS[ch.kind]) ch.kind = 'wobbler';
    if (ch.body.t === 'c') { ch.top = ch.body.r; ch.bottom = -ch.body.r; ch.hw = ch.body.r; }
    else { const b = bbox(ch.body.v); ch.top = b.y1; ch.bottom = b.y0; ch.hw = Math.max(-b.x0, b.x1); }
    ch.eyes = eyesFor(ch.body);
    ch.name = K.name; ch.shape = K.shape; ch.blurb = K.blurb;
    if (ch.kind === 'hopper' && ch.body.t === 'p') {
      const b = bbox(ch.body.v); if (Math.max(b.w, b.h) / Math.min(b.w, b.h) > 1.3) ch.shape = 'Rectangle';
    }
    return ch;
  }

  // compact encoding for the network / storage
  const enc = (pts) => pts.map((q) => q[0] + ',' + q[1]).join(' ');
  const dec = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).map((t) => { const a = t.split(','); return [+a[0] || 0, +a[1] || 0]; });
  function encodeChar(ch) {
    return { k: ch.kind, b: ch.body.t === 'c' ? 'c:' + ch.body.r : 'p:' + enc(ch.body.v), d: ch.strokes.map(enc) };
  }
  function decodeChar(o) {
    try {
      const b = String(o.b || '');
      let body;
      if (b.startsWith('c:')) body = { t: 'c', r: clamp(+b.slice(2) || 0.56, 0.3, 0.9) };
      else {
        const v = dec(b.slice(2));
        if (v.length < 3) throw 0;
        body = { t: 'p', v };
      }
      const d = Array.isArray(o.d) ? o.d : (o.d ? Object.values(o.d) : []);
      return finishChar({ kind: o.k, body, strokes: d.map(dec).filter((s) => s.length >= 2) });
    } catch (e) {
      return finishChar({ kind: 'roller', body: { t: 'c', r: 0.564 }, strokes: [] });
    }
  }

  /* ------------------------------------------------------------------
     Physics bodies
     ------------------------------------------------------------------ */
  function createPlayerBody(world, ch, x, y, kinematic, userData) {
    const k = ch.kind, K = KINDS[k];
    const body = world.createBody({
      type: kinematic ? 'kinematic' : 'dynamic', position: V(x, y), allowSleep: false,
      fixedRotation: !kinematic && (k === 'wobbler' || k === 'clinger'),
      angularDamping: k === 'roller' ? 0.1 : 0.4,
    });
    const shape = ch.body.t === 'c' ? new planck.Circle(ch.body.r) : new planck.Polygon(ch.body.v.map((q) => V(q[0], q[1])));
    body.createFixture(shape, { density: 1, friction: K.fric, restitution: K.rest, filterCategoryBits: CAT.PLAYER, userData: { type: 'player' } });
    body.setUserData(Object.assign({ type: 'player' }, userData || {}, { ch }));
    return body;
  }
  function charAABB(ch, x, y, a) {
    if (ch.body.t === 'c') { const r = ch.body.r; return { x0: x - r, x1: x + r, y0: y - r, y1: y + r }; }
    const c = Math.cos(a), s = Math.sin(a);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const q of ch.body.v) {
      const px = x + q[0] * c - q[1] * s, py = y + q[0] * s + q[1] * c;
      if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
    }
    return { x0, x1, y0, y1 };
  }

  /* ------------------------------------------------------------------
     Mover: turns input into shape-specific physical movement
     ------------------------------------------------------------------ */
  class Mover {
    constructor(body, ch) {
      this.b = body; this.ch = ch; this.k = ch.kind; this.K = KINDS[ch.kind];
      this.t = 0; this.gT = -9; this.jT = -9; this.lastJump = -9; this.lastHop = -9; this.cut = true;
      this.grounded = false; this.wasG = false; this.gTime = 0; this.airT = 0; this.minVy = 0;
      this.gBody = null; this.support = null; this.wall = 0; this.lockT = 0; this.lockDir = 0;
      this.ev = [];
    }
    sense() {
      const b = this.b;
      let g = false, gb = null, gny = 0, gnx = 0, wall = 0, fl = false, fr = false, pl = false, pr = false;
      for (let ce = b.getContactList(); ce; ce = ce.next) {
        const c = ce.contact;
        if (!c.isTouching() || !c.isEnabled()) continue;
        const fa = c.getFixtureA(), fb = c.getFixtureB();
        if (fa.isSensor() || fb.isSensor()) continue;
        const wm = c.getWorldManifold(null);
        if (!wm || !wm.pointCount) continue;
        let nx = wm.normal.x, ny = wm.normal.y;
        if (fa.getBody() === b) { nx = -nx; ny = -ny; } // now points from the other body toward me
        const ou = ce.other.getUserData(), isP = ou && ou.type === 'player';
        // another player's shoulder isn't a slope to walk up: only their top counts as ground
        if (ny > (isP ? 0.75 : 0.5)) { g = true; if (ny > gny) { gny = ny; gnx = nx; gb = ce.other; } }
        else {
          if (Math.abs(nx) > 0.75 && ny > -0.3) wall = nx > 0 ? -1 : 1;
          if (ny > -0.5) {
            if (nx > 0.3) { fl = true; if (isP) pl = true; } else if (nx < -0.3) { fr = true; if (isP) pr = true; }
          }
        }
      }
      this.frontL = fl; this.frontR = fr; this.plL = pl; this.plR = pr;
      if (g && gb) { // moving away from the ground (just jumped / bounced)? then we're not grounded
        const v = b.getLinearVelocity(), gv = gb.getLinearVelocity();
        if ((v.x - gv.x) * gnx + (v.y - gv.y) * gny > 1.5) g = false;
      }
      this.grounded = g; this.gBody = g ? gb : null; this.wall = wall; this.gnx = g ? gnx : 0; this.gny = g ? gny : 1;
      const ud = gb && gb.getUserData();
      this.support = ud && ud.type === 'player' ? gb : null;
    }
    // is there a wall/crate/player right in front of me? (floors and slopes don't count)
    probe(dir, reach) {
      const b = this.b, p = b.getPosition(), W = b.getWorld();
      const bb = charAABB(this.ch, p.x, p.y, b.getAngle());
      let hit = null;
      for (const y of [p.y, bb.y0 + 0.22]) {
        W.rayCast(V(p.x, y), V((dir > 0 ? bb.x1 : bb.x0) + dir * reach, y), (f, pt, n) => {
          if (f.getBody() === b || f.isSensor() || Math.abs(n.x) < 0.6) return -1;
          const ud = f.getBody().getUserData();
          hit = { player: !!(ud && ud.type === 'player') };
          return 0;
        });
        if (hit) break;
      }
      return hit;
    }
    step(dt, inp) {
      const b = this.b, k = this.k, K = this.K;
      this.t += dt;
      this.sense();
      const lv = b.getLinearVelocity();
      let vx = lv.x, vy = lv.y, w = b.getAngularVelocity();
      const m = b.getMass(), I = b.getInertia();
      let dir = inp.dir || 0;
      if (this.lockT > 0) { this.lockT -= dt; dir = this.lockDir; }
      const gr = this.gBody ? this.gBody.getLinearVelocity() : { x: 0, y: 0 };
      const gv = { x: clamp(gr.x, -10, 10), y: clamp(gr.y, -10, 10) };
      if (this.grounded) {
        if (!this.wasG && this.airT > 0.15) this.ev.push(['land', clamp(-this.minVy / 16, 0.15, 1)]);
        this.gT = this.t; this.airT = 0; this.minVy = 0; this.gTime += dt;
      } else { this.airT += dt; this.gTime = 0; this.minVy = Math.min(this.minVy, vy); }
      this.wasG = this.grounded;
      if (inp.jumpPressed) this.jT = this.t;

      // ----- jump (all kinds)
      let jumped = false;
      const buf = k === 'hopper' ? 0.5 : 0.15;
      if (this.t - this.gT < 0.1 && this.t - this.jT < buf && this.t - this.lastJump > 0.22) {
        vy = Math.max(gv.y, 0) + K.jump;
        if (k === 'hopper' && dir) vx = dir * 5.4 + gv.x * 0.5;
        jumped = true; this.lastJump = this.t; this.jT = -9; this.cut = false; this.ev.push(['jump']);
      } else if (k === 'clinger' && !this.grounded && this.wall && this.t - this.jT < 0.1 && this.t - this.lastJump > 0.18) {
        vy = K.jump * 0.95; vx = -this.wall * 6.6; this.lockDir = -this.wall; this.lockT = 0.17;
        jumped = true; this.lastJump = this.t; this.jT = -9; this.cut = false; this.ev.push(['jump']);
        dir = this.lockDir;
      }
      if (!inp.jump && !this.cut && vy > 2 && this.t - this.lastJump < 0.4) { vy *= 0.55; this.cut = true; }

      // ----- shape specific movement
      if (k === 'roller') {
        const R = this.ch.body.r || 0.56;
        if (dir && this.grounded && (dir > 0 ? this.plR : this.plL)) {
          w *= Math.pow(0.05, dt); b.setAngularVelocity(w); // don't roll up the player in front
        } else if (dir) {
          const tw = -dir * 8.6 / R;
          b.applyTorque(clamp((tw - w) * I * 14, -22 * m, 22 * m), true);
          if (!this.grounded && vx * dir < 7.5) vx += dir * 14 * dt;
        } else if (this.grounded) {
          const f = Math.pow(0.004, dt);
          w *= f; vx = gv.x + (vx - gv.x) * f;
          b.setAngularVelocity(w);
        }
      } else if (k === 'hopper') {
        const near = this.grounded && dir && !jumped ? (dir > 0 ? this.frontR : this.frontL) || this.probe(dir, 0.9) : null;
        if (near) {
          // something right in front: shuffle up to it and shove, instead of hopping over it
          vx = (dir > 0 ? this.plR : this.plL) ? gv.x : dir * 2.6 + gv.x;
        } else if (this.grounded && dir && !jumped && this.gTime > 0.05 && this.t - this.lastHop > 0.15 && this.t - this.jT > buf) {
          vx = dir * 4.4 + gv.x * 0.5; vy = Math.max(gv.y, 0) + 6.8;
          b.setAngularVelocity(0); w = 0;
          this.lastHop = this.t; this.ev.push(['hop']);
        }
        if (!this.grounded) {
          if (dir && vx * dir < 5.2) vx += dir * 16 * dt;
          b.applyTorque((-wrapA(b.getAngle()) * 70 - w * 12) * I, true);
        }
      } else if (k === 'flipper') {
        if (dir) {
          if (this.grounded && ((dir > 0 ? this.frontR : this.frontL) || this.probe(dir, 0.6))) {
            vx = (dir > 0 ? this.plR : this.plL) ? gv.x : dir * 2.6 + gv.x; // shove what's in front instead of tumbling over it
            b.setAngularVelocity(w * 0.8);
          } else if (this.grounded) {
            const tmax = m * G * (this.ch.hw || 0.7) * 1.5;
            b.applyTorque(clamp((-dir * 7 - w) * I * 30, -tmax, tmax), true);
            b.applyForceToCenter(V(dir * 5 * m, 0), true);
          } else {
            if (vx * dir < 5.6) vx += dir * 15 * dt;
            if (w * -dir < 5) b.applyTorque(-dir * 30 * I, true);
          }
        }
      } else { // wobbler & clinger: walking
        const maxV = k === 'clinger' ? 5.6 : 6.4;
        if (this.grounded && !jumped) {
          // walk along the surface (so slopes work), relative to whatever we stand on
          const tx = this.gny, ty = -this.gnx;
          const along = (vx - gv.x) * tx + (vy - gv.y) * ty;
          const nv = along + clamp(dir * maxV - along, -80 * dt, 80 * dt);
          vx = gv.x + tx * nv; vy = gv.y + ty * nv + (dir ? 0 : Math.min(0, vy - gv.y));
        } else if (dir) vx += clamp(dir * maxV - vx, -42 * dt, 42 * dt);
        if (k === 'clinger' && !this.grounded && this.wall && dir === this.wall && vy < -2.2) vy = -2.2;
      }

      // ----- stacking assist: standing on another player keeps you balanced
      if (this.support && !dir && !jumped) {
        const sp = this.support.getPosition(), sv = this.support.getLinearVelocity(), p = b.getPosition();
        vx += ((sv.x - vx) * 10 + clamp((sp.x - p.x) * 8, -4, 4)) * dt;
        if (k === 'hopper' || k === 'flipper') b.applyTorque((-wrapA(b.getAngle()) * 30 - w * 6) * I, true);
        if (k === 'roller') b.setAngularVelocity(b.getAngularVelocity() * Math.pow(0.02, dt));
      }
      // walking into another player just stops you (no squeezing up over their shoulder)
      if (k !== 'roller' && this.grounded && ((vx > gv.x && this.plR) || (vx < gv.x && this.plL))) vx = gv.x;
      if (vy < -24) vy = -24;
      b.setLinearVelocity(V(vx, vy));
      return jumped;
    }
  }

  function bodyGrounded(body) {
    for (let ce = body.getContactList(); ce; ce = ce.next) {
      const c = ce.contact;
      if (!c.isTouching() || !c.isEnabled()) continue;
      const wm = c.getWorldManifold(null);
      if (!wm || !wm.pointCount) continue;
      let ny = wm.normal.y;
      if (c.getFixtureA().getBody() === body) ny = -ny;
      if (ny > 0.5) return true;
    }
    return false;
  }

  /* ------------------------------------------------------------------
     Glue (runs on the host). Players stick together into one physical
     team. A circle becomes a WHEEL on a free axle: it keeps spinning and
     only its own player's left/right turns it, so a car needs its wheel
     players to roll together. Any other pair is welded rigid.
     ------------------------------------------------------------------ */
  const WHEEL_SPEED = 11, WHEEL_TORQUE = 15, WHEEL_IDLE = 1.2, WHEEL_LOCK = 12;
  class Glue {
    constructor(world) { this.world = world; this.joints = []; this.jumpCd = {}; }
    has(pid) { return this.joints.some((g) => g.a === pid || g.b === pid); }
    pids() { const s = new Set(); for (const g of this.joints) { s.add(g.a); s.add(g.b); } return s; }
    groups() {
      const parent = {};
      const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
      for (const g of this.joints) {
        if (!(g.a in parent)) parent[g.a] = g.a;
        if (!(g.b in parent)) parent[g.b] = g.b;
        parent[find(g.a)] = find(g.b);
      }
      const out = {};
      for (const p in parent) { const r = find(p); (out[r] = out[r] || []).push(p); }
      return Object.values(out);
    }
    groupSize(pid) { for (const g of this.groups()) if (g.includes(pid)) return g.length; return 1; }
    // P: pid -> { body, ch } for every player that can glue right now
    // tap glue: stick to whoever you touch. A wheel that taps again glues itself tight (brake) or lets itself roll.
    tap(pid, P) {
      const mine = this.joints.filter((g) => g.wheel === pid);
      if (mine.length) { const lock = !mine[0].locked; for (const g of mine) g.locked = lock; return lock ? 'brake' : 'roll'; }
      if (this.has(pid)) { this.release(pid); return 'off'; }
      return this.toggle(pid, P);
    }
    toggle(pid, P) {
      if (this.has(pid)) { this.release(pid); return 'off'; }
      const me = P[pid]; if (!me) return null;
      const mp = me.body.getPosition(), mb = charAABB(me.ch, mp.x, mp.y, me.body.getAngle());
      let best = null, bd = Infinity;
      for (const q in P) {
        if (q === pid) continue;
        const o = P[q], op = o.body.getPosition(), ob = charAABB(o.ch, op.x, op.y, o.body.getAngle());
        const gap = Math.max(ob.x0 - mb.x1, mb.x0 - ob.x1, ob.y0 - mb.y1, mb.y0 - ob.y1);
        if (gap > 0.25) continue;
        // a circle would rather become a wheel on a body than an axle on another circle
        const d = Math.hypot(op.x - mp.x, op.y - mp.y) + (me.ch.kind === 'roller' && o.ch.kind === 'roller' ? 5 : 0);
        if (d < bd) { bd = d; best = q; }
      }
      if (!best) return null;
      const o = P[best], meW = me.ch.kind === 'roller', oW = o.ch.kind === 'roller';
      let A, B, a, b, wheel = null, j, anchorW;
      if (meW || oW) {
        wheel = meW ? pid : best;
        const W_ = meW ? me : o, H_ = meW ? o : me;
        A = H_; B = W_; a = meW ? best : pid; b = wheel;
        const c = B.body.getPosition(); anchorW = V(c.x, c.y);
        j = new planck.RevoluteJoint({ enableMotor: true, maxMotorTorque: WHEEL_IDLE, motorSpeed: 0 }, A.body, B.body, anchorW);
      } else {
        A = me; B = o; a = pid; b = best;
        const pa = A.body.getPosition(), pb = B.body.getPosition();
        anchorW = V((pa.x + pb.x) / 2, (pa.y + pb.y) / 2);
        j = new planck.WeldJoint({}, A.body, B.body, anchorW);
      }
      this.world.createJoint(j);
      const la = A.body.getLocalPoint(anchorW);
      this.joints.push({ a, b, j, wheel, lax: la.x, lay: la.y });
      return best;
    }
    release(pid) {
      for (const g of this.joints) if (g.a === pid || g.b === pid) { try { this.world.destroyJoint(g.j); } catch (e) {} }
      this.joints = this.joints.filter((g) => g.a !== pid && g.b !== pid);
    }
    clear() { for (const g of this.joints) { try { this.world.destroyJoint(g.j); } catch (e) {} } this.joints = []; }
    // P: pid -> { body, dir, jump }
    control(dt, P) {
      const wheels = new Set(), groups = this.groups();
      for (const g of this.joints) if (g.wheel) wheels.add(g.wheel);
      for (const grp of groups) {
        // every wheel is spun only by its own player; the team goes full speed only when all wheels roll the same way
        const mine = this.joints.filter((g) => g.wheel && grp.includes(g.wheel));
        const ws = [...new Set(mine.map((g) => g.wheel))];
        for (const g of mine) {
          const d = g.locked ? 0 : P[g.wheel] ? P[g.wheel].dir : 0;
          const agree = d ? ws.filter((w) => P[w] && P[w].dir === d && !this.joints.some((h) => h.wheel === w && h.locked)).length / ws.length : 0;
          g.j.setMotorSpeed(-d * WHEEL_SPEED * agree);
          g.j.setMaxMotorTorque(g.locked ? WHEEL_LOCK : d ? WHEEL_TORQUE * (0.5 + 0.5 * agree) : WHEEL_IDLE);
        }
      }
      for (const grp of groups) {
        let grounded = false, jumpers = 0, dirs = 0, n = 0;
        for (const pid of grp) {
          const p = P[pid]; if (!p) continue; n++;
          if (bodyGrounded(p.body)) grounded = true;
          if (p.jump) jumpers++;
          dirs += p.dir || 0;
          if (!wheels.has(pid) && p.dir) p.body.applyForceToCenter(V(p.dir * 9 * p.body.getMass(), 0), true); // bodies can only nudge
        }
        const key = grp.slice().sort().join('|');
        this.jumpCd[key] = (this.jumpCd[key] || 0) - dt;
        if (n && grounded && jumpers > 0 && jumpers * 2 >= n && this.jumpCd[key] <= 0) {
          for (const pid of grp) {
            const b = P[pid] && P[pid].body; if (!b) continue;
            const v = b.getLinearVelocity();
            b.setLinearVelocity(V(v.x + (dirs / n) * 2.5, Math.max(v.y, 0) + 9));
          }
          this.jumpCd[key] = 0.6;
        }
      }
    }
    snapshot() { return this.joints.map((g) => [g.a, g.b, Math.round(g.lax * 1000) / 1000, Math.round(g.lay * 1000) / 1000, g.wheel ? 1 : 0, g.locked ? 1 : 0]); }
  }

  /* ------------------------------------------------------------------
     Level world (static geometry + shared objects)
     ------------------------------------------------------------------ */
  function solidRects(L) { // everything a heavy block can rest on / bump into
    const out = L.def.solids.map((r) => ({ x0: r[0], y0: r[1], x1: r[0] + r[2], y1: r[1] + r[3] }));
    for (const g of L.gates) out.push({ x0: g.x + g.ox, y0: g.y + g.oy, x1: g.x + g.ox + g.w, y1: g.y + g.oy + g.h, gate: g });
    for (const l of L.lifts) out.push({ x0: l.px, y0: l.py, x1: l.px + l.w, y1: l.py + l.h });
    return out;
  }
  const overlap = (a, b, e) => a.x0 < b.x1 - e && a.x1 > b.x0 + e && a.y0 < b.y1 - e && a.y1 > b.y0 + e;

  class Level {
    constructor(def) {
      this.def = def;
      def.solids = def.solids || []; def.polys = def.polys || []; def.spikes = def.spikes || [];
      def.plates = def.plates || []; def.gates = def.gates || []; def.lifts = def.lifts || [];
      def.blocks = def.blocks || []; def.signs = def.signs || [];
      const W = this.world = new planck.World({ gravity: V(0, -G), allowSleep: false });
      this.localBody = null;
      W.on('pre-solve', (c) => {
        const ba = c.getFixtureA().getBody(), bb = c.getFixtureB().getBody();
        const ua = ba.getUserData(), ub = bb.getUserData();
        const pa = ua && ua.type === 'player', pb = ub && ub.type === 'player';
        if (!pa && !pb) return;
        const wm = c.getWorldManifold(null);
        if (!wm) return;
        const ny = wm.normal.y; // from A to B
        if (Math.abs(ny) < 0.45) {
          c.setFriction(0.02); // no wall-climbing by rubbing
          // seams and tiny lips at foot level should not stop you (Box2D "ghost" collisions)
          if (pa !== pb) {
            const pb_ = pa ? ba : bb, ch = pa ? ua.ch : ub.ch;
            if (ch && wm.pointCount) {
              const q = pb_.getPosition(), foot = charAABB(ch, q.x, q.y, pb_.getAngle()).y0;
              let low = true;
              for (let i = 0; i < wm.pointCount; i++) if (wm.points[i].y > foot + 0.09) low = false;
              if (low) c.setEnabled(false);
            }
          }
        } else c.resetFriction();
        const L = this.localBody;
        if (L && pa && pb && (ba === L || bb === L)) {
          // another player resting on my head: I ignore them; their own game sees me push them
          if ((ba === L ? ny : -ny) > 0.5) c.setEnabled(false);
        }
      });
      const ground = W.createBody();
      ground.setUserData({ type: 'solid' });
      for (const r of def.solids)
        ground.createFixture(new planck.Box(r[2] / 2, r[3] / 2, V(r[0] + r[2] / 2, r[1] + r[3] / 2), 0), { friction: 0.8, filterCategoryBits: CAT.WORLD });
      for (const p of def.polys)
        ground.createFixture(new planck.Polygon(p.map((q) => V(q[0], q[1]))), { friction: 0.9, filterCategoryBits: CAT.WORLD });
      const kin = (x, y, w, h, type) => {
        const b = W.createBody({ type: 'kinematic', position: V(x + w / 2, y + h / 2) });
        b.createFixture(new planck.Box(w / 2, h / 2), { friction: 0.9, filterCategoryBits: CAT.OBJ });
        b.setUserData({ type });
        return b;
      };
      this.gates = def.gates.map((g, i) => Object.assign({ i, dir: 'down', ox: 0, oy: 0, open: false }, g, { b: kin(g.x, g.y, g.w, g.h, 'gate') }));
      this.lifts = def.lifts.map((l, i) => Object.assign({ i, req: 1, speed: 2.2, cnt: 0, px: l.x, py: l.y, vx: 0, vy: 0, goal: 0, wait: 0 }, l, { b: kin(l.x, l.y, l.w, l.h, 'lift') }));
      this.blocks = def.blocks.map((k, i) => Object.assign({ i, req: 1, px: k.x, py: k.y, vx: 0, vy: 0, push: 0 }, k, { b: kin(k.x, k.y, k.w, k.h, 'block') }));
      this.plates = def.plates.map((p, i) => Object.assign({ i, req: 1, cnt: 0, on: false, latched: false }, p));
      this.key = def.key ? { x0: def.key[0], y0: def.key[1], x: def.key[0], y: def.key[1], holder: '', used: false } : null;
      this.door = def.door ? { x: def.door[0], y: def.door[1], open: !def.key && !def.cargo } : null;
      this.goal = def.goal ? { x: def.goal[0], y: def.goal[1], w: def.goal[2], h: def.goal[3] } : null;
      if (def.cargo) {
        const c = def.cargo, cb = W.createBody({ type: 'kinematic', position: V(c.x + c.w / 2, c.y + c.h / 2), allowSleep: false });
        cb.createFixture(new planck.Box(c.w / 2, c.h / 2), { density: 2, friction: 1, filterCategoryBits: CAT.OBJ });
        cb.setUserData({ type: 'cargo' });
        this.cargo = { w: c.w, h: c.h, hx: c.x + c.w / 2, hy: c.y + c.h / 2, b: cb, delivered: false, gT: 0,
          pinX: c.x + c.w / 2, pinA: 0, x: c.x + c.w / 2, y: c.y + c.h / 2, a: 0, tx: c.x + c.w / 2, ty: c.y + c.h / 2, ta: 0, tvx: 0, tvy: 0, tw: 0, tt: 0 };
      } else this.cargo = null;
      this.cleared = false;
      // remote-controlled targets (clients)
      for (const o of this.lifts.concat(this.blocks)) { o.tx = o.px; o.ty = o.py; o.tvx = 0; o.tvy = 0; o.tt = 0; }
    }
    // move every kinematic object toward where it should be at the end of this step
    driveObjects(dt, isHost, now) {
      for (const g of this.gates) {
        const len = g.dir === 'left' || g.dir === 'right' ? g.w : g.h;
        const sgn = g.dir === 'down' || g.dir === 'left' ? -1 : 1;
        const horiz = g.dir === 'left' || g.dir === 'right';
        const cur = horiz ? g.ox : g.oy, target = g.open ? sgn * len : 0;
        const v = clamp((target - cur) / dt, -7, 7);
        g.b.setLinearVelocity(horiz ? V(v, 0) : V(0, v));
      }
      for (const o of this.lifts.concat(this.blocks)) {
        let nx, ny;
        if (isHost) { nx = o.px + o.vx * dt; ny = o.py + o.vy * dt; }
        else {
          const age = clamp((now - o.tt) / 1000, 0, 0.35);
          const ex = o.tx + o.tvx * age, ey = o.ty + o.tvy * age;
          nx = o.px + o.tvx * dt + (ex - o.px) * Math.min(1, 6 * dt);
          ny = o.py + o.tvy * dt + (ey - o.py) * Math.min(1, 6 * dt);
          if (Math.hypot(ex - o.px, ey - o.py) > 3) { nx = ex; ny = ey; o.b.setTransform(V(nx + o.w / 2, ny + o.h / 2), 0); o.px = nx; o.py = ny; }
        }
        o.b.setLinearVelocity(V(clamp((nx - o.px) / dt, -15, 15), clamp((ny - o.py) / dt, -20, 20)));
      }
    }
    driveCargo(dt, isHost, now) {
      const c = this.cargo; if (!c) return;
      const b = c.b;
      if (isHost) { if (!b.isDynamic()) { b.setDynamic(); b.setAwake(true); } return; }
      if (b.isDynamic()) b.setKinematic();
      const age = clamp((now - c.tt) / 1000, 0, 0.35), p = b.getPosition(), a = b.getAngle();
      const ex = c.tx + c.tvx * age, ey = c.ty + c.tvy * age, ea = c.ta + c.tw * age;
      if (Math.hypot(ex - p.x, ey - p.y) > 2.5) { b.setTransform(V(ex, ey), ea); b.setLinearVelocity(V(0, 0)); b.setAngularVelocity(0); return; }
      b.setLinearVelocity(V(clamp(c.tvx + (ex - p.x) * 6, -20, 20), clamp(c.tvy + (ey - p.y) * 6, -25, 25)));
      b.setAngularVelocity(clamp(c.tw + wrapA(ea - a) * 6, -20, 20));
    }
    // the package is too heavy for anyone alone: it only moves while riding on a glued team
    cargoHost(dt, groupSize, nPlayers) {
      const c = this.cargo; if (!c) return;
      const b = c.b, p = b.getPosition(), need = Math.min(2, Math.max(1, nPlayers));
      let supported = false, carried = false;
      for (let ce = b.getContactList(); ce; ce = ce.next) {
        const ct = ce.contact;
        if (!ct.isTouching() || !ct.isEnabled()) continue;
        const wm = ct.getWorldManifold(null);
        if (!wm || !wm.pointCount) continue;
        let ny = wm.normal.y;
        if (ct.getFixtureA().getBody() === b) ny = -ny;
        if (ny < 0.5) continue;
        supported = true;
        const ud = ce.other.getUserData();
        if (ud && ud.type === 'player' && groupSize(ud.pid) >= need) carried = true;
      }
      if (supported && !carried) {
        b.setTransform(V(c.pinX, p.y), c.pinA);
        const v = b.getLinearVelocity();
        b.setLinearVelocity(V(0, Math.min(v.y, 0))); b.setAngularVelocity(0);
      } else { c.pinX = p.x; c.pinA = b.getAngle(); }
      const q = b.getPosition(), G_ = this.goal;
      const inGoal = G_ && q.x > G_.x && q.x < G_.x + G_.w && q.y > G_.y && q.y < G_.y + G_.h;
      if (inGoal && !c.delivered) { c.delivered = true; if (this.door) this.door.open = true; }
      const home = Math.hypot(q.x - c.hx, q.y - c.hy) < 0.4;
      const bb = { x0: q.x - c.w / 2, x1: q.x + c.w / 2, y0: q.y - c.h / 2, y1: q.y + c.h / 2 };
      // dropped it on the floor (or worse)? it goes back to the shelf
      if (!c.delivered && supported && !carried && !home) c.gT += dt; else c.gT = 0;
      if (q.y < this.def.killY || this.spikeHit(bb) || c.gT > 2.5) {
        b.setTransform(V(c.hx, c.hy), 0); b.setLinearVelocity(V(0, 0)); b.setAngularVelocity(0);
        c.pinX = c.hx; c.pinA = 0; c.gT = 0; c.respawns = (c.respawns || 0) + 1;
      }
    }
    afterStep() {
      if (this.cargo) { const p = this.cargo.b.getPosition(); this.cargo.x = p.x; this.cargo.y = p.y; this.cargo.a = this.cargo.b.getAngle(); }
      for (const g of this.gates) { const p = g.b.getPosition(); g.ox = p.x - g.w / 2 - g.x; g.oy = p.y - g.h / 2 - g.y; }
      for (const o of this.lifts.concat(this.blocks)) { const p = o.b.getPosition(); o.px = p.x - o.w / 2; o.py = p.y - o.h / 2; }
    }

    /* -------- host-only puzzle logic. players: [{pid, bb, grounded, dir, inDoor, dead, rc}] -------- */
    hostLogic(dt, players, nPlayers) {
      const live = players.filter((p) => p.bb && !p.inDoor && !p.dead);
      const column = (x0, x1, top) => live.filter((p) => p.grounded && p.bb.x1 > x0 + 0.12 && p.bb.x0 < x1 - 0.12 && p.bb.y0 > top - 0.35 && p.bb.y0 < top + 4.5).length;
      // plates
      for (const pl of this.plates) {
        let cnt = column(pl.x, pl.x + pl.w, pl.y);
        for (const bk of this.blocks) if (bk.px + bk.w > pl.x + 0.1 && bk.px < pl.x + pl.w - 0.1 && Math.abs(bk.py - pl.y) < 0.4) cnt = 99;
        const req = Math.max(1, Math.min(pl.req, nPlayers));
        pl.cnt = Math.min(cnt, 99); pl.reqNow = req;
        const on = cnt >= req;
        if (on && (pl.latch || nPlayers <= 1)) pl.latched = true;
        pl.on = on || pl.latched;
      }
      // gates
      for (const g of this.gates) {
        const ps = (g.plates || []).map((i) => this.plates[i]).filter(Boolean);
        let open = ps.length ? (g.all ? ps.every((p) => p.on) : ps.some((p) => p.on)) : false;
        if (g.inv) open = !open;
        g.open = open;
      }
      // lifts
      for (const l of this.lifts) {
        l.cnt = column(l.px, l.px + l.w, l.py + l.h);
        const req = Math.max(1, Math.min(l.req, nPlayers)); l.reqNow = req;
        let gx, gy;
        if (l.loop) {
          if (l.wait > 0) { l.wait -= dt; l.vx = l.vy = 0; continue; }
          gx = l.goal ? l.x2 : l.x; gy = l.goal ? l.y2 : l.y;
        } else {
          // keep going while riders bounce a little; only give up after a short grace time
          l.hold = l.cnt >= req ? 0.7 : (l.hold || 0) - dt;
          const up = l.hold > 0; gx = up ? l.x2 : l.x; gy = up ? l.y2 : l.y;
        }
        const dx = gx - l.px, dy = gy - l.py, d = Math.hypot(dx, dy);
        if (d < 1e-3) { l.vx = l.vy = 0; if (l.loop) { l.goal = 1 - l.goal; l.wait = 0.8; } continue; }
        const sp = Math.min(l.speed, d / dt, 0.35 + d * 2.5);
        l.vx = dx / d * sp; l.vy = dy / d * sp;
      }
      // heavy blocks
      const rects = solidRects(this);
      for (const bk of this.blocks) {
        const bb = { x0: bk.px, x1: bk.px + bk.w, y0: bk.py, y1: bk.py + bk.h };
        const req = Math.max(1, Math.min(bk.req, nPlayers)); bk.reqNow = req;
        const pr = pushers(bb, live, 1), pl = pushers(bb, live, -1);
        bk.push = Math.max(pr, pl);
        let vx = 0;
        if (pr >= req && pr > pl) vx = 2.3; else if (pl >= req && pl > pr) vx = -2.3;
        const others = this.blocks.filter((o) => o !== bk).map((o) => ({ x0: o.px, x1: o.px + o.w, y0: o.py, y1: o.py + o.h }));
        const all = rects.concat(others);
        if (vx) {
          const nb = { x0: bb.x0 + vx * dt, x1: bb.x1 + vx * dt, y0: bb.y0 + 0.06, y1: bb.y1 - 0.02 };
          if (all.some((r) => overlap(nb, r, 0))) vx = 0;
          if (this.def.bounds && (nb.x0 < this.def.bounds[0] || nb.x1 > this.def.bounds[1])) vx = 0;
        }
        // gravity
        const below = { x0: bb.x0 + 0.05, x1: bb.x1 - 0.05, y0: bb.y0 - 0.04, y1: bb.y0 + 0.02 };
        const supported = all.some((r) => overlap(below, r, 0) && r.y1 <= bb.y0 + 0.03);
        let vy = 0;
        if (!supported) {
          vy = Math.max(bk.vy - G * dt, -18);
          const ny0 = bb.y0 + vy * dt;
          let land = -Infinity;
          for (const r of all) if (r.x1 > bb.x0 + 0.05 && r.x0 < bb.x1 - 0.05 && r.y1 <= bb.y0 + 0.03 && r.y1 >= ny0) land = Math.max(land, r.y1);
          if (land > -Infinity) { vy = (land - bb.y0) / dt; }
          vx = 0;
        }
        bk.vx = vx; bk.vy = vy;
      }
      // key & door
      const K = this.key, D = this.door;
      if (K && !K.used) {
        const holder = K.holder && live.find((p) => p.pid === K.holder);
        if (K.holder && (!holder || holder.rc !== K.rc)) { K.holder = ''; K.x = K.x0; K.y = K.y0; }
        if (!K.holder) {
          for (const p of live) {
            const cx = (p.bb.x0 + p.bb.x1) / 2, cy = (p.bb.y0 + p.bb.y1) / 2;
            if (Math.abs(cx - K.x) < 0.45 + (p.bb.x1 - p.bb.x0) / 2 && Math.abs(cy - K.y) < 0.4 + (p.bb.y1 - p.bb.y0) / 2) { K.holder = p.pid; K.rc = p.rc; break; }
          }
        } else if (D) {
          const cx = (holder.bb.x0 + holder.bb.x1) / 2, cy = (holder.bb.y0 + holder.bb.y1) / 2;
          if (Math.abs(cx - D.x) < 1.0 && cy > D.y - 0.3 && cy < D.y + 2.4) { K.used = true; K.holder = ''; D.open = true; }
        }
      }
      if (D && D.open && !this.cleared && players.length && players.every((p) => p.inDoor)) this.cleared = true;
    }
    snapshot(seq) {
      const K = this.key;
      return {
        s: seq,
        k: K ? [K.holder || '', +K.x.toFixed(2), +K.y.toFixed(2), K.used ? 1 : 0] : 0,
        d: this.door && this.door.open ? 1 : 0,
        p: this.plates.map((p) => [p.cnt, p.on ? 1 : 0, p.reqNow || p.req]),
        g: this.gates.map((g) => (g.open ? 1 : 0)),
        l: this.lifts.map((l) => [+l.px.toFixed(3), +l.py.toFixed(3), +l.vx.toFixed(2), +l.vy.toFixed(2), l.cnt, l.reqNow || l.req]),
        b: this.blocks.map((b) => [+b.px.toFixed(3), +b.py.toFixed(3), +b.vx.toFixed(2), +b.vy.toFixed(2), b.push, b.reqNow || b.req]),
        c: this.cleared ? 1 : 0,
        cg: this.cargo ? (() => { const b = this.cargo.b, p = b.getPosition(), v = b.getLinearVelocity();
          return [+p.x.toFixed(3), +p.y.toFixed(3), +b.getAngle().toFixed(3), +v.x.toFixed(2), +v.y.toFixed(2), +b.getAngularVelocity().toFixed(2), this.cargo.delivered ? 1 : 0, this.cargo.respawns || 0]; })() : 0,
      };
    }
    applySnapshot(o, now) {
      const arr = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : []);
      const K = this.key;
      if (K && Array.isArray(o.k)) { K.holder = o.k[0] || ''; K.x = +o.k[1]; K.y = +o.k[2]; K.used = !!o.k[3]; }
      if (this.door) this.door.open = !!o.d;
      arr(o.p).forEach((v, i) => { const p = this.plates[i]; if (p && v) { p.cnt = +v[0] || 0; p.on = !!v[1]; p.reqNow = +v[2] || p.req; } });
      arr(o.g).forEach((v, i) => { if (this.gates[i]) this.gates[i].open = !!v; });
      const setT = (list, src) => arr(src).forEach((v, i) => {
        const t = list[i]; if (!t || !v) return;
        t.tx = +v[0]; t.ty = +v[1]; t.tvx = +v[2] || 0; t.tvy = +v[3] || 0; t.tt = now;
        if (list === this.lifts) { t.cnt = +v[4] || 0; t.reqNow = +v[5] || t.req; } else { t.push = +v[4] || 0; t.reqNow = +v[5] || t.req; }
      });
      setT(this.lifts, o.l); setT(this.blocks, o.b);
      this.cleared = !!o.c;
      const cg = Array.isArray(o.cg) ? o.cg : null, c = this.cargo;
      if (c && cg) {
        c.tx = +cg[0]; c.ty = +cg[1]; c.ta = +cg[2]; c.tvx = +cg[3] || 0; c.tvy = +cg[4] || 0; c.tw = +cg[5] || 0; c.tt = now;
        c.delivered = !!cg[6];
        if ((cg[7] | 0) !== (c.respawns || 0)) { c.respawns = cg[7] | 0; c.b.setTransform(V(c.tx, c.ty), c.ta); }
      }
    }
    spikeHit(bb) {
      for (const s of this.def.spikes) if (bb.x1 > s[0] + 0.1 && bb.x0 < s[0] + s[2] - 0.1 && bb.y0 < s[1] + 0.4 && bb.y1 > s[1]) return true;
      return false;
    }
  }

  // players pushing a block in direction dir, including chains of players pushing players
  function pushers(bb, players, dir) {
    let frontier = [bb], count = 0;
    const used = new Set();
    for (let it = 0; it < 8 && frontier.length; it++) {
      const next = [];
      for (const f of frontier) for (const p of players) {
        if (used.has(p.pid) || p.dir !== dir) continue;
        const a = p.bb;
        const side = Math.min(a.y1, f.y1) - Math.max(a.y0, f.y0) >= 0.25 && (dir > 0 ? f.x0 - a.x1 : a.x0 - f.x1) > -0.4 && (dir > 0 ? f.x0 - a.x1 : a.x0 - f.x1) < 0.25;
        const onTop = f !== bb && Math.abs(a.y0 - f.y1) < 0.3 && Math.min(a.x1, f.x1) - Math.max(a.x0, f.x0) > 0.1;
        if (side || onTop) { used.add(p.pid); count++; next.push(a); }
      }
      frontier = next;
    }
    return count;
  }

  return {
    V, G, STEP, A0, CAT, KINDS, clamp, wrapA,
    geom: { area, perim, centroid, bbox, hull, resample, minRect, rdp, simplifyPoly, chord, cornersOf },
    analyze, encodeChar, decodeChar, finishChar, createPlayerBody, charAABB, Mover, Level, pushers, Glue, bodyGrounded,
  };
}
if (typeof module !== 'undefined') module.exports = makeCore;

/* =====================================================================
   LEVELS. Units are metres, y points up, ground top is y = 0.
   solids: [x, y, w, h] (bottom-left corner)   spikes: [x, y, w]
   Each build(N) gets the number of players so puzzles scale.
   ===================================================================== */
function makeLevels() {
  'use strict';
  const levels = [];

  // ---------- 0. Lobby: a playground while everyone joins ----------
  levels.push({
    name: 'Lobby',
    build: () => ({
      bounds: [-1, 35], killY: -8, spawn: [3, 0.1],
      solids: [
        [-3, -4, 41, 4], [-3, 0, 2, 12], [35, 0, 2, 12],
        [5, 1.7, 3, 0.4], [11, 3.1, 3.5, 0.4],
        [20, 0, 4, 2.2], [26.5, 0, 2, 0.8], [28.5, 0, 2, 1.6], [30.5, 0, 4.5, 2.4],
      ],
      polys: [[[14, 0], [20, 0], [20, 2.2]]],
      signs: [
        { x: 7.5, y: 5.5, t: 'Doodle Park', s: 1.1 },
        { x: 7.5, y: 4.6, t: 'Move around while your friends join', s: 0.45 },
        { x: 27, y: 5.6, t: 'The host picks a level and presses Start', s: 0.5 },
        { x: 27, y: 4.8, t: 'Try G next to a friend to glue together (hold G to let go)', s: 0.38 },
      ],
    }),
  });

  // ---------- 1. First steps ----------
  levels.push({
    name: 'First Steps',
    build: () => ({
      bounds: [-1, 47], killY: -7, spawn: [0.4, 0.1],
      solids: [
        [-3, -4, 15, 4], [-3, 0, 2, 12],          // start ground
        [12, -4, 3, 2],                           // pit floor
        [15, -4, 7, 4], [19, 0, 3, 1.0],          // ground + step
        [22, -4, 8, 5.8],                         // raised ground (top 1.8)
        [26, 3.3, 3, 0.4],                        // key ledge (top 3.7)
        [30, -4, 18, 4], [46, 0, 2, 12],          // final stretch
      ],
      spikes: [[12, -2, 3], [35, 0, 2]],
      key: [27.5, 4.5],
      door: [42, 0],
      cps: [[16.5, 0], [31, 0]],
      signs: [
        { x: 4, y: 4.2, t: '← → move   ↑ jump', s: 0.6 },
        { x: 13.5, y: 3.2, t: 'Jump!', s: 0.6 },
        { x: 27.5, y: 6.2, t: 'Grab the key, open the door', s: 0.5 },
        { x: 42, y: 4.2, t: 'Everyone in! (↓ to enter)', s: 0.5 },
      ],
    }),
  });

  // ---------- 2. Tower: stack on each other ----------
  levels.push({
    name: 'Tower',
    build: (N) => {
      const H = N >= 2 ? 3.1 : 2.0;
      return {
        bounds: [-1, 41], killY: -7, spawn: [0.4, 0.1],
        solids: [
          [-3, -4, 45, 4], [-3, 0, 2, 14], [40, 0, 2, 14],
          [14, 1.8, 4.2, H - 1.8],                 // tower top (a tunnel hides under it)
        ],
        gates: [{ x: 14, y: 0, w: 4.2, h: 1.8, plates: [0] }],
        plates: [{ x: 15.3, y: H, w: 1.6, req: 1, latch: true }],
        key: [16.1, H + 1.5],
        door: [33, 0],
        cps: [[20.5, 0]],
        signs: [
          { x: 7.5, y: 4.8, t: N >= 2 ? 'Too high? Stand on each other\u2019s heads!' : 'Jump up and press the button', s: 0.55 },
          { x: 7.5, y: 3.9, t: N >= 2 ? 'Flat shapes stack best' : '', s: 0.42 },
          { x: 16.1, y: H + 3.2, t: 'The button opens the tunnel', s: 0.45 },
        ],
      };
    },
  });

  // ---------- 3. Lift: everyone aboard ----------
  levels.push({
    name: 'All Aboard',
    build: (N) => {
      const w = Math.max(4, 1.15 * N + 1.2);
      const x0 = 15, x1 = x0 + w;
      return {
        bounds: [-1, x1 + 28], killY: -8, spawn: [0.4, 0.1],
        solids: [
          [-3, -4, x0 + 3, 4], [-3, 0, 2, 16],               // start
          [x0, -4, w, 3.5],                                  // under the lift
          [x1, -4, 6, 12],                                   // wall up to the top floor (top 8)
          [x1 + 6, -4, 6, 10.5],                             // spike pit floor (top 6.5)
          [x1 + 9, -4, 22, 12], [x1 + 26, 8, 2, 10],         // top floor + end wall
        ],
        spikes: [[x1 + 6, 6.5, 3]],
        lifts: [{ x: x0, y: -0.5, w, h: 0.5, x2: x0, y2: 7.5, req: N, speed: 2.0 }],
        key: [x1 + 3.2, 9.4],
        door: [x1 + 21, 8],
        cps: [[x1 + 1.5, 8]],
        signs: [
          { x: 7.5, y: 4.2, t: 'The lift only rises with EVERYONE on it', s: 0.5 },
          { x: x0 + w / 2, y: 11.8, t: 'Stack up if it’s crowded', s: 0.45 },
        ],
      };
    },
  });

  // ---------- 4. Heavy: push together ----------
  levels.push({
    name: 'Heavy Lifting',
    build: (N) => ({
      bounds: [-1, 55], killY: -8, spawn: [0.4, 0.1],
      solids: [
        [-3, -4, 21, 4], [-3, 0, 2, 14],
        [18, -4, 8.2, 2.2],                       // pit floor (top -1.8)
        [26.2, -4, 30, 4], [54, 0, 2, 14],
        [30, 1.6, 2.4, 0.35],                     // little shelf with the key
      ],
      spikes: [[18, -1.8, 8.2]],
      blocks: [{ x: 10, y: 0, w: 8, h: 1.8, req: N }],
      key: [31.2, 2.9],
      door: [47, 0],
      cps: [[27.5, 0]],
      signs: [
        { x: 14, y: 3.6, t: N > 1 ? 'Heavy! All ' + N + ' of you must push' : 'Push the crate into the pit', s: 0.5 },
        { x: 22, y: 3.2, t: 'Too far to jump\u2026', s: 0.5 },
      ],
    }),
  });

  // ---------- 5. Hold the door ----------
  levels.push({
    name: 'Hold the Door',
    build: (N) => ({
      bounds: [-1, 47], killY: -8, spawn: [0.4, 0.1],
      solids: [
        [-3, -4, 52, 4], [-3, 0, 2, 8], [46, 0, 2, 8],
        [-3, 4.2, 52, 3],                         // ceiling
      ],
      plates: [
        { x: 6, y: 0, w: 1.8, req: 1 },
        { x: 21, y: 0, w: 1.8, req: Math.max(1, Math.min(2, N - 1)) },
        { x: 32, y: 0, w: 1.8, req: 1 },
      ],
      gates: [
        { x: 14, y: 0, w: 1, h: 4.2, plates: [0, 1, 2] },
        { x: 28, y: 0, w: 1, h: 4.2, plates: [1, 2] },
      ],
      key: [25.5, 1.2],
      door: [40.5, 0],
      cps: [[16.5, 0], [30.5, 0]],
      signs: [
        { x: 4, y: 3, t: 'Hold the button for your friends', s: 0.45 },
        { x: 21.9, y: 3, t: 'Then they hold one for you', s: 0.45 },
      ],
    }),
  });

  // ---------- 6. Special Delivery: glue yourselves into a car ----------
  levels.push({
    name: 'Special Delivery',
    build: (N) => ({
      bounds: [-1, 64], killY: -8, spawn: [0.4, 0.1],
      solids: [
        [-3, -4, 70, 4], [-3, 0, 2, 14], [63, 0, 2, 14],
        [12.2, 3.3, 0.8, 0.5], [16.0, 3.3, 0.8, 0.5],    // shelf ends holding the trapdoor (a loaded car fits under)
        [28, 0, 3, 1.4],                                  // hilltop
      ],
      polys: [[[22, 0], [28, 0], [28, 1.4]], [[31, 1.4], [31, 0], [37, 0]], [[42, 0], [43, 0.32], [44, 0]]],
      gates: [{ x: 13.0, y: 3.3, w: 3.0, h: 0.3, dir: 'right', plates: [0] }],
      plates: [{ x: 13.2, y: 0, w: 2.6, req: 1 }],
      cargo: { x: 14.0, y: 3.6, w: 1.0, h: 0.8 },
      goal: [50, 0, 4.6, 3.2],
      door: [58.5, 0],
      cps: [[38, 0]],
      signs: N > 1 ? [
        { x: 6.2, y: 6.3, t: 'This package is too heavy for one!', s: 0.55 },
        { x: 6.2, y: 5.25, t: 'G next to a friend = glue together, hold G = let go', s: 0.4 },
        { x: 6.2, y: 4.55, t: 'Circles glue on as wheels. Wheels: tap G to brake', s: 0.4 },
        { x: 6.2, y: 3.85, t: 'Tip: a long flat body on two circles makes a car', s: 0.36 },
        { x: 14.5, y: 5.4, t: 'Park under the shelf', s: 0.45 },
        { x: 52.3, y: 4.7, t: 'Deliver it here', s: 0.5 },
      ] : [
        { x: 6.2, y: 5.2, t: 'Stand under the shelf and carry the package here', s: 0.45 },
        { x: 52.3, y: 4.7, t: 'Deliver it here', s: 0.5 },
      ],
    }),
  });

  // ---------- 6. Ramps & rides ----------
  levels.push({
    name: 'Ramps & Rides',
    build: () => ({
      bounds: [-1, 71], killY: -8, spawn: [0.4, 8.1],
      solids: [
        [-3, -4, 11, 12], [-3, 8, 2, 8],          // hilltop (top 8)
        [8, -4, 14, 6], [22, -4, 6, 6],           // under the ramp, flat (top 2)
        [28, -4, 10, 2],                          // pit floor (top -2)
        [38, -4, 8, 6],                           // landing (top 2)
        [46, -4, 12, 6],                          // ground under the stairs
        [46, 2, 3, 1], [49, 2, 3, 2], [52, 2, 3, 3], [55, 2, 3, 4],
        [58, -4, 14, 10], [70, 6, 2, 10],         // top floor (top 6)
      ],
      polys: [[[8, 8], [8, 2], [22, 2]]],
      spikes: [[28, -2, 10]],
      lifts: [{ x: 28.4, y: 1.5, w: 3, h: 0.5, x2: 34.6, y2: 1.5, loop: true, speed: 2.4 }],
      key: [33, 4.3],
      door: [66, 6],
      cps: [[23, 2], [39.5, 2], [59.5, 6]],
      signs: [
        { x: 13, y: 9.6, t: 'Wheee!', s: 0.7 },
        { x: 33, y: 7.2, t: 'Ride the platform, grab the key', s: 0.45 },
      ],
    }),
  });

  // ---------- 7. Finale ----------
  levels.push({
    name: 'Grand Finale',
    build: (N) => {
      const lw = Math.max(4, 1.15 * N + 1.2);
      const lx = 44;
      return {
        bounds: [-1, lx + lw + 20], killY: -8, spawn: [0.4, 0.1],
        solids: [
          [-3, -4, 18, 4], [-3, 0, 2, 16],
          [14, -4, 30, 7.2],                      // upper floor (top 3.2)
          [14, 6.4, 30, 1.6],                     // ceiling over the gate corridor
          [lx, -4, lw, 6.7],                      // under the lift (top 2.7)
          [lx + lw, -4, 22, 14], [lx + lw + 18, 10, 2, 8], // top floor (top 10)
        ],
        blocks: [{ x: 10, y: 0, w: 2.2, h: 1.8, req: N }],
        plates: [
          { x: 20, y: 3.2, w: 1.8, req: Math.max(1, Math.ceil(N / 2)) },
          { x: 36, y: 3.2, w: 1.8, req: 1 },
        ],
        gates: [{ x: 30, y: 3.2, w: 1, h: 3.2, plates: [0, 1] }],
        lifts: [{ x: lx, y: 2.7, w: lw, h: 0.5, x2: lx, y2: 9.5, req: N, speed: 2.0 }],
        key: [lx + lw + 4, 11.4],
        door: [lx + lw + 13, 10],
        cps: [[15.5, 3.2], [32, 3.2], [lx + lw + 1.5, 10]],
        signs: [
          { x: 7, y: 4.4, t: 'Push the crate to the wall', s: 0.5 },
          { x: 24, y: 5.6, t: N > 1 ? Math.ceil(N / 2) + ' on the button opens the gate' : 'Button opens the gate', s: 0.42 },
          { x: lx + lw / 2, y: 13.2, t: 'All aboard, one last time', s: 0.45 },
        ],
      };
    },
  });

  return levels;
}
if (typeof module !== 'undefined') module.exports = makeLevels;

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

/* =====================================================================
   NETWORK. Three interchangeable transports with the same surface:
     SoloNet     - offline, one player
     LocalNet    - BroadcastChannel: several tabs on the same device (testing)
     FirebaseNet - Firebase Realtime Database: real online rooms
   Room data layout (Firebase):
     rooms/{CODE}/meta          {host, level, seq, n, t}
     rooms/{CODE}/players/{pid} profile + j (join time)
     rooms/{CODE}/st/{pid}      [x, y, angle, vx, vy, w, flags, time, respawns]
     rooms/{CODE}/obj           host-owned puzzle state
   ===================================================================== */
const MAX_PLAYERS = 6;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeCode = () => Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const later = (fn) => setTimeout(fn, 0);

class NetBase {
  constructor() {
    this.pid = uid(); this.code = ''; this.meta = null; this.players = {};
    this.onMeta = () => {}; this.onPlayer = () => {}; this.onState = () => {}; this.onObj = () => {}; this.onError = () => {};
  }
  isHost() { return !!(this.meta && this.meta.host === this.pid); }
  order() { return Object.keys(this.players).sort((a, b) => (this.players[a].j || 0) - (this.players[b].j || 0) || (a < b ? -1 : 1)); }
  _setPlayer(pid, p) { if (!p) return; this.players[pid] = p; this.onPlayer(pid, p); }
  _removePlayer(pid) { if (!this.players[pid]) return; delete this.players[pid]; this.onPlayer(pid, null); }
  _checkHost() {
    if (!this.meta || !this.players[this.pid]) return;
    if (this.players[this.meta.host]) return;
    if (this.order()[0] === this.pid) this.setMeta({ host: this.pid });
  }
}

class SoloNet extends NetBase {
  constructor() { super(); this.solo = true; this.kind = 'solo'; }
  async create(prof) {
    this.code = 'SOLO';
    this.meta = { host: this.pid, level: 0, seq: 1, n: 1 };
    this.players[this.pid] = Object.assign({}, prof, { j: Date.now() });
    later(() => { this.onPlayer(this.pid, this.players[this.pid]); this.onMeta(this.meta); });
    return this.code;
  }
  sendState() {} sendObj() {}
  setMeta(p) { this.meta = Object.assign({}, this.meta, p); const m = this.meta; later(() => this.onMeta(m)); }
  setProfile(p) { this._setPlayer(this.pid, Object.assign({}, this.players[this.pid], p)); }
  leave() {}
}

class LocalNet extends NetBase {
  constructor() { super(); this.kind = 'local'; this.seen = {}; this.lastObj = null; }
  _open(code) {
    this.code = code;
    this.ch = new BroadcastChannel('doodlepark-' + code);
    this.ch.onmessage = (e) => this._msg(e.data || {});
    this.hb = setInterval(() => this._beat(), 1000);
  }
  _post(m) { m.from = this.pid; try { this.ch && this.ch.postMessage(m); } catch (e) {} }
  async create(prof) {
    this._open(makeCode());
    this.meta = { host: this.pid, level: 0, seq: 1, n: 1 };
    const me = Object.assign({}, prof, { j: Date.now() });
    this.players[this.pid] = me;
    later(() => { this.onPlayer(this.pid, me); this.onMeta(this.meta); });
    return this.code;
  }
  async join(code, prof) {
    this._open(code);
    const snap = await new Promise((res) => { this._wait = res; this._post({ t: 'hello' }); setTimeout(() => res(null), 1200); });
    this._wait = null;
    if (!snap) { this.leave(); throw new Error('No room ' + code + ' is open on this device.'); }
    if (Object.keys(snap.players || {}).length >= MAX_PLAYERS) { this.leave(); throw new Error('That room is full (6 players max).'); }
    this.meta = snap.meta;
    const me = Object.assign({}, prof, { j: Date.now() });
    this.players = Object.assign({}, snap.players, { [this.pid]: me });
    for (const pid in this.players) this.seen[pid] = Date.now();
    this._post({ t: 'prof', p: me });
    later(() => {
      for (const pid in this.players) this.onPlayer(pid, this.players[pid]);
      this.onMeta(this.meta);
      if (snap.obj) this.onObj(snap.obj);
    });
    return code;
  }
  _msg(m) {
    if (!m.from || m.from === this.pid) return;
    this.seen[m.from] = Date.now();
    switch (m.t) {
      case 'hello':
        if (this.isHost()) this._post({ t: 'snap', to: m.from, s: { meta: this.meta, players: this.players, obj: this.lastObj } });
        break;
      case 'snap': if (m.to === this.pid && this._wait) this._wait(m.s); break;
      case 'prof': this._setPlayer(m.from, m.p); break;
      case 'st': if (this.players[m.from]) this.onState(m.from, m.a); break;
      case 'obj': this.lastObj = m.o; if (!this.isHost()) this.onObj(m.o); break;
      case 'meta': this.meta = m.m; this.onMeta(this.meta); break;
      case 'bye': this._removePlayer(m.from); this._checkHost(); break;
      case 'hb': if (!this.players[m.from] && this.meta) this._post({ t: 'who' }); break;
      case 'who': if (this.players[this.pid]) this._post({ t: 'prof', p: this.players[this.pid] }); break;
    }
  }
  _beat() {
    this._post({ t: 'hb' });
    const now = Date.now();
    for (const pid in this.players) if (pid !== this.pid && now - (this.seen[pid] || now) > 6000) this._removePlayer(pid);
    this._checkHost();
  }
  sendState(a) { this._post({ t: 'st', a }); }
  sendObj(o) { this.lastObj = o; this._post({ t: 'obj', o }); }
  setMeta(p) { this.meta = Object.assign({}, this.meta, p); this._post({ t: 'meta', m: this.meta }); const m = this.meta; later(() => this.onMeta(m)); }
  setProfile(p) { const me = Object.assign({}, this.players[this.pid], p); this.players[this.pid] = me; this._post({ t: 'prof', p: me }); later(() => this.onPlayer(this.pid, me)); }
  leave() { this._post({ t: 'bye' }); clearInterval(this.hb); try { this.ch && this.ch.close(); } catch (e) {} this.ch = null; }
}

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.async = true; s.onload = res;
    s.onerror = () => rej(new Error('Could not load ' + src));
    document.head.appendChild(s);
  });
}

class FirebaseNet extends NetBase {
  constructor(cfg) { super(); this.kind = 'online'; this.cfg = cfg; this.unsubs = []; this.prof = null; this.myJ = 0; }
  async _init() {
    if (!window.FBDB) await loadScript('firebase-db.js');
    const F = this.F = window.FBDB;
    this.app = F.initializeApp(this.cfg, 'dp-' + this.pid);
    this.db = F.getDatabase(this.app);
  }
  r(path) { return this.F.ref(this.db, 'rooms/' + this.code + (path ? '/' + path : '')); }
  async create(prof) {
    await this._init();
    const F = this.F;
    for (let i = 0; i < 8; i++) {
      this.code = makeCode();
      const s = await withTimeout(F.get(this.r('players')), 9000, 'Could not reach Firebase. Check your config and database rules.');
      if (!s.exists()) break;
    }
    await F.set(this.r(), { meta: { host: this.pid, level: 0, seq: 1, n: 1, t: F.serverTimestamp() } });
    await this._enter(prof);
    return this.code;
  }
  async join(code, prof) {
    await this._init();
    this.code = code;
    const F = this.F;
    const m = await withTimeout(F.get(this.r('meta')), 9000, 'Could not reach Firebase. Check your connection.');
    if (!m.exists()) throw new Error('Room ' + code + ' was not found.');
    const ps = await F.get(this.r('players'));
    if (ps.exists() && Object.keys(ps.val() || {}).length >= MAX_PLAYERS) throw new Error('That room is full (6 players max).');
    await this._enter(prof);
    return code;
  }
  async _enter(prof) {
    const F = this.F;
    this.prof = prof;
    this.pref = this.r('players/' + this.pid);
    this.sref = this.r('st/' + this.pid);
    await F.onDisconnect(this.pref).remove();
    await F.onDisconnect(this.sref).remove();
    await F.set(this.pref, Object.assign({}, prof, { j: F.serverTimestamp() }));
    const on = (fn, ref, cb) => this.unsubs.push(fn(ref, cb, (err) => this.onError(err)));
    on(F.onValue, this.r('meta'), (s) => {
      const v = s.val(); if (!v) return;
      this.meta = v; this.onMeta(v); this._checkHost();
    });
    on(F.onChildAdded, this.r('players'), (s) => { const v = s.val(); if (s.key === this.pid && v && v.j) this.myJ = v.j; this._setPlayer(s.key, v); this._checkHost(); });
    on(F.onChildChanged, this.r('players'), (s) => this._setPlayer(s.key, s.val()));
    on(F.onChildRemoved, this.r('players'), (s) => { this._removePlayer(s.key); this._checkHost(); });
    on(F.onChildAdded, this.r('st'), (s) => { if (s.key !== this.pid) this.onState(s.key, s.val()); });
    on(F.onChildChanged, this.r('st'), (s) => { if (s.key !== this.pid) this.onState(s.key, s.val()); });
    on(F.onValue, this.r('obj'), (s) => { const v = s.val(); if (v && !this.isHost()) this.onObj(v); });
    // if the connection drops, the server removes us; put ourselves back when it returns
    let first = true;
    on(F.onValue, F.ref(this.db, '.info/connected'), (s) => {
      if (s.val() !== true) return;
      if (first) { first = false; return; }
      F.onDisconnect(this.pref).remove(); F.onDisconnect(this.sref).remove();
      F.set(this.pref, Object.assign({}, this.prof, { j: this.myJ || F.serverTimestamp() }));
    });
    this.hostTimer = setInterval(() => this._checkHost(), 2000);
  }
  sendState(a) { if (this.sref) this.F.set(this.sref, a).catch(() => {}); }
  sendObj(o) { if (this.code) this.F.set(this.r('obj'), o).catch(() => {}); }
  setMeta(p) { if (this.code) this.F.update(this.r('meta'), p).catch((e) => this.onError(e)); }
  setProfile(p) { this.prof = Object.assign({}, this.prof, p); if (this.pref) this.F.update(this.pref, p).catch((e) => this.onError(e)); }
  leave() {
    clearInterval(this.hostTimer);
    for (const u of this.unsubs) { try { u(); } catch (e) {} }
    this.unsubs = [];
    if (!this.F || !this.code || !this.pref) return;
    const F = this.F, alone = Object.keys(this.players).filter((p) => p !== this.pid).length === 0;
    if (alone) F.remove(this.r()).catch(() => {});
    else { F.remove(this.pref).catch(() => {}); F.remove(this.sref).catch(() => {}); }
    F.onDisconnect(this.pref).cancel().catch(() => {});
    F.onDisconnect(this.sref).cancel().catch(() => {});
  }
}
function withTimeout(p, ms, msg) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
}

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

})();
