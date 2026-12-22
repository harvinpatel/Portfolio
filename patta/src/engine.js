// Rules for Kali Teeri and Mindi Kot.
// Pure functions only: no screen, no network, no timers. A table is plain JSON.
// apply(table, by, action) returns a new table, or throws an Error whose
// message can be shown to the player as it is.
//
// Seats are numbered from 0 and play runs to the right. A partner is a bheru.

import { SUITS, SUIT_NAME, allowed, best, deckFor, face, points, power, sortHand, suit, suitOf, sum } from './cards.js';
import { review } from './review.js';

export const MAX_SEATS = 8;
export const GAMES = {
  kt: { name: 'Kali Teeri', sizes: [4, 5, 6, 7, 8] },
  mk: { name: 'Mindi Kot', sizes: [4, 6, 8] },
};

const fail = (why) => {
  throw new Error(why);
};
const copy = (x) => JSON.parse(JSON.stringify(x));

// ---------- chance ----------

let pick = (n) => {
  const cap = Math.floor(0x100000000 / n) * n;
  const b = new Uint32Array(1);
  do crypto.getRandomValues(b);
  while (b[0] >= cap);
  return b[0] % n;
};
export const setRandom = (fn) => {
  pick = fn;
};
function shuffled(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const newId = () => Array.from({ length: 8 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[pick(31)]).join('');

// ---------- table ----------

export function newTable(game = 'kt') {
  return {
    phase: 'lobby', // lobby, play, over
    game,
    opts: { decks: 1, minBid: 150, top3: false, mates: 0, sir: 'cut' },
    seats: [], // { id, name, bot, auto }
    wait: [], // people watching: { id, name }
    match: null, // running score
    hand: null, // the hand being played
  };
}

// One deck for up to six players, two for seven or eight. Two is a choice below that.
export const decksFor = (n, opts) => (n > 6 || opts.decks === 2 ? 2 : 1);
export const deckOf = (t) => deckFor(t.seats.length, decksFor(t.seats.length, t.opts));
export const totalPoints = (t) => 250 * decksFor(t.seats.length, t.opts);
export const lowestBid = (t) => t.opts.minBid * decksFor(t.seats.length, t.opts);
export const tensToWin = (t) => 2 * decksFor(t.seats.length, t.opts) + 1;

export const maxMates = (n) => ({ 4: 1, 5: 2, 6: 2, 7: 3, 8: 3 })[n] || 1;
export const matesFor = (n, opts) => {
  const usual = { 4: 1, 5: 1, 6: 2, 7: 2, 8: 3 }[n] || 1;
  return opts.mates ? Math.min(opts.mates, maxMates(n)) : usual;
};

export const canDeal = (t) => GAMES[t.game].sizes.includes(t.seats.length);
export const nextSeat = (t, s) => (s + 1) % t.seats.length;
export const minNextBid = (t) => (t.hand.bid.amt ? t.hand.bid.amt + 5 : lowestBid(t));
export const mustBid = (t) => t.hand.bid.out.filter((x) => !x).length === 1 && !t.hand.bid.amt;

const BOT_NAMES = ['Popat', 'Champak', 'Chhagan', 'Magan', 'Jetha', 'Bhikhu', 'Raman', 'Kanti'];
// Counts by character, so an emoji is never cut in half.
const cut = (s, n) => Array.from(s).filter((c) => !/^[\ud800-\udfff]$/.test(c)).slice(0, n).join('');
// Two people called Meet become Meet and Meet 2. Bots keep whatever name they took over.
function nameFor(t, id, typed) {
  const name = cut(String(typed || '').replace(/\s+/g, ' ').trim(), 14).trim() || 'Player';
  const taken = [...t.seats.filter((s) => !s.bot), ...t.wait].filter((p) => p.id !== id).map((p) => p.name.toLowerCase());
  let x = name;
  for (let i = 2; taken.includes(x.toLowerCase()); i++) x = `${cut(name, 12).trim()} ${i}`;
  return x;
}

function botName(t) {
  const used = t.seats.map((s) => s.name.toLowerCase());
  return BOT_NAMES.find((x) => !used.includes(x.toLowerCase())) || 'Bot';
}
const freshBot = (t) => ({ id: 'bot-' + newId(), name: botName(t), bot: true, auto: false });

// ---------- play helpers ----------

export const rulesOf = (t) => ({ trump: t.hand.trump, top3: t.game === 'kt' && t.opts.top3 });
export const ledSuit = (t) => (t.hand.trick.plays.length ? suitOf(t.hand.trick.plays[0].card, rulesOf(t)) : null);

export function legal(t, seat) {
  const h = t.hand;
  if (!h || h.phase !== 'play' || h.turn !== seat) return [];
  return allowed(h.hands[seat], ledSuit(t), rulesOf(t), h.trick.opener === seat);
}

// Bandh sir: a player who can't follow suit may ask to see the hidden trump.
export function canOpen(t, seat) {
  const h = t.hand;
  return !!(
    t.game === 'mk' &&
    h &&
    h.hidden &&
    !h.trump &&
    h.phase === 'play' &&
    h.turn === seat &&
    h.trick.plays.length &&
    !h.hands[seat].some((c) => suit(c) === ledSuit(t))
  );
}

export function winning(t) {
  const plays = t.hand.trick.plays;
  return plays.length ? plays[best(plays, rulesOf(t))].seat : -1;
}

export function wouldWin(t, seat, card) {
  const h = t.hand;
  const x = rulesOf(t);
  const led = ledSuit(t);
  if (!led) return true;
  const setsTrump = t.game === 'mk' && !h.trump && !h.hidden && suit(card) !== led; // cut sir
  if (setsTrump) return true;
  const mine = { seat, card, trump: !!h.trump && suitOf(card, x) === h.trump };
  return power(mine, led, x) > 0 && best([...h.trick.plays, mine], x) === h.trick.plays.length;
}

function flash(h, kind, data) {
  h.flash = { n: (h.flash ? h.flash.n : 0) + 1, kind, ...data };
}
const playNo = (t) => t.hand.past.length * t.seats.length + t.hand.trick.plays.length;

function openHidden(t, seat) {
  const h = t.hand;
  h.trump = suit(h.hidden.card);
  h.liveAt = playNo(t);
  h.hands[h.hidden.seat] = sortHand([...h.hands[h.hidden.seat], h.hidden.card]);
  if (h.trick.plays.length) h.trick.opener = seat;
  flash(h, 'open', { seat, suit: h.trump });
}

function setTurn(t, seat) {
  const h = t.hand;
  h.turn = seat;
  // Last card is the hidden one: it has to come back now.
  if (h.hidden && !h.trump && !h.hands[seat].length) openHidden(t, seat);
}

function need(t, game, phase, seat) {
  const h = t.hand;
  if (t.phase !== 'play' || !h || (game && t.game !== game)) fail('No hand is being played right now');
  if (h.phase !== phase) fail('Too late for that');
  if (seat < 0 || h.turn !== seat) fail('Wait for your turn');
  return h;
}

// ---------- who is on which side (Kali Teeri) ----------

const count = (cards, f) => cards.filter((c) => face(c) === f).length;
const copiesHeld = (h, seat, f) => (seat >= 0 ? count(h.hands[seat], f) : 0);
const copiesOut = (t, f) => count(deckOf(t), f);
const copiesPlayed = (h, f) => count([...h.past.flatMap((k) => k.p.map(([, c]) => c)), ...h.trick.plays.map((p) => p.card)], f);
const unfound = (h) => h.calls.filter((f) => h.found[f] === undefined);
// With two decks the bidder says whether the 1st or the 2nd copy played finds the bheru.
export const wantsSecond = (h, f) => (h.second || []).includes(f);

// The bidder has already played their own copy, so it's the other one they are waiting for.
export const playedOwn = (h, f) =>
  [...h.past.flatMap((k) => k.p), ...h.trick.plays.map((p) => [p.seat, p.card])].some(([s, c]) => s === h.bid.by && face(c) === f);

// Called cards this seat still holds. With one deck that makes them the bheru.
// With two it depends on when the other copy comes down.
export const holdsCall = (t, seat) =>
  t.hand.trump && seat !== t.hand.bid.by ? unfound(t.hand).filter((f) => copiesHeld(t.hand, seat, f)) : [];
// Every copy still to be played is in this hand, so nobody else can be the one.
const holdsTheRest = (t, seat, f) =>
  seat !== t.hand.bid.by && copiesHeld(t.hand, seat, f) === copiesOut(t, f) - copiesPlayed(t.hand, f);
export const surelyBheru = (t, seat) => holdsCall(t, seat).some((f) => holdsTheRest(t, seat, f));

// Whether this seat can already tell who is on whose side.
export function sidesKnown(t, seat) {
  const h = t.hand;
  if (h.phase === 'done') return true;
  return !!h.trump && unfound(h).every((f) => holdsTheRest(t, seat, f));
}

export const bidSide = (h) => [h.bid.by, ...h.shown];

// Which side this seat knows it is on: 1 with the bidder, -1 against, 0 can't tell yet.
export function mySide(t, seat) {
  if (seat < 0 || !t.hand.trump) return 0;
  if (bidSide(t.hand).includes(seat) || surelyBheru(t, seat)) return 1;
  return holdsCall(t, seat).length ? 0 : -1;
}

// ---------- dealing and finishing ----------

function deal(t, dealer) {
  const n = t.seats.length;
  const deck = shuffled(deckOf(t));
  const first = (dealer + 1) % n;
  const zero = () => Array(n).fill(0);
  const h = {
    no: (t.hand ? t.hand.no : 0) + 1,
    dealer,
    phase: 'play', // hide, bid, call, play, trick, done
    turn: first,
    hands: Array.from({ length: n }, (_, i) => sortHand(deck.filter((_, k) => k % n === i))),
    trump: null,
    liveAt: 0, // which play the trump started to count from (Mindi Kot)
    trick: { plays: [] },
    last: null,
    past: [], // every finished trick: { w: winner, p: [[seat, card, counted as trump], ...] }
    tricks: zero(),
    pts: zero(),
    flash: t.hand ? t.hand.flash : null,
    result: null,
  };
  if (t.game === 'kt') {
    h.phase = 'bid';
    h.bid = { amt: 0, by: -1, out: Array(n).fill(false), says: Array(n).fill(null) };
    h.calls = []; // called cards, as faces
    h.second = []; // the ones where the 2nd copy played finds the bheru, not the 1st
    h.found = {}; // called card: the seat it made a bheru
    h.shown = []; // bheru everyone knows about, in the order they showed
  } else if (t.opts.sir === 'bandh') h.phase = 'hide';
  t.hand = h;
}

function nextDealer(t) {
  const h = t.hand;
  const n = t.seats.length;
  if (t.game === 'kt') return (h.dealer + 1) % n;
  const r = h.result;
  if (r.team === null) return h.dealer; // a draw is dealt again
  if (r.team === h.dealer % 2) return (h.dealer + 1) % n; // dealer's side won: deal moves on
  return r.sweep ? (h.dealer + 2) % n : h.dealer; // lost: deal again, or their bheru after a whitewash
}

// Mindi Kot: tricks won so far, each with the suits of any tens in it.
export const wonTricks = (t) =>
  t.hand.past.map((k) => ({ team: k.w % 2, tens: k.p.filter(([, c]) => c[0] === 'T').map(([, c]) => suit(c)) }));
export function teamTally(t) {
  const tricks = [0, 0];
  const tens = [0, 0];
  for (const w of wonTricks(t)) {
    tricks[w.team]++;
    tens[w.team] += w.tens.length;
  }
  return { tricks, tens };
}

function finish(t) {
  const h = t.hand;
  const m = t.match;
  h.phase = 'done';
  h.turn = -1;
  if (t.game === 'kt') {
    const side = bidSide(h);
    const got = sum(side.map((s) => h.pts[s]));
    const made = got >= h.bid.amt;
    const delta = t.seats.map((_, i) => (side.includes(i) === made ? h.bid.amt : 0));
    m.scores = m.scores.map((x, i) => x + delta[i]);
    h.result = { side, got, made, amt: h.bid.amt, delta };
    m.log.push({ side, got, amt: h.bid.amt });
  } else {
    const { tricks, tens } = teamTally(t);
    let team = null;
    if (tens[0] !== tens[1]) team = tens[0] > tens[1] ? 0 : 1;
    else if (tricks[0] !== tricks[1]) team = tricks[0] > tricks[1] ? 0 : 1;
    const kot = team !== null && tens[1 - team] === 0;
    const sweep = team !== null && tricks[1 - team] === 0;
    if (team !== null) {
      m.wins[team]++;
      if (kot) m.kots[team]++;
    }
    h.result = { team, tens, tricks, kot, sweep };
    m.log.push({ team, tens, tricks });
  }
  h.review = review(t);
  for (const r of h.review) m.slips[r.seat] += r.cost;
}

// ---------- actions ----------

const boss = (by) => by.boss || fail('Only the person running the table can do that');
const inLobby = (t) => t.phase === 'lobby' || fail('Go back to the lobby to change that');
const lastBot = (t) => t.seats.map((s) => s.bot).lastIndexOf(true);

const ACTIONS = {
  // people
  // Everyone queues. In the lobby whoever is in the queue sits down while there's room.
  join(t, seat, a, by) {
    const name = nameFor(t, by.id, a.name);
    if (seat >= 0) {
      t.seats[seat].name = name;
      t.seats[seat].auto = false;
      return;
    }
    const w = t.wait.find((x) => x.id === by.id);
    if (w) w.name = name;
    else t.wait.push({ id: by.id, name });
    if (t.phase === 'lobby') seatWaiting(t);
  },
  leave(t, seat, a, by) {
    t.wait = t.wait.filter((w) => w.id !== by.id);
    if (seat < 0) return;
    if (t.phase === 'lobby') {
      t.seats.splice(seat, 1);
      seatWaiting(t);
    } else t.seats[seat] = { id: 'bot-' + newId(), name: t.seats[seat].name, bot: true, auto: false };
  },
  // By id: the seats may have moved up since the button was drawn.
  remove(t, seat, a, by) {
    boss(by);
    const i = a.id ? t.seats.findIndex((s) => s.id === a.id) : a.seat;
    if (!t.seats[i]) return;
    if (t.phase === 'lobby') {
      t.seats.splice(i, 1);
      seatWaiting(t);
    } else t.seats[i] = { id: 'bot-' + newId(), name: t.seats[i].name, bot: true, auto: false };
  },
  // Someone watching takes over a bot's chair, or the chair of a player who dropped.
  take(t, seat, a, by) {
    const w = t.wait.find((x) => x.id === by.id) || fail('Join the table first');
    const s = t.seats[a.seat] || fail('That seat is empty');
    if (!s.bot && !s.auto) fail('Someone is sitting there');
    t.seats[a.seat] = { id: by.id, name: w.name, bot: false, auto: false };
    t.wait = t.wait.filter((x) => x.id !== by.id);
  },
  // A bot plays for someone who dropped, until their phone is back. With `idle` the
  // phone is there but nobody is playing on it, so it waits until they say they're back.
  auto(t, seat, a) {
    if (seat < 0) fail('Only players can do that');
    const s = t.seats[a.seat] || fail('That seat is empty');
    if (a.idle && (!t.hand || t.hand.turn !== a.seat)) return; // they just made their move
    s.auto = !!a.on && !s.bot && (a.idle ? 'idle' : true);
  },

  // lobby
  bot(t, seat, a, by) {
    boss(by);
    inLobby(t);
    if (t.seats.length >= MAX_SEATS) fail('This table is full');
    t.seats.push(freshBot(t));
  },
  fill(t, seat, a, by) {
    boss(by);
    inLobby(t);
    const want = GAMES[t.game].sizes.find((x) => x >= t.seats.length);
    while (t.seats.length < want) t.seats.push(freshBot(t));
  },
  swap(t, seat, a, by) {
    boss(by);
    inLobby(t);
    const { a: x, b: y } = a;
    if (!t.seats[x] || !t.seats[y]) fail('Pick two seats to swap');
    [t.seats[x], t.seats[y]] = [t.seats[y], t.seats[x]];
  },
  shuffle(t, seat, a, by) {
    boss(by);
    inLobby(t);
    t.seats = shuffled(t.seats);
  },
  game(t, seat, a, by) {
    boss(by);
    inLobby(t);
    if (!GAMES[a.game]) fail('Pick a game');
    t.game = a.game;
  },
  opts(t, seat, a, by) {
    boss(by);
    inLobby(t);
    const o = a.set || {};
    if ([1, 2].includes(o.decks)) t.opts.decks = o.decks;
    if ([130, 150, 170].includes(o.minBid)) t.opts.minBid = o.minBid;
    if ('top3' in o) t.opts.top3 = !!o.top3;
    if ([0, 1, 2, 3].includes(o.mates)) t.opts.mates = o.mates;
    if (['cut', 'bandh'].includes(o.sir)) t.opts.sir = o.sir;
  },
  // Two people often tap one of these four at the same moment. The second tap
  // finds it done already, and does nothing.
  start(t, seat, a, by) {
    boss(by);
    if (t.phase === 'play') return;
    inLobby(t);
    if (!canDeal(t)) fail(`${GAMES[t.game].name} can't be dealt to ${t.seats.length} players`);
    const n = t.seats.length;
    const zero = () => Array(n).fill(0);
    t.phase = 'play';
    t.hand = null;
    t.match = { id: newId(), scores: zero(), wins: [0, 0], kots: [0, 0], slips: zero(), log: [] };
    deal(t, pick(n));
  },
  again(t, seat) {
    if (seat < 0) fail('Only players can deal');
    if (t.phase !== 'play' || !t.hand || t.hand.phase !== 'done') return;
    deal(t, nextDealer(t));
  },
  // Stop here and show the final points. A hand that isn't finished doesn't count.
  end(t, seat, a, by) {
    boss(by);
    if (t.phase !== 'play') return;
    t.phase = t.match.log.length ? 'over' : 'lobby';
    t.hand = null;
    if (t.phase === 'lobby') backToLobby(t);
  },
  lobby(t, seat, a, by) {
    boss(by);
    if (t.phase !== 'over') return;
    backToLobby(t);
  },

  // Kali Teeri
  bid(t, seat, a) {
    const h = need(t, 'kt', 'bid', seat);
    const amt = Number(a.amt);
    const top = totalPoints(t);
    if (!Number.isInteger(amt) || amt % 5 || amt > top) fail(`Bids go up in fives, to ${top}`);
    if (amt < minNextBid(t)) fail(`Bid ${minNextBid(t)} or more`);
    h.bid.amt = amt;
    h.bid.by = seat;
    h.bid.says[seat] = amt;
    passBid(t);
  },
  pass(t, seat) {
    const h = need(t, 'kt', 'bid', seat);
    if (mustBid(t)) fail('Everyone else passed, so you have to bid');
    h.bid.out[seat] = true;
    h.bid.says[seat] = 'pass';
    passBid(t);
  },
  call(t, seat, a) {
    const h = need(t, 'kt', 'call', seat);
    const want = matesFor(t.seats.length, t.opts);
    if (!SUITS.includes(a.trump)) fail('Pick a trump suit');
    const cards = [...new Set((a.cards || []).map(face))];
    if (cards.length !== want) fail(`Call ${want} bheru ${want === 1 ? 'card' : 'cards'}`);
    for (const f of cards) {
      if (!copiesOut(t, f)) fail('That card is not in this deck');
      if (copiesHeld(h, seat, f) >= copiesOut(t, f)) fail("Call a card you don't have");
    }
    h.trump = a.trump;
    h.calls = cards;
    // A bidder who holds one copy is looking for the other, whenever it comes.
    const second = (a.second || []).map(face);
    h.second = cards.filter((f) => second.includes(f) && copiesOut(t, f) > 1 && !copiesHeld(h, seat, f));
    h.phase = 'play';
    h.turn = seat;
    flash(h, 'call', { seat, suit: a.trump, cards, second: h.second });
  },

  // Mindi Kot, bandh sir
  hide(t, seat, a) {
    const h = need(t, 'mk', 'hide', seat);
    if (!h.hands[seat].includes(a.card)) fail('That card is not in your hand');
    h.hands[seat] = h.hands[seat].filter((c) => c !== a.card);
    h.hidden = { seat, card: a.card };
    h.phase = 'play';
    flash(h, 'hide', { seat });
  },
  open(t, seat) {
    need(t, 'mk', 'play', seat);
    if (!canOpen(t, seat)) fail("You can only ask for the trump when you can't follow suit");
    openHidden(t, seat);
  },

  // both games
  play(t, seat, a) {
    const h = need(t, null, 'play', seat);
    const led = ledSuit(t);
    if (!h.hands[seat].includes(a.card)) fail('That card is not in your hand');
    if (!legal(t, seat).includes(a.card))
      fail(h.trick.opener === seat ? 'You asked for the trump, so play one' : `Follow suit: play ${SUIT_NAME[led]}`);
    if (t.game === 'mk' && !h.trump && !h.hidden && led && suit(a.card) !== led) {
      h.trump = suit(a.card); // cut sir: the first card off suit names the trump
      h.liveAt = playNo(t);
      flash(h, 'cut', { seat, suit: h.trump });
    }
    h.hands[seat] = h.hands[seat].filter((c) => c !== a.card);
    h.trick.plays.push({ seat, card: a.card, trump: !!h.trump && suitOf(a.card, rulesOf(t)) === h.trump });
    const f = face(a.card);
    if (t.game === 'kt' && h.calls.includes(f) && h.found[f] === undefined) {
      if (seat === h.bid.by) flash(h, 'own', { seat, card: f }); // two decks: the bidder had one of the two
      else if (wantsSecond(h, f) && copiesPlayed(h, f) < 2) flash(h, 'first', { seat, card: f });
      else {
        h.found[f] = seat;
        if (h.shown.includes(seat)) flash(h, 'again', { seat, card: f });
        else {
          h.shown.push(seat);
          flash(h, 'bheru', { seat, card: f });
        }
      }
    }
    if (h.trick.plays.length === t.seats.length) {
      h.phase = 'trick';
      h.turn = -1;
      h.trick.win = winning(t);
    } else setTurn(t, nextSeat(t, seat));
  },
  collect(t) {
    const h = t.hand;
    if (!h || h.phase !== 'trick') fail('Nothing to collect');
    const w = h.trick.win;
    h.tricks[w]++;
    h.pts[w] += sum(h.trick.plays.map((p) => points(p.card)));
    h.past.push({ w, p: h.trick.plays.map((p) => [p.seat, p.card, p.trump ? 1 : 0]) });
    h.last = h.trick;
    h.trick = { plays: [] };
    h.phase = 'play';
    if (h.past.length * t.seats.length === deckOf(t).length) finish(t);
    else setTurn(t, w);
  },
};

function backToLobby(t) {
  t.phase = 'lobby';
  t.hand = null;
  t.match = null;
  t.seats.forEach((s) => (s.auto = false));
  seatWaiting(t);
}

function seatWaiting(t) {
  while (t.wait.length) {
    const bot = lastBot(t);
    if (bot < 0 && t.seats.length >= MAX_SEATS) return;
    const { id, name } = t.wait.shift();
    t.seats.splice(bot < 0 ? t.seats.length : bot, 1, { id, name, bot: false, auto: false });
    // a real Raman has sat down, so the bot called Raman picks another name
    for (const s of t.seats) if (s.bot && s.name.toLowerCase() === name.toLowerCase()) s.name = botName(t);
  }
}

function passBid(t) {
  const h = t.hand;
  const live = h.bid.out.map((x, i) => (x ? -1 : i)).filter((i) => i >= 0);
  if (h.bid.amt === totalPoints(t) || (h.bid.amt && live.length === 1)) {
    h.phase = 'call';
    h.turn = h.bid.by;
    return;
  }
  let s = h.turn;
  do s = nextSeat(t, s);
  while (h.bid.out[s]);
  h.turn = s;
}

// by: { id, boss } for a person, { seat } for a move the table makes itself.
export function apply(table, by, action) {
  const known = action && Object.prototype.hasOwnProperty.call(ACTIONS, action.type);
  if (!known || (action.type === 'collect' && by.seat === undefined)) fail('Unknown move');
  const t = copy(table);
  const seat = by.seat !== undefined ? by.seat : t.seats.findIndex((s) => s.id === by.id);
  ACTIONS[action.type](t, seat, action, by);
  return t;
}
