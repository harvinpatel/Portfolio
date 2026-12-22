// Live sync for a table. There is no server of our own.
//
// - Every device connects to two free public message relays at once and sends
//   everything to both, so one relay going down changes nothing. A third one, on
//   the ordinary web port, is the way in for networks that block the other two.
// - One device at a time runs the table. It is the only one that applies moves
//   and it sends out the whole table after each one, so nobody can overwrite
//   anybody else. Everyone else sends their move to it and keeps resending
//   until the table that comes back confirms it.
// - If that device goes quiet (screen locked, train tunnel, closed tab) the next
//   player's device takes over from the last table everyone received.
//
// Which table is newest is decided by [born, epoch, version]. The epoch goes up
// each time a different device takes over.

import { apply } from './engine.js';
import { autoStep } from './bots.js';

// HiveMQ and EMQX carry every table. Some office, school and hotel networks block
// their ports, so the spare sits on the port every website uses. It stays silent
// until somebody at the table can't reach the other two. It is opened first, so
// that on those networks it doesn't queue behind two connections going nowhere.
const RELAYS = [
  { url: 'wss://public.cloud.shiftr.io/mqtt', login: 'public', spare: true },
  { url: 'wss://broker.hivemq.com:8884/mqtt' },
  { url: 'wss://broker.emqx.io:8084/mqtt' },
];

const BEAT = 2500; // how often each device says it is here
const GONE = 9000; // not heard for this long: shown as away
const TAKEOVER = 8000; // host not heard for this long: next device takes over
const KEEP = 12 * 3600e3; // how long a table can be picked up again
const DEAD = 9000; // a relay that owes an answer for this long is dropped
const STUCK = 4000; // and after this long it stops counting as working
const SPARE = 20000; // keep using the spare this long after someone needed it

// ---------- small tools ----------

const utf8 = new TextEncoder();
const text = new TextDecoder();
export const randomId = (n = 10) =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b & 31]).join('');
export const newCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => 'BCDFGHJKLMNPQRSTVWXZ'[b % 20]).join('');
export const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

export const store = {
  get(key, or = null) {
    try {
      const x = localStorage.getItem('patta:' + key);
      return x ? JSON.parse(x) : or;
    } catch {
      return or;
    }
  },
  set(key, value) {
    try {
      if (value === null) localStorage.removeItem('patta:' + key);
      else localStorage.setItem('patta:' + key, JSON.stringify(value));
    } catch {
      /* private mode or full: the game still works without it */
    }
  },
};

export function savedTable(code) {
  const d = store.get('table:' + code);
  return d && Date.now() - d.at < KEEP ? d : null;
}

function bytes(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ---------- one relay (MQTT 3.1.1 over a web socket) ----------

const str = (s) => {
  const b = utf8.encode(s);
  return bytes([b.length >> 8, b.length & 255], b);
};
function packet(head, body) {
  const size = [];
  let n = body.length;
  do {
    let d = n % 128;
    n = Math.floor(n / 128);
    if (n) d |= 128;
    size.push(d);
  } while (n);
  return bytes([head, ...size], body);
}

class Relay {
  constructor({ url, login, spare }, topic, onMessage) {
    this.url = url;
    this.login = login; // the name and password are the same word
    this.spare = !!spare;
    this.topic = topic;
    this.onMessage = onMessage;
    this.tries = 0;
    this.open();
  }
  open() {
    clearTimeout(this.timer);
    this.shut();
    if (this.dead) return;
    let ws;
    try {
      ws = new WebSocket(this.url, 'mqtt');
    } catch {
      return this.again();
    }
    this.ws = ws;
    this.buf = new Uint8Array(0);
    this.openedAt = this.heardAt = Date.now();
    this.owedAt = 0; // when we first said something that hasn't been answered yet
    ws.binaryType = 'arraybuffer';
    const who = this.login ? bytes(str(this.login), str(this.login)) : [];
    const hello = bytes(str('MQTT'), [4, this.login ? 0xc2 : 2, 0, 40], str('patta' + randomId(14)), who);
    ws.onopen = () => ws.send(packet(0x10, hello));
    ws.onmessage = (e) => {
      if (ws !== this.ws) return;
      this.heardAt = Date.now();
      this.owedAt = 0;
      this.read(new Uint8Array(e.data));
    };
    ws.onclose = ws.onerror = () => ws === this.ws && this.drop();
  }
  shut() {
    const ws = this.ws;
    this.ws = null;
    this.ready = false;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      try {
        ws.close();
      } catch {
        /* already closed */
      }
    }
  }
  drop() {
    this.shut();
    this.again();
  }
  again() {
    clearTimeout(this.timer);
    this.tries++;
    const most = this.calm && this.calm() ? 30000 : 8000; // no rush while another relay works
    const wait = Math.min(most, 300 * 2 ** this.tries) * (0.7 + Math.random() * 0.6);
    this.timer = setTimeout(() => this.open(), wait);
  }
  // Called when the screen comes back or the network changes.
  kick() {
    if (this.ready && Date.now() - this.heardAt < 5000) return;
    this.tries = 0;
    this.open();
  }
  check(now) {
    if (!this.ws) return;
    if (!this.ready) {
      if (now - this.openedAt > DEAD) this.drop();
    } else if (this.owedAt) {
      if (now - this.owedAt > DEAD) this.drop();
    } else if (now - this.heardAt > 15000) this.raw(new Uint8Array([0xc0, 0])); // are you there?
  }
  // Everything we send comes back to us, so silence means the line is broken.
  works(now) {
    return this.ready && !(this.owedAt && now - this.owedAt > STUCK);
  }
  raw(b) {
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(b);
      if (!this.owedAt) this.owedAt = Date.now();
    }
  }
  send(payload) {
    if (this.ready) this.raw(packet(0x30, bytes(str(this.topic), payload)));
  }
  // A web socket message can hold part of a packet or several of them.
  read(chunk) {
    const b = this.buf.length ? bytes(this.buf, chunk) : chunk;
    let at = 0;
    for (;;) {
      let p = at + 1;
      let len = 0;
      let mul = 1;
      let d = 128;
      while (d & 128) {
        if (p >= b.length) return void (this.buf = b.slice(at));
        d = b[p++];
        len += (d & 127) * mul;
        mul *= 128;
      }
      if (p + len > b.length) return void (this.buf = b.slice(at));
      this.take(b[at], b.subarray(p, p + len));
      at = p + len;
      if (at >= b.length) return void (this.buf = new Uint8Array(0));
    }
  }
  take(head, body) {
    const kind = head >> 4;
    if (kind === 2) {
      if (body[1] === 0) this.raw(packet(0x82, bytes([0, 1], str(this.topic), [0])));
      else this.drop();
    } else if (kind === 9) {
      if (body[2] & 128) return this.drop();
      this.ready = true;
      this.tries = 0;
      this.onReady && this.onReady();
    } else if (kind === 3) {
      let at = 2 + (body[0] << 8) + body[1];
      if ((head >> 1) & 3) at += 2;
      this.onMessage(body.slice(at));
    }
  }
}

// ---------- the table everyone shares ----------

const stamp = (d) => [d.born, d.e, d.v, d.host];
// Above zero when a is newer than b. A split tie goes to the lower host id, so
// both sides settle on the same table.
const newer = (a, b) =>
  a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || (a[3] === b[3] ? 0 : a[3] < b[3] ? 1 : -1);

export class Room {
  constructor({ code, me, name, table, onChange, onReject }) {
    this.code = code;
    this.me = me;
    this.name = name;
    this.onChange = onChange;
    this.onReject = onReject;
    this.people = new Map(); // id: { at, see }
    this.heard = new Set();
    this.relays = [];
    this.pending = null;
    this.hold = 0;
    this.echoAt = this.linkedAt = this.saidAt = this.askedAt = this.joinAt = this.spareAt = 0;
    this.openedAt = this.tickAt = this.hostAt = Date.now();
    this.doc = null;
    if (table) {
      const s = apply(table, { id: me, boss: true }, { type: 'join', name });
      this.doc = { born: Date.now(), e: 1, v: 1, host: me, owner: me, acks: {}, at: Date.now(), s };
      this.save();
    } else {
      this.doc = savedTable(code);
      if (this.doc) this.hold = Date.now() + 3000; // listen before picking it up again
    }
    this.onVisible = () => (document.hidden ? this.handOver() : this.wake());
    this.onWake = () => this.wake();
    this.onHide = () => this.goodbye();
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('online', this.onWake);
    window.addEventListener('pageshow', this.onWake);
    window.addEventListener('pagehide', this.onHide);
    this.timer = setInterval(() => this.tick(), 500);
    if (window.PATTA_RELAYS) window.pattaRoom = this; // tests only
    this.connect();
  }

  // ---------- what the screens read ----------

  get linked() {
    return this.relays.some((r) => r.ready) && Date.now() - this.echoAt < 8000;
  }
  get table() {
    return this.doc && this.doc.s;
  }
  get seat() {
    return this.doc ? this.doc.s.seats.findIndex((s) => s.id === this.me) : -1;
  }
  get boss() {
    return this.isBoss(this.me);
  }
  get ownerName() {
    const d = this.doc;
    const find = (id) => d.s.seats.find((s) => s.id === id);
    const s = d && (find(this.online(d.owner) ? d.owner : d.host) || find(d.host));
    return s ? s.name : 'The host';
  }
  // Nobody answered: the code is wrong, or that table is closed.
  get missing() {
    return !this.doc && this.linked && Date.now() - this.linkedAt > 6500;
  }
  // Neither of the two usual relays works from here, only the spare might.
  get cutOff() {
    const now = Date.now();
    return !this.relays.some((r) => !r.spare && r.works(now));
  }
  // The spare is for us, for someone we heard on it lately, or because we have
  // only just walked in and don't know yet who is here.
  get useSpare() {
    const now = Date.now();
    return this.cutOff || !this.doc || now < this.hold || now - this.spareAt < SPARE;
  }
  // This network won't let the game through at all.
  get blocked() {
    return !this.linked && Date.now() - Math.max(this.openedAt, this.echoAt) > 12000;
  }
  online(id) {
    if (id === this.me) return this.linked;
    const p = this.people.get(id);
    return !!p && Date.now() - p.at < GONE;
  }
  isBoss(id) {
    return !!this.doc && (this.doc.owner === id || this.doc.host === id);
  }
  get alone() {
    const s = this.table;
    return !!s && !s.wait.length && s.seats.every((x) => x.bot || x.id === this.me);
  }
  get hosting() {
    return !!this.doc && this.doc.host === this.me && Date.now() >= this.hold && (this.linked || this.alone);
  }

  // ---------- making a move ----------

  act(x) {
    const d = this.doc;
    if (!d || this.pending) return;
    let s;
    try {
      s = apply(d.s, { id: this.me, boss: this.boss }, x);
    } catch (err) {
      return this.onReject(err.message);
    }
    if (this.hosting) return this.commit(s);
    this.pending = { a: randomId(), x, at: 0, since: Date.now() };
    this.resend(Date.now());
    this.onChange();
  }
  resend(now) {
    const p = this.pending;
    if (!p || now - p.at < 900) return;
    if (this.hosting) {
      // The table was handed to this device while the move was on its way.
      this.pending = null;
      if (this.doc.acks[this.me] !== p.a) this.act(p.x);
      return;
    }
    if (now - p.since > 20000) {
      this.pending = null;
      this.onReject("That didn't reach the table. Try again.");
      return this.onChange();
    }
    p.at = now;
    this.say('do', { a: p.a, x: p.x });
  }

  // ---------- running the table ----------

  commit(s, more) {
    const d = this.doc;
    this.doc = { ...d, ...more, v: d.v + 1, at: Date.now(), s };
    this.save();
    this.share();
    this.schedule();
    this.onChange();
  }
  share() {
    clearTimeout(this.sharing);
    this.sharing = null;
    this.say('st', { d: this.doc });
  }
  // Someone is behind. Send them the table, but not once per request.
  offer() {
    if (this.sharing) return;
    if (this.hosting) this.sharing = setTimeout(() => this.share(), 120);
    else if (Date.now() - this.hostAt > 3500)
      this.sharing = setTimeout(() => this.share(), 200 + Math.random() * 700);
  }
  schedule() {
    clearTimeout(this.auto);
    this.auto = null;
    if (!this.hosting) return;
    const step = autoStep(this.doc.s);
    if (!step) return;
    const { e, v } = this.doc;
    this.auto = setTimeout(() => {
      this.auto = null;
      if (!this.hosting || this.doc.e !== e || this.doc.v !== v) return this.schedule();
      this.commit(apply(this.doc.s, step.by, step.action));
    }, step.wait / (window.PATTA_SPEED || 1));
  }
  onMove(m) {
    const d = this.doc;
    if (!this.hosting) return;
    if (d.acks[m.p] === m.a) return this.offer(); // already done, they missed the answer
    let s;
    try {
      s = apply(d.s, { id: m.p, boss: this.isBoss(m.p) }, m.x);
    } catch (err) {
      this.say('no', { to: m.p, a: m.a, why: err.message });
      return this.offer();
    }
    const more = { acks: { ...d.acks, [m.p]: m.a } };
    if (m.x.type === 'leave' && d.owner === m.p) more.owner = this.me;
    this.commit(s, more);
  }

  // People who could run the table, best first: at the table and looking at it.
  heirs(now = Date.now()) {
    const s = this.table;
    const ids = [...s.seats.filter((x) => !x.bot).map((x) => x.id), ...s.wait.map((w) => w.id)];
    const looking = (id) => (id === this.me ? !document.hidden : !!this.people.get(id).see);
    return ids
      .filter((id) => id === this.me || (this.people.has(id) && now - this.people.get(id).at < GONE))
      .sort((a, b) => looking(b) - looking(a));
  }
  // This device is going to sleep: pass the table to someone who is looking at it.
  handOver() {
    if (!this.doc || this.doc.host !== this.me || !this.linked) return;
    const next = this.heirs().find((id) => id !== this.me && this.people.get(id).see);
    if (next) this.commit(this.doc.s, { e: this.doc.e + 1, host: next });
  }
  takeOver(now) {
    const d = this.doc;
    if (!d || !this.linked || now < this.hold || now - this.linkedAt < 3500) return;
    if (d.host === this.me) return;
    const quiet = now - Math.max(this.hostAt, this.linkedAt);
    const place = this.heirs(now).indexOf(this.me);
    if (place < 0 || quiet < TAKEOVER + place * 2500) return;
    this.commit(d.s, { e: d.e + 1, host: this.me });
  }

  // ---------- messages ----------

  async connect() {
    const hash = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(s)));
    const raw = await hash('patta key ' + this.code);
    this.key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    const id = Array.from((await hash('patta topic ' + this.code)).slice(0, 10), (b) => b.toString(16).padStart(2, '0'));
    if (this.closed) return;
    this.relays = (window.PATTA_RELAYS || RELAYS).map((where) => {
      const r = new Relay(where, 'patta/1/' + id.join(''), (b) => this.hear(b));
      r.onReady = () => (!r.spare || this.useSpare) && this.say('hi');
      r.calm = () => this.relays.some((x) => x !== r && x.ready);
      return r;
    });
    this.wrapGoodbye();
  }
  // Ready in advance, because a page that is closing has no time to scramble it.
  async wrapGoodbye() {
    this.bye = await this.seal({ k: 'bye', p: this.me });
  }
  send(b) {
    const all = this.useSpare;
    for (const r of this.relays) if (all || !r.spare) r.send(b);
  }
  async seal(m) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, utf8.encode(JSON.stringify(m)));
    return bytes(iv, new Uint8Array(body));
  }
  async say(k, more) {
    if (!this.key || this.closed) return;
    this.saidAt = Date.now();
    const at = this.doc ? stamp(this.doc) : null;
    this.send(await this.seal({ k, p: this.me, see: document.hidden ? 0 : 1, spare: this.cutOff ? 1 : 0, at, ...more }));
  }
  async hear(b) {
    const tag = b.subarray(0, 12).join();
    if (this.heard.has(tag)) return; // the other relay already brought it
    this.heard.add(tag);
    if (this.heard.size > 500) this.heard.delete(this.heard.values().next().value);
    let m;
    try {
      const iv = b.subarray(0, 12);
      m = JSON.parse(text.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, this.key, b.subarray(12))));
    } catch {
      return; // not ours
    }
    if (!this.closed) this.on(m);
  }
  on(m) {
    const now = Date.now();
    if (m.p === this.me) {
      // Hearing ourselves is the proof that the line works in both directions.
      if (now - this.echoAt > 8000) this.linkedAt = now;
      this.echoAt = now;
      return;
    }
    if (m.k === 'bye') {
      this.people.delete(m.p);
      if (this.doc && this.doc.host === m.p) this.hostAt = now - TAKEOVER;
      return this.onChange();
    }
    this.people.set(m.p, { at: now, see: !!m.see });
    if (m.spare) this.spareAt = now; // they can only hear us on the spare
    if (m.k === 'st') {
      const was = this.doc;
      const order = was ? newer(stamp(m.d), stamp(was)) : 1;
      if (order > 0) this.adopt(m.d);
      else if (order < 0) this.offer();
    } else if (m.k === 'do') {
      this.onMove(m);
    } else if (m.k === 'no') {
      if (m.to === this.me && this.pending && this.pending.a === m.a) {
        this.pending = null;
        this.onReject(m.why);
        this.onChange();
      }
    } else if (!m.at || !this.doc) {
      if (m.at) this.ask(now);
      else if (this.doc) this.offer();
    } else {
      const order = newer(m.at, stamp(this.doc));
      if (order > 0) this.ask(now);
      else if (order < 0 || m.k === 'hi') this.offer();
    }
    if (this.doc && m.p === this.doc.host && (m.k === 'hb' || m.k === 'st')) this.hostAt = now;
  }
  ask(now) {
    if (now - this.askedAt < 700) return;
    this.askedAt = now;
    this.say('hi');
  }
  adopt(d) {
    const was = this.doc;
    this.doc = d;
    if (!was || was.host !== d.host) this.hostAt = Date.now();
    if (d.host === this.me) this.hold = 0;
    if (this.pending && d.acks[this.me] === this.pending.a) this.pending = null;
    clearTimeout(this.sharing);
    this.sharing = null;
    this.save();
    this.schedule();
    this.onChange();
    if (d.host === this.me && (!was || was.host !== this.me)) this.say('hb');
  }

  // ---------- keeping it alive ----------

  tick() {
    const now = Date.now();
    if (now - this.tickAt > 5000) this.wake(); // timers stopped: the device was asleep
    this.tickAt = now;
    for (const r of this.relays) r.check(now);
    if (now - this.saidAt > BEAT) this.say(!this.doc ? 'hi' : this.hosting ? 'hb' : 'p');
    this.resend(now);
    this.takeOver(now);
    if (this.hosting && document.hidden) this.handOver();
    if (this.hosting && !this.auto) this.schedule();
    this.sitDown(now);
    const s = this.table;
    const view = [
      this.linked,
      this.missing,
      this.blocked,
      this.hosting,
      s && s.seats.map((x) => x.bot || this.online(x.id)).join(),
    ].join('|');
    if (view !== this.view) {
      this.view = view;
      this.onChange();
    }
  }
  // Take a chair on arrival, and take it back from the bot on return.
  sitDown(now) {
    const s = this.table;
    if (!s || this.left || this.pending || now - this.joinAt < 2500 || (!this.linked && !this.hosting)) return;
    const mine = s.seats[this.seat];
    if (mine || s.wait.some((w) => w.id === this.me)) {
      this.satAt = this.doc.born;
      this.removed = false;
      if (!mine || !mine.auto || document.hidden) return;
    } else if (this.satAt === this.doc.born) {
      if (!this.removed) {
        this.removed = true;
        this.onChange();
      }
      return;
    }
    this.joinAt = now;
    this.act({ type: 'join', name: this.name });
  }
  rejoin() {
    this.satAt = this.joinAt = 0;
    this.removed = false;
  }
  wake() {
    if (this.closed) return;
    const now = Date.now();
    if (now - this.tickAt > 3000 && this.doc && this.doc.host === this.me && !this.alone) this.hold = now + 1500;
    for (const r of this.relays) r.kick();
    this.say('hi');
    this.onChange();
  }
  save() {
    if (this.left) return;
    store.set('table:' + this.code, this.doc);
    store.set('last', { code: this.code, at: Date.now() });
  }

  // ---------- leaving ----------

  goodbye() {
    if (!this.bye) return;
    this.send(this.bye);
    this.wrapGoodbye();
  }
  async leave() {
    this.left = true;
    store.set('table:' + this.code, null);
    store.set('last', null);
    const d = this.doc;
    if (d && this.hosting) {
      const next = this.heirs().find((id) => id !== this.me);
      const s = apply(d.s, { id: this.me }, { type: 'leave' });
      if (next) {
        const owner = d.owner === this.me ? next : d.owner;
        this.doc = { ...d, e: d.e + 1, v: d.v + 1, host: next, owner, s };
        await this.say('st', { d: this.doc });
      }
    } else if (d) await this.say('do', { a: randomId(), x: { type: 'leave' } });
    this.goodbye();
    this.close();
  }
  close() {
    this.closed = true;
    clearInterval(this.timer);
    clearTimeout(this.auto);
    clearTimeout(this.sharing);
    document.removeEventListener('visibilitychange', this.onVisible);
    window.removeEventListener('online', this.onWake);
    window.removeEventListener('pageshow', this.onWake);
    window.removeEventListener('pagehide', this.onHide);
    setTimeout(() => {
      for (const r of this.relays) {
        r.dead = true;
        clearTimeout(r.timer);
        r.shut();
      }
    }, 600);
  }
}

// ---------- who is this ----------

// One player per tab, so two people can share a laptop in two tabs. Closing the
// site and opening it again gives the same player back, and so the same chair.
export async function whoAmI() {
  let tab = null;
  try {
    tab = sessionStorage.getItem('patta:id');
  } catch {
    /* no storage */
  }
  const known = store.get('ids', []);
  const claim = (id, patience) =>
    new Promise((done) => {
      if (!navigator.locks) return done(true);
      const stop = new AbortController();
      const timer = patience && setTimeout(() => stop.abort(), patience);
      const how = patience ? { signal: stop.signal } : { ifAvailable: true };
      navigator.locks
        .request('patta-' + id, how, (lock) => {
          clearTimeout(timer);
          done(!!lock);
          return lock ? new Promise(() => {}) : undefined; // held until this tab closes
        })
        .catch(() => done(false));
    });
  let me = null;
  if (tab && (await claim(tab, 1500))) me = tab;
  for (const id of known) if (!me && (await claim(id))) me = id;
  if (!me) {
    me = randomId(12);
    await claim(me);
    store.set('ids', [...known, me].slice(-10));
  }
  try {
    sessionStorage.setItem('patta:id', me);
  } catch {
    /* no storage */
  }
  return me;
}
