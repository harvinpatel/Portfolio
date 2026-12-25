// Every game is kept on this device, and the points can leave it in two ways:
//
// - Anyone can open an email with the points filled in, in their own mail app.
// - With a key from Web3Forms (web3forms.com, free), every finished game is
//   emailed by itself. A key stands for one person's inbox and can do nothing
//   but send mail there. It stays on the device it was typed into.

import { GAMES, debts, decksOf, quota } from './engine.js';
import { store } from './net.js';

const SERVICE = 'https://api.web3forms.com/submit';
const STALE = 2 * 3600e3; // a game nobody has touched for this long counts as finished

const names = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);
const changed = () => dispatchEvent(new Event('patta:records'));

export const games = () => store.get('games', []);
export const mail = () => {
  const m = store.get('mail'); // { key, since }
  return m && m.key ? m : null;
};

// Called after every hand and when the game ends.
export function keep(t) {
  const m = t.match;
  if (!m || !m.log.length) return;
  const list = games();
  const i = list.findIndex((g) => g.id === m.id);
  const old = list[i];
  const over = t.phase === 'over';
  if (old && old.log.length === m.log.length && old.over === over) return;
  const g = {
    id: m.id,
    at: old ? old.at : Date.now(),
    last: Date.now(),
    sent: old ? old.sent : 0,
    over,
    game: t.game,
    decks: decksOf(t),
    names: t.seats.map((s) => s.name),
    people: t.seats.filter((s) => !s.bot).length,
    scores: m.scores,
    wins: m.wins,
    kots: m.kots,
    slips: m.slips,
    log: m.log,
    due: m.due, // 2-3-5 and 7-8: haath still owed
  };
  if (old) list[i] = g;
  else list.unshift(g);
  store.set('games', list.slice(0, 200));
  changed();
}

const mark = (id, patch) => {
  store.set('games', games().map((g) => (g.id === id ? { ...g, ...patch } : g)));
  changed();
};

// ---------- a game in words ----------

export const when = (g) => new Date(g.at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const teamNames = (g, x) => names(g.names.filter((_, i) => i % 2 === x));

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Best first: [name, points] for Kali Teeri, [team, hands won, kots] for Mindi Kot, and
// [name, tricks over or under target] for 2-3-5 and 7-8.
export function standings(g) {
  if (g.game === 'mk') return [0, 1].map((x) => [teamNames(g, x), g.wins[x], g.kots[x]]).sort((a, b) => b[1] - a[1] || b[2] - a[2]);
  return g.names.map((n, i) => [n, g.scores[i]]).sort((a, b) => b[1] - a[1]);
}
export function headline(g) {
  const s = standings(g);
  const top = s.filter((x) => x[1] === s[0][1]).map((x) => x[0]);
  if (g.game === 'mk') return top.length > 1 ? `A tie, ${s[0][1]} each` : `${top[0]} won ${s[0][1]} to ${s[1][1]}`;
  if (quota(g)) return s[0][1] ? `${names(top)} ${top.length > 1 ? 'tied, each' : 'won,'} ${s[0][1]} haath up` : 'All square';
  return `${names(top)} ${top.length > 1 ? 'tied' : 'won'} with ${s[0][1]}`;
}
export function handLine(g, x) {
  if (quota(g)) {
    const settled = x.cards.map(([by, from, n]) => ` ${g.names[by]} got to pick ${n === 1 ? 'a card' : `${n} cards`} from ${g.names[from]}.`).join('');
    return `${g.names.map((n, i) => `${n} ${x.took[i]} of ${x.need[i]}`).join(', ')}.${settled}`;
  }
  if (g.game === 'mk') {
    const { tens, tricks } = x;
    if (x.team === null) return 'A draw';
    const lost = 1 - x.team;
    const how = !tens[lost] ? 'a kot, every ten' : tens[0] === tens[1] ? `${tens[0]} tens each, ${tricks[x.team]} haath to ${tricks[lost]}` : `${tens[x.team]} tens to ${tens[lost]}`;
    return `${teamNames(g, x.team)}: ${how}`;
  }
  const side = x.side.map((i) => g.names[i]);
  const rest = g.names.filter((_, i) => !x.side.includes(i));
  const made = x.got >= x.amt;
  const team = side.length > 1 ? `${side[0]} with ${names(side.slice(1))}` : side[0];
  return `${team} bid ${x.amt}, took ${x.got}. ${made ? `Made it, ${x.amt} each.` : `Missed it, ${x.amt} each to ${names(rest)}.`}`;
}
export function slipLine(g) {
  const unit = g.game === 'mk' ? 10 : 1;
  const list = g.names.map((n, i) => [n, g.slips[i] / unit]).filter((x) => x[1]).sort((a, b) => b[1] - a[1]);
  return list.map(([n, x]) => `${n} ${x}`).join(', ');
}
const about = (g) => `${GAMES[g.game].name}, ${g.names.length} players, ${quota(g) ? '' : g.decks === 1 ? 'one deck, ' : 'two decks, '}${count(g.log.length, 'hand')}`;
export const debtLine = (g) => debts(g.due || []).map((d) => `${g.names[d.from]} owes ${g.names[d.to]} ${d.n} haath`).join(', ');

function rows(g, hands = true) {
  const out = { Game: about(g), Played: when(g), Result: headline(g) };
  standings(g).forEach(([who, pts, kots], i) => {
    out[`${i + 1} ${who}`] = quota(g)
      ? pts ? `${Math.abs(pts)} haath ${pts > 0 ? 'over' : 'under'} target in all` : 'level'
      : g.game === 'mk' ? `${count(pts, 'hand')} won, ${count(kots, 'kot')}` : `${pts} points`;
  });
  if (debtLine(g)) out['Still owed'] = debtLine(g);
  if (hands)
    g.log.forEach((x, i) => {
      out[`Hand ${i + 1}`] = handLine(g, x);
    });
  if (slipLine(g)) out[`${quota(g) ? 'Haath' : g.game === 'mk' ? 'Tens' : 'Points'} lost to mistakes`] = slipLine(g);
  return out;
}
const subject = (g) => `Patta: ${headline(g)} (${GAMES[g.game].name}, ${new Date(g.at).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })})`;
const lines = (x) => Object.entries(x).map(([k, v]) => `${k}: ${v}`);
export const inWords = (g) => lines(rows(g)).join('\n');

// Some mail apps ignore a link that is too long, so a long game goes without its hands.
export function mailLink(g) {
  const link = (body) => `mailto:?subject=${encodeURIComponent(subject(g))}&body=${encodeURIComponent(body.join('\r\n'))}`;
  const full = link(lines(rows(g)));
  return full.length < 1900 ? full : link(lines(rows(g, false)));
}

// ---------- sending by itself ----------

// Finds the key even when it was pasted with words around it.
export const cleanKey = (s) => (String(s).toLowerCase().match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/) || [''])[0];

// Resolves to 'sent', 'badkey' or 'failed'.
async function post(key, title, fields) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 20000);
  try {
    const r = await fetch(SERVICE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ access_key: key, from_name: 'Patta', subject: title, ...fields }),
      signal: stop.signal,
    });
    const x = await r.json();
    if (x.success === true) return 'sent';
    return r.status === 400 && /key|form id/i.test(x.message || '') ? 'badkey' : 'failed';
  } catch {
    return 'failed';
  } finally {
    clearTimeout(timer);
  }
}

// Sends a test straight away, so a wrong key shows up now and not after a long game.
export async function turnOn(typed) {
  const key = cleanKey(typed);
  if (!key) return 'badkey';
  const how = await post(key, 'Patta: your points will arrive here', { Note: 'Every game that ends on this device is emailed to you from now on.' });
  if (how === 'sent') {
    store.set('mail', { key, since: Date.now() - 12 * 3600e3 }); // tonight's games count too
    changed();
    sendWaiting();
  }
  return how;
}
export function turnOff() {
  store.set('mail', null);
  changed();
}

export async function send(g) {
  const m = mail();
  if (!m) return 'failed';
  const how = await post(m.key, subject(g), rows(g));
  if (how === 'sent') mark(g.id, { sent: Date.now() });
  return how;
}

// Send whatever is finished and hasn't gone out yet. Games against bots only
// are kept but not emailed.
let sending = false;
export async function sendWaiting() {
  const m = mail();
  if (!m || sending) return null;
  sending = true;
  let last = null;
  try {
    for (const g of games().reverse()) {
      const done = g.over || Date.now() - g.last > STALE;
      if (g.sent || !done || g.people < 2 || g.at < m.since) continue;
      last = await send(g);
      if (last !== 'sent') break;
    }
  } finally {
    sending = false;
  }
  return last;
}
