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
