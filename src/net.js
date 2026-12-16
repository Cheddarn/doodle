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
