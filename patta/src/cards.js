// Card basics shared by the rules, the bots and the mistakes review.
//
// A card is rank then suit: "AS" is the ace of spades, "TD" the ten of diamonds.
// With two decks the second copy has a 2 on the end: "AS2". face() drops it.

export const SUITS = ['S', 'H', 'C', 'D'];
export const RANKS = '23456789TJQKA';
export const SUIT_NAME = { S: 'spades', H: 'hearts', C: 'clubs', D: 'diamonds' };

export const face = (c) => c.slice(0, 2);
export const suit = (c) => c[1];
export const rank = (c) => RANKS.indexOf(c[0]) + 2;
export const rankLabel = (c) => (c[0] === 'T' ? '10' : c[0]);
export const points = (c) => (face(c) === '3S' ? 30 : 'AKQJT'.includes(c[0]) ? 10 : c[0] === '5' ? 5 : 0);
export const sum = (list) => list.reduce((a, b) => a + b, 0);

// Suit by suit, high to low. Cards named in `first` go in front, in that order.
export const sortHand = (cards, first = []) => {
  const at = (c) => (first.includes(face(c)) ? first.indexOf(face(c)) : first.length);
  return [...cards].sort((a, b) => at(a) - at(b) || SUITS.indexOf(suit(a)) - SUITS.indexOf(suit(b)) || rank(b) - rank(a) || a.length - b.length);
};

// For 2-3-5 and 7-8: eights and up, and the sevens of hearts and spades.
export const THIRTY = SUITS.flatMap((s) => [...'789TJQKA'].map((r) => r + s)).filter((c) => c !== '7C' && c !== '7D');

// Twos come out, clubs first, until everyone gets the same number of cards.
export function deckFor(n, decks = 1) {
  const all = [];
  for (const copy of decks === 2 ? ['', '2'] : ['']) for (const s of SUITS) for (const r of RANKS) all.push(r + s + copy);
  const twos = ['C', 'D', 'H', 'S'].flatMap((s) => (decks === 2 ? [`2${s}`, `2${s}2`] : [`2${s}`]));
  const out = twos.slice(0, all.length % n);
  return all.filter((c) => !out.includes(c));
}

// ---------- who takes a trick ----------
// x: { trump, top }. The cards in `top` belong to the trump suit, whatever that is,
// and beat everything else in it, the first one most of all. It's the 3 of spades in
// one house rule of Kali Teeri, and the 7 of hearts then the 7 of spades in 2-3-5 and 7-8.
// A play is { seat, card, trump }, where trump says it counted as one when played.

const topAt = (c, x) => (x.top ? x.top.indexOf(face(c)) : -1);
export const suitOf = (c, x) => (x.trump && topAt(c, x) >= 0 ? x.trump : suit(c));
const orderOf = (c, x) => (topAt(c, x) >= 0 ? 99 - topAt(c, x) : rank(c));

export function power(p, led, x) {
  const s = suitOf(p.card, x);
  if (p.trump || (s === led && led === x.trump)) return 200 + orderOf(p.card, x);
  return s === led ? orderOf(p.card, x) : 0;
}

// Position of the winning play. When two identical cards meet, the later one wins.
export function best(plays, x) {
  const led = suitOf(plays[0].card, x);
  let at = 0;
  let top = 0;
  plays.forEach((p, i) => {
    const v = power(p, led, x);
    if (v && v >= top) {
      top = v;
      at = i;
    }
  });
  return at;
}

// Cards you may play: follow the suit led if you can. Someone who asked for a
// hidden trump has to play a trump if they hold one.
export function allowed(hand, led, x, asked) {
  if (!led) return hand;
  if (asked) {
    const trumps = hand.filter((c) => suitOf(c, x) === x.trump);
    if (trumps.length) return trumps;
  }
  const same = hand.filter((c) => suitOf(c, x) === led);
  return same.length ? same : hand;
}
