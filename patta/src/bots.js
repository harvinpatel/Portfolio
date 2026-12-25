// Bots fill empty chairs and cover for anyone who drops off.
// They only use what a person in that chair could see: their own cards, the
// cards on the table, and any bheru who has already shown.

import { SUITS, best, face, points, rank, suit, suitOf } from './cards.js';
import { canOpen, decksFor, holdsCall, legal, matesFor, minNextBid, mustBid, needOf, owedBy, quota, rulesOf, totalPoints, winning, wouldWin } from './engine.js';
import { thinkCard, thinkGive, thinkTrump } from './think.js';

const TRICK_PAUSE = 2100;

// What the table should do next without anyone tapping, or null.
export function autoStep(t) {
  if (t.phase !== 'play' || !t.hand) return null;
  const h = t.hand;
  if (h.phase === 'trick') return { wait: TRICK_PAUSE, by: { seat: -1 }, action: { type: 'collect' } };
  const s = t.seats[h.turn];
  if (h.phase === 'done' || !s || (!s.bot && !s.auto)) return null;
  return { wait: PAUSE[h.phase] || 1000, by: { seat: h.turn }, action: botMove(t, h.turn) };
}
const PAUSE = { call: 1600, trump: 1500, pull: 1500, give: 1700, settle: 1500 };

export function botMove(t, seat) {
  const h = t.hand;
  if (h.phase === 'bid') return bid(t, seat);
  if (h.phase === 'call') return call(t, seat);
  if (h.phase === 'hide') return { type: 'hide', card: hideCard(h.hands[seat]) };
  if (h.phase === 'trump') return { type: 'trump', suit: thinkTrump(t, seat) };
  if (h.phase === 'pull') return { type: 'pull', i: Math.floor(Math.random() * h.pull.fan.length) };
  if (h.phase === 'give') return { type: 'give', card: thinkGive(t, seat) };
  if (h.phase === 'settle') return settle(t, seat);
  if (quota(t)) return { type: 'play', card: thinkCard(t, seat) };
  if (canOpen(t, seat) && wantsTrump(t, seat)) return { type: 'open' };
  return { type: 'play', card: card(t, seat) };
}

// One extra trick is easier to find when the next target is a small one.
function settle(t, seat) {
  const n = t.seats.length;
  const next = needOf(t, seat, (t.hand.dealer + 1) % n);
  const owe = n === 3 ? next < 5 : next < 8;
  return { type: 'settle', cards: owe ? [] : owedBy(t, seat).map((d) => [d.to, d.n]) };
}

// ---------- Kali Teeri: bidding ----------

function trumpValue(hand, s, top3) {
  let v = 0;
  const mine = hand.filter((c) => suit(c) === s || (top3 && face(c) === '3S'));
  for (const c of mine) v += top3 && face(c) === '3S' ? 34 : { A: 20, K: 15, Q: 11, J: 8, T: 7 }[c[0]] || 4;
  v += Math.max(0, mine.length - 3) * 7;
  for (const o of SUITS) {
    if (o === s) continue;
    const side = hand.filter((c) => suit(c) === o);
    if (!side.length) v += 8;
    v += 12 * side.filter((c) => c[0] === 'A').length;
    if (side.length > 1 && side.some((c) => c[0] === 'K')) v += 5;
  }
  return v;
}
const bestTrump = (hand, top3) =>
  SUITS.map((s) => ({ s, v: trumpValue(hand, s, top3) })).sort((a, b) => b.v - a.v)[0];

function bid(t, seat) {
  const hand = t.hand.hands[seat];
  const next = minNextBid(t);
  if (mustBid(t)) return { type: 'bid', amt: next };
  const decks = decksFor(t.seats.length, t.opts);
  const share = hand.length / (13 * decks); // fewer cards each at a bigger table
  const base = decks === 2 ? 172 : 101;
  const worth = base + (bestTrump(hand, t.opts.top3).v * 0.95) / Math.sqrt(share);
  const cap = Math.min(totalPoints(t) * 0.86, Math.floor(worth / 5) * 5);
  return next <= cap ? { type: 'bid', amt: next } : { type: 'pass' };
}

function call(t, seat) {
  const hand = t.hand.hands[seat];
  const have = new Set(hand.map(face));
  const { s: trump } = bestTrump(hand, t.opts.top3);
  const count = (s) => hand.filter((c) => suit(c) === s).length;
  const sides = SUITS.filter((s) => s !== trump).sort((a, b) => count(b) - count(a));
  const wish = [
    ...(t.opts.top3 ? ['3S'] : []),
    'A' + trump,
    'K' + trump,
    ...sides.map((s) => 'A' + s),
    'Q' + trump,
    'J' + trump,
    'T' + trump,
    ...sides.map((s) => 'K' + s),
    ...sides.map((s) => 'Q' + s),
    ...SUITS.flatMap((s) => ['J' + s, 'T' + s, '9' + s, '8' + s]),
  ];
  const cards = [...new Set(wish)].filter((c) => !have.has(c)).slice(0, matesFor(t.seats.length, t.opts));
  return { type: 'call', trump, cards };
}

// ---------- Mindi Kot: hidden trump ----------

const longest = (hand) => SUITS.map((s) => hand.filter((c) => suit(c) === s)).sort((a, b) => b.length - a.length)[0];
function hideCard(hand) {
  const long = longest(hand).filter((c) => c[0] !== 'T');
  return (long.length ? long : hand)[Math.floor(Math.max(0, long.length - 1) / 2)];
}
function wantsTrump(t, seat) {
  const h = t.hand;
  if (winning(t) % 2 === seat % 2) return false;
  const ten = h.trick.plays.some((p) => p.card[0] === 'T');
  return ten || h.trick.plays.length === t.seats.length - 1 || h.past.length > h.hands[seat].length;
}

// ---------- choosing a card ----------

const worth = (t, c) => (t.game === 'kt' ? points(c) : c[0] === 'T' ? 30 : 0);

function friends(t, seat) {
  const h = t.hand;
  if (t.game === 'mk') return (s) => s % 2 === seat % 2;
  const known = [h.bid.by, ...h.shown];
  const withBidder = known.includes(seat) || holdsCall(t, seat).length > 0;
  return (s) => s === seat || (withBidder ? known.includes(s) : !known.includes(s));
}

// Nothing left in this suit can beat the card, going by this hand and the tricks
// so far. With two decks that includes its twin, since the later one wins.
function isBoss(t, seat, c) {
  const h = t.hand;
  const seen = [...h.hands[seat], ...h.trick.plays.map((p) => p.card), ...h.past.flatMap((k) => k.p.map(([, q]) => q))];
  const decks = decksFor(t.seats.length, t.opts);
  const out = (r) => decks - seen.filter((q) => face(q) === r + suit(c)).length;
  for (const r of 'AKQJT98765432') {
    if (r === c[0]) return !out(r);
    if (out(r) > 0) return false;
  }
  return true;
}

function card(t, seat) {
  const h = t.hand;
  const can = legal(t, seat);
  if (can.length === 1) return can[0];
  const x = rulesOf(t);
  const isTrump = (c) => !!h.trump && suitOf(c, x) === h.trump;
  const by = (first) => (list) => [...list].sort((a, b) => first(a, b) || isTrump(a) - isTrump(b) || rank(a) - rank(b))[0];
  const cheap = by((a, b) => worth(t, a) - worth(t, b));
  const rich = by((a, b) => worth(t, b) - worth(t, a));
  const plays = h.trick.plays;
  const last = plays.length === t.seats.length - 1;
  const friend = friends(t, seat);

  if (!plays.length) {
    const sure = can.filter((c) => !isTrump(c) && isBoss(t, seat, c));
    if (sure.length) return sure[0];
    if (t.game === 'kt' && seat === h.bid.by) {
      const top = can.filter((c) => isTrump(c) && isBoss(t, seat, c));
      if (top.length) return top[0];
    }
    const low = can.filter((c) => !isTrump(c));
    return cheap(low.length ? low : can);
  }

  const now = winning(t);
  const top = plays[best(plays, x)].card;
  const wins = can.filter((c) => wouldWin(t, seat, c));
  const pot = plays.reduce((a, p) => a + worth(t, p.card), 0);

  if (friend(now)) {
    const safe = last || isBoss(t, seat, top) || (isTrump(top) && rank(top) >= 11);
    const feed = can.filter((c) => !wins.includes(c));
    return safe ? rich(feed.length ? feed : can) : cheap(can);
  }
  if (wins.length) {
    if (last) return rich(wins);
    const strong = wins.filter((c) => isTrump(c) || isBoss(t, seat, c) || rank(c) >= 13);
    if (strong.length && (pot > 0 || strong.some((c) => isBoss(t, seat, c)))) return cheap(strong);
    if (pot >= 10) return [...wins].sort((a, b) => rank(b) - rank(a))[0];
  }
  return cheap(can);
}
