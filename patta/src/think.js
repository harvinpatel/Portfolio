// How a bot thinks in 2-3-5 and 7-8, where only its own tricks count.
//
// It can't see the other hands, so it deals the missing cards out at random many
// times, plays every deal to the end with a simple rule of thumb, and goes with the
// card that won it the most tricks on average. It only uses what a person in that
// chair could know: its own cards, the ones face up, what has been played, and who
// couldn't follow which suit.

import { SUITS, THIRTY, face, rank, suitOf } from './cards.js';
import { legal, topCards } from './engine.js';

const ID = Object.fromEntries(THIRTY.map((c, i) => [c, i]));
const ids = (list) => list.map((c) => ID[face(c)]);

// Suit and strength of every card once the trump is known.
function lens(trump, top) {
  const x = { trump, top };
  return {
    T: SUITS.indexOf(trump),
    S: THIRTY.map((c) => SUITS.indexOf(suitOf(c, x))),
    V: THIRTY.map((c) => (top.includes(c) ? 99 - top.indexOf(c) : rank(c))),
  };
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- playing a made-up deal to the end ----------
// g: { n, hands, piles, turn, down, best, by, led }, cards as numbers, -1 for none.

const beats = (L, a, b) => (L.S[a] === L.S[b] ? L.V[a] > L.V[b] : L.S[a] === L.T);
const open = (g, s) => {
  if (!g.piles) return g.hands[s];
  const list = [...g.hands[s]];
  for (const p of g.piles[s]) if (p[0] >= 0) list.push(p[0]);
  return list;
};
const canPlay = (L, cards, led) => {
  if (led < 0) return cards;
  const same = cards.filter((c) => L.S[c] === led);
  return same.length ? same : cards;
};
const weakest = (L, cards) => cards.reduce((a, b) => ((L.S[b] === L.T) - (L.S[a] === L.T) || L.V[b] - L.V[a]) < 0 ? b : a);

function put(g, L, s, c) {
  const i = g.hands[s].indexOf(c);
  if (i >= 0) g.hands[s].splice(i, 1);
  else for (const p of g.piles[s]) if (p[0] === c) p[0] = -1;
  if (!g.down || beats(L, c, g.best)) {
    if (!g.down) g.led = L.S[c];
    g.best = c;
    g.by = s;
  }
  g.down++;
  if (g.down < g.n) {
    g.turn = (s + 1) % g.n;
    return -1;
  }
  g.down = 0;
  g.led = -1;
  g.turn = g.by;
  if (g.piles)
    for (const row of g.piles)
      for (const p of row)
        if (p[0] < 0) {
          p[0] = p[1];
          p[1] = -1;
        }
  return g.by;
}

// Win if nobody after you can beat it, as cheaply as possible. Otherwise lose cheaply.
function thumb(g, L) {
  const s = g.turn;
  const can = canPlay(L, open(g, s), g.led);
  if (can.length === 1) return can[0];
  const after = [];
  for (let i = 1; i < g.n - g.down; i++) after.push(open(g, (s + i) % g.n));
  const holds = (c) => {
    if (g.down && !beats(L, c, g.best)) return false;
    const led = g.down ? g.led : L.S[c];
    return after.every((cards) => !canPlay(L, cards, led).some((q) => beats(L, q, c)));
  };
  const wins = can.filter(holds);
  return weakest(L, wins.length ? wins : can);
}
function finish(g, L, me) {
  let mine = 0;
  for (;;) {
    if (!open(g, g.turn).length) return mine;
    if (put(g, L, g.turn, thumb(g, L)) === me) mine++;
  }
}
const clone = (g) => ({ ...g, hands: g.hands.map((h) => [...h]), piles: g.piles && g.piles.map((r) => r.map((p) => [...p])) });

// ---------- dealing the cards it can't see ----------
// shape: hands, piles as above with null wherever a card is hidden. `never[s]` are suits
// seat s can't be holding.

function dealer(shape, L, never) {
  const known = new Set([...shape.gone, ...shape.hands.flat(), ...(shape.piles || []).flat(2)].filter((c) => c !== null && c >= 0));
  const hidden = THIRTY.map((_, i) => i).filter((i) => !known.has(i));
  const order = shape.hands.map((_, s) => s).sort((a, b) => never[b].size - never[a].size);
  return () => {
    const pool = shuffle([...hidden]);
    const draw = (s) => {
      const i = pool.findIndex((c) => !never[s].has(L.S[c]));
      return pool.splice(Math.max(0, i), 1)[0];
    };
    const hands = [];
    for (const s of order) hands[s] = shape.hands[s].map((c) => (c === null ? draw(s) : c));
    const piles = shape.piles && shape.piles.map((r) => r.map((p) => p.map((c) => (c === null ? pool.pop() : c))));
    return { n: hands.length, hands, piles };
  };
}
const blank = (n) => Array(n).fill(null);
const free = (n) => Array.from({ length: n }, () => new Set());

// The option with the best average over the same made-up deals.
function bestOf(options, times, make, play) {
  const total = options.map(() => 0);
  for (let i = 0; i < times; i++) {
    const g = make();
    options.forEach((o, k) => (total[k] += play(clone(g), o)));
  }
  let at = 0;
  total.forEach((x, k) => x > total[at] && (at = k));
  return options[at];
}

// ---------- the decisions ----------

const TIMES = 48;

export function thinkCard(t, seat) {
  const can = legal(t, seat);
  if (can.length === 1) return can[0];
  const h = t.hand;
  const n = t.seats.length;
  const L = lens(h.trump, topCards(t));
  const tricks = [...h.past.map((k) => k.p.map(([s, c]) => ({ s, c: ID[c] }))), h.trick.plays.map((p) => ({ s: p.seat, c: ID[p.card] }))];
  const never = free(n);
  for (const k of tricks) for (const p of k.slice(1)) if (L.S[p.c] !== L.S[k[0].c]) never[p.s].add(L.S[k[0].c]);
  const make = dealer(
    {
      gone: tricks.flat().map((p) => p.c),
      hands: h.hands.map((x, s) => (s === seat ? ids(x) : blank(x.length))),
      piles: h.piles && h.piles.map((r) => r.map(([up, under]) => [up ? ID[up] : -1, under ? null : -1])),
    },
    L,
    never,
  );
  const now = h.trick.plays.map((p) => ({ s: p.seat, c: ID[p.card] }));
  const start = { turn: seat, down: 0, led: -1, best: -1, by: -1 };
  for (const p of now) {
    if (!start.down || beats(L, p.c, start.best)) {
      if (!start.down) start.led = L.S[p.c];
      start.best = p.c;
      start.by = p.s;
    }
    start.down++;
  }
  // Cheapest first, so a tie goes to the card that costs least.
  const options = ids(can).sort((a, b) => (L.S[a] === L.T) - (L.S[b] === L.T) || L.V[a] - L.V[b]);
  const c = bestOf(options, TIMES, () => ({ ...make(), ...start }), (g, o) => (put(g, L, seat, o) === seat ? 1 : 0) + finish(g, L, seat));
  return THIRTY[c];
}

export function thinkTrump(t, seat) {
  const n = t.seats.length;
  const each = THIRTY.length / n;
  const mine = ids(t.hand.hands[seat]);
  const table = t.game === 'sa' && t.opts.piles !== false;
  const inHand = table ? 5 : each;
  const make = dealer(
    {
      gone: [],
      hands: t.seats.map((_, s) => (s === seat ? [...mine, ...blank(inHand - 5)] : blank(inHand))),
      piles: table ? t.seats.map(() => Array.from({ length: 5 }, () => [null, null])) : null,
    },
    { S: [] },
    free(n),
  );
  const many = (s) => t.hand.hands[seat].filter((c) => c[1] === s).length;
  const options = [...SUITS].sort((a, b) => many(b) - many(a)).map((s) => ({ s, L: lens(s, topCards(t)) }));
  return bestOf(options, TIMES, () => ({ ...make(), turn: seat, down: 0, led: -1, best: -1, by: -1 }), (g, o) => finish(g, o.L, seat)).s;
}

// What to hand over for a card just picked from someone: any of its own, or that same one.
export function thinkGive(t, seat) {
  const h = t.hand;
  const n = t.seats.length;
  const { from, card } = h.pull;
  const L = lens(h.trump, topCards(t));
  const got = ID[card];
  const mine = ids(h.hands[seat]);
  const make = dealer(
    {
      gone: [got], // it goes wherever the choice puts it
      hands: h.hands.map((x, s) => (s === seat ? mine : blank(x.length))),
      piles: h.piles && h.piles.map((r) => r.map(([up]) => [ID[up], null])),
    },
    L,
    free(n),
  );
  const turn = (h.dealer + 1) % n;
  const c = bestOf([got, ...mine], TIMES, () => ({ ...make(), turn, down: 0, led: -1, best: -1, by: -1 }), (g, o) => {
    if (o !== got) g.hands[seat] = [...g.hands[seat].filter((q) => q !== o), got];
    g.hands[from].push(o);
    return finish(g, L, seat);
  });
  return THIRTY[c];
}
