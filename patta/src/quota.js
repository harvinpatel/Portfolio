// Do Teen Paanch (2-3-5) and Satti Atthi (7-8): everyone plays for themselves and
// has their own number of tricks to make.
//
// Whoever falls short owes the difference to whoever went over. They settle each
// trick one of two ways, and it is their choice:
//
// - Owe it. The trick is theirs to give back out of a later hand. Nothing special
//   happens in play: it is a running total, so making one extra pays one back,
//   making none carries it forward, and A owing B owing C becomes A owing C.
// - Cards. The other player picks a card blind from their next hand, looks at it,
//   and keeps it for one of their own or gives it back. That settles the trick.

import { THIRTY, allowed, best, face, power, suitOf } from './cards.js';

const NEED = { dt: [2, 5, 3], sa: [7, 8] }; // from the dealer round to the right

export const quota = (t) => t.game in NEED;
export function needOf(t, seat, dealer = t.hand.dealer) {
  const list = NEED[t.game];
  return list[(seat - dealer + list.length) % list.length];
}

// Cards a seat can choose from right now. In 7-8 that includes the ones lying face
// up on the table. A pile is [face up, face down], and either can be null.
export const openCards = (h, seat) => (h.piles ? [...h.hands[seat], ...h.piles[seat].map((p) => p[0]).filter(Boolean)] : h.hands[seat]);

// Who owes whom, with as few debts as possible. `due` is one number per seat:
// tricks still coming to them, or below zero, tricks they still have to give.
export function debts(due) {
  const pile = (sign) =>
    due
      .map((x, seat) => ({ seat, n: x * sign }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n || a.seat - b.seat);
  const list = [];
  const ups = pile(1);
  for (const down of pile(-1))
    for (const up of ups) {
      const n = Math.min(down.n, up.n);
      if (!n) continue;
      list.push({ from: down.seat, to: up.seat, n });
      down.n -= n;
      up.n -= n;
    }
  return list;
}

// ---------- the referee ----------
//
// A trick is lost through a mistake when the same two cards, played the other way
// round, would have won one more, and the player could tell at the time:
//   missed  played last and could have taken the trick. The card that would have done
//           it won nothing later, or this one would have won there too (`both`)
//   dear    played last and took it with more than it needed
//   waste   threw a good card on a trick that was already lost

export function reviewTricks(t, x) {
  const h = t.hand;
  const n = t.seats.length;
  const plays = h.past.flatMap((k, i) => k.p.map(([seat, card], j) => ({ seat, card, i, j })));
  const at = Object.fromEntries(plays.map((p) => [p.card, p]));
  const as = (seat, card) => ({ seat, card, trump: suitOf(card, x) === h.trump });
  const taker = (list) => list[best(list, x)].seat;
  // What this seat could choose from in trick i: a card on the table only counts
  // once the one on top of it has gone.
  const holding = (seat, i) =>
    plays.filter((p) => p.seat === seat && p.i >= i && !(h.under && h.under[p.card] && at[h.under[p.card]].i >= i)).map((p) => p.card);
  const strength = (card, led) => power(as(0, card), led, x) || (suitOf(card, x) === h.trump ? 200 : 0) + THIRTY.indexOf(face(card)) / 100;

  const found = [];
  for (const p of plays) {
    if (!p.j || t.seats[p.seat].bot) continue; // leading is a judgement call, not a mistake
    const trick = plays.filter((q) => q.i === p.i);
    const before = trick.slice(0, p.j).map((q) => as(q.seat, q.card));
    const led = suitOf(before[0].card, x);
    const can = allowed(holding(p.seat, p.i), led, x);
    if (can.length < 2) continue;
    const takes = (card) => taker([...before, as(p.seat, card)]) === p.seat;
    const last = p.j === n - 1;
    const won = h.past[p.i].w === p.seat;

    // Tricks gained in all by playing `card` here and p.card when `card` was played.
    const gain = (card) => {
      const q = at[card];
      const later = plays.filter((z) => z.i === q.i);
      const same = suitOf(card, x) === suitOf(p.card, x);
      if (!q.j && !same) return 0; // that would have changed what everyone else could play
      if (q.j) {
        const then = holding(p.seat, q.i).map((c) => (c === card ? p.card : c));
        if (!allowed(then, suitOf(later[0].card, x), x).includes(p.card)) return 0;
      }
      const put = (list, from, to) => list.map((z) => as(z.seat, z.card === from ? to : z.card));
      const mine = (list) => (taker(list) === p.seat ? 1 : 0);
      const was = (won ? 1 : 0) + (h.past[q.i].w === p.seat ? 1 : 0);
      return mine(put(trick, p.card, card)) + mine(put(later, card, p.card)) - was;
    };
    const pick = (list) =>
      list
        .filter((c) => c !== p.card)
        .map((c) => ({ c, up: gain(c) }))
        .filter((z) => z.up > 0)
        .sort((a, b) => b.up - a.up || strength(a.c, led) - strength(b.c, led))[0];
    const add = (kind, z) => found.push({ seat: p.seat, kind, trick: p.i + 1, card: p.card, better: z.c, cost: z.up, who: h.past[p.i].w, again: at[z.c].i + 1 });

    if (last && !won) {
      const z = pick(can.filter(takes));
      if (z) {
        add('missed', z);
        found[found.length - 1].both = h.past[at[z.c].i].w === p.seat;
        continue;
      }
    }
    const lower = can.filter((c) => strength(c, led) < strength(p.card, led));
    if (last && won) {
      const z = pick(lower.filter(takes));
      if (z) add('dear', z);
    } else if (!won && !takes(p.card)) {
      const z = pick(lower);
      if (z) add('waste', z);
    }
  }
  // One good card thrown away can show up more than once. Count it once.
  const seen = new Set();
  return found
    .sort((a, b) => b.cost - a.cost || a.trick - b.trick)
    .filter((r) => !seen.has(r.seat + r.again + '') && seen.add(r.seat + r.again + ''))
    .sort((a, b) => a.trick - b.trick);
}
