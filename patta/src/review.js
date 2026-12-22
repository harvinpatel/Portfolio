// The referee. Goes back over a finished hand and finds plays that cost points.
//
// It is meant to be fair, so it only counts a play as a mistake when the player
// could have known better at the time: what was on the table, what was in their
// own hand, and which side the others were known to be on by then. Bots are left
// out. Kinds:
//   gave    put a point card on a trick the other side was already winning
//   missed  played last and could have taken a trick with points in it
//   kept    played last on their bheru's trick, held a point card back, lost it later
//   led     led a point card straight into a higher card of the same suit
//   cut     trumped a trick their bheru had already won
//   bid     bid more than the side could take

import { allowed, best, face, points, rank, suitOf, sum } from './cards.js';

export function review(t) {
  const h = t.hand;
  const n = t.seats.length;
  const kt = t.game === 'kt';
  const x = { trump: h.trump, top3: kt && t.opts.top3 };
  const value = (c) => (kt ? points(c) : c[0] === 'T' ? 10 : 0);
  const plays = h.past.flatMap((k, i) => k.p.map(([seat, card, trump], j) => ({ seat, card, trump: !!trump, i, at: i * n + j })));
  const side = kt ? h.result.side : null;
  const onBidSide = (s) => (kt ? side.includes(s) : s % 2 === 0);
  const together = (a, b) => onBidSide(a) === onBidSide(b);
  const trickOf = (card, seat) => plays.find((p) => p.card === card && p.seat === seat).i;

  // When each called card showed its bheru.
  const foundAt = {};
  if (kt)
    for (const f of h.calls) {
      const at = plays.filter((p) => face(p.card) === f && p.seat !== h.bid.by).map((p) => p.at);
      foundAt[f] = (h.second || []).includes(f) ? at[1] : at[0];
    }

  // What player a could tell about player b just before play number `at`:
  // 1 same side, -1 other side, 0 no way to know yet.
  function knows(a, b, at) {
    if (!kt) return together(a, b) ? 1 : -1;
    const rest = (f) => plays.filter((p) => p.at >= at && face(p.card) === f); // copies still to come
    const holds = (f) => rest(f).some((p) => p.seat === a);
    const sure = (f) => rest(f).every((p) => p.seat === a); // nobody else can be the one
    const open = h.calls.filter((f) => !(foundAt[f] < at));
    const shown = new Set([h.bid.by, ...h.calls.filter((f) => foundAt[f] < at).map((f) => h.found[f])]);
    let mine = shown.has(a);
    if (!mine && open.some(holds)) {
      if (!open.some(sure)) return 0; // might still become the bheru
      mine = true;
    }
    const theirs = shown.has(b);
    if (!theirs && !open.every(sure)) return 0;
    return mine === theirs ? 1 : -1;
  }

  const found = [];
  for (const p of plays) {
    if (t.seats[p.seat].bot) continue;
    const before = plays.slice(p.i * n, p.at);
    const led = before.length ? suitOf(before[0].card, x) : null;
    const live = kt || (!!h.trump && p.at >= h.liveAt);
    let hand = plays.filter((q) => q.seat === p.seat && q.at >= p.at).map((q) => q.card);
    if (h.hidden && h.hidden.seat === p.seat && !live) hand = hand.filter((c) => c !== h.hidden.card);
    const asked = !!h.hidden && p.at === h.liveAt && before.length > 0;
    const can = allowed(hand, led, x, asked);
    if (can.length < 2) continue;
    if (!kt && !h.hidden && p.at === h.liveAt) continue; // cut sir: whatever they threw set the trump

    const as = (c) => ({ seat: p.seat, card: c, trump: live && suitOf(c, x) === x.trump });
    const takes = (c) => best([...before, as(c)], x) === before.length;
    const cheap = (a, b) => value(a) - value(b) || as(a).trump - as(b).trump || rank(a) - rank(b);
    const winner = h.past[p.i].w;
    const lost = !together(winner, p.seat);
    const least = [...can].sort(cheap)[0];
    const add = (kind, cost, better, who, more) => found.push({ seat: p.seat, kind, trick: p.i + 1, card: face(p.card), better: face(better), cost, who, ...more });

    if (!before.length) {
      const by = plays.slice(p.i * n, (p.i + 1) * n).find((q) => q.seat === winner);
      const higher = suitOf(by.card, x) === suitOf(p.card, x) && face(by.card) !== face(p.card);
      if (lost && higher && value(p.card) > value(least)) add('led', value(p.card) - value(least), by.card, winner);
      continue;
    }

    const now = before[best(before, x)].seat;
    const rel = knows(p.seat, now, p.at);
    const last = before.length === n - 1;
    const pot = sum(before.map((q) => value(q.card)));
    const void_ = !hand.some((c) => suitOf(c, x) === led);

    if (rel < 0) {
      if (last && pot >= 10 && !takes(p.card) && (live || !void_)) {
        const winners = can.filter(takes).sort(cheap);
        // Saving the card is fine if it took at least as much later on.
        const paidOff = (c) => {
          const k = h.past[trickOf(c, p.seat)];
          return together(k.w, p.seat) && sum(k.p.map(([, q]) => value(q))) >= pot;
        };
        if (winners.length && !winners.some(paidOff)) {
          add('missed', pot + value(p.card), winners[0], winner);
          continue;
        }
      }
      if (lost && !takes(p.card) && value(p.card) > value(least)) add('gave', value(p.card) - value(least), least, winner, last && takes(least) ? { takes: true } : null);
    } else if (rel > 0 && last) {
      if (!takes(p.card)) {
        const lostLater = can.filter((c) => !takes(c) && value(c) > value(p.card) && !together(h.past[trickOf(c, p.seat)].w, p.seat));
        const c = lostLater.sort((a, b) => value(b) - value(a))[0];
        if (c) add('kept', value(c) - value(p.card), c, h.past[trickOf(c, p.seat)].w);
      } else if (as(p.card).trump && led !== x.trump && can.some((c) => !takes(c))) {
        add('cut', 0, can.filter((c) => !takes(c)).sort(cheap)[0], now);
      }
    }
  }

  if (kt && !h.result.made && !t.seats[h.bid.by].bot) {
    const short = h.result.amt - h.result.got;
    const dropped = sum(found.filter((f) => side.includes(f.seat)).map((f) => f.cost));
    found.push({ seat: h.bid.by, kind: 'bid', trick: 0, cost: 0, short, dropped });
  }
  return found.sort((a, b) => b.cost - a.cost || a.trick - b.trick);
}
