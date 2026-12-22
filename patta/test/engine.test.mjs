import test from 'node:test';
import assert from 'node:assert/strict';
import { deckFor, face, points } from '../src/cards.js';
import {
  GAMES, apply, canOpen, deckOf, decksFor, holdsCall, legal, matesFor, minNextBid, mySide, newTable, playedOwn, setRandom,
  sidesKnown, surelyBheru, teamTally, totalPoints,
} from '../src/engine.js';
import { autoStep, botMove } from '../src/bots.js';

// Repeatable shuffles, so a failure can be replayed.
function seeded(seed) {
  let x = seed >>> 0 || 1;
  return (n) => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x % n;
  };
}
const me = (id) => ({ id, boss: true });

function table(game, n, opts = {}) {
  let t = newTable(game);
  t = apply(t, me('p0'), { type: 'opts', set: opts });
  for (let i = 0; i < n; i++) t = apply(t, me('p' + i), { type: 'join', name: 'P' + i });
  return t;
}
const start = (game, n, opts) => apply(table(game, n, opts), me('p0'), { type: 'start' });
const bidding = (amt, by = 0) => ({ amt, by, out: [], says: [] });

// Put a hand into an exact position.
function setUp(game, hands, extra = {}, opts = {}) {
  const t = start(game, hands.length, opts);
  t.hand.hands = hands.map((x) => x.split(' ').filter(Boolean));
  t.hand.phase = 'play';
  t.hand.turn = 0;
  Object.assign(t.hand, extra);
  return t;
}
const playAll = (t, cards) => {
  for (const c of cards) t = apply(t, { seat: t.hand.turn }, { type: 'play', card: c });
  return t;
};
const collect = (t) => apply(t, { seat: -1 }, { type: 'collect' });

// ---------- decks ----------

test('one deck to six players, two decks to eight, twos come out until the deal is even', () => {
  const want = { '4-1': [13, 0], '5-1': [10, 2], '6-1': [8, 4], '4-2': [26, 0], '5-2': [20, 4], '6-2': [17, 2], '7-2': [14, 6], '8-2': [13, 0] };
  for (const [key, [each, out]] of Object.entries(want)) {
    const [n, decks] = key.split('-').map(Number);
    const d = deckFor(n, decks);
    assert.equal(d.length, each * n, key);
    assert.equal(52 * decks - d.length, out, key);
    assert.equal(new Set(d).size, d.length);
    assert.equal(d.filter((c) => c[0] === '2').length, 4 * decks - out); // only twos are ever dropped
    assert.equal(d.reduce((a, c) => a + points(c), 0), 250 * decks);
    assert.equal(d.filter((c) => c[0] === 'T').length, 4 * decks);
  }
  assert.equal(decksFor(6, { decks: 1 }), 1);
  assert.equal(decksFor(6, { decks: 2 }), 2);
  assert.equal(decksFor(7, { decks: 1 }), 2); // seven and eight always need two
  assert.equal(decksFor(8, { decks: 1 }), 2);
});

// ---------- tricks ----------

test('highest card of the suit led wins when nobody cuts', () => {
  let t = setUp('kt', ['9H 2S', 'KH 4S', 'AD 6S', 'TH 7S'], { trump: 'C', bid: bidding(150) });
  t = playAll(t, ['9H', 'KH', 'AD', 'TH']);
  assert.equal(t.hand.trick.win, 1);
  t = collect(t);
  assert.equal(t.hand.pts[1], 30); // K, A and 10
  assert.equal(t.hand.turn, 1);
});

test('a low trump beats an ace, and a higher trump beats that', () => {
  const t = playAll(setUp('kt', ['AH 2S', '4C 4S', '9C 6S', 'TH 7S'], { trump: 'C', bid: bidding(150) }), ['AH', '4C', '9C', 'TH']);
  assert.equal(t.hand.trick.win, 2);
});

test('you have to follow suit when you can', () => {
  const t = playAll(setUp('kt', ['AH 2S', '4C 3H', '9C 6S', 'TH 7S'], { trump: 'C', bid: bidding(150) }), ['AH']);
  assert.deepEqual(legal(t, 1), ['3H']);
  assert.throws(() => apply(t, { id: 'p1' }, { type: 'play', card: '4C' }), /Follow suit: play hearts/);
  assert.throws(() => apply(t, { id: 'p2' }, { type: 'play', card: '9C' }), /Wait for your turn/);
});

test('two decks: when two identical cards meet, the later one wins', () => {
  const x = { trump: 'C', bid: bidding(300) };
  assert.equal(playAll(setUp('kt', ['AH 2S', 'AH2 4S', '9H 6S', 'TH 7S'], x, { decks: 2 }), ['AH', 'AH2', '9H', 'TH']).hand.trick.win, 1);
  assert.equal(playAll(setUp('kt', ['AH 2S', '4C 4S', '4C2 6S', 'TH 7S'], x, { decks: 2 }), ['AH', '4C', '4C2', 'TH']).hand.trick.win, 2);
  // two worthless discards never win, identical or not
  assert.equal(playAll(setUp('kt', ['9H 2S', 'KD 4S', 'KD2 6S', '4H 7S'], x, { decks: 2 }), ['9H', 'KD', 'KD2', '4H']).hand.trick.win, 0);
});

test('3 of spades: ordinary by default, top trump when the house rule is on', () => {
  const x = { trump: 'H', bid: bidding(150) };
  const hands = ['AH 2S', '3S 4D', '9H 6S', 'KH 7S'];
  const plain = playAll(setUp('kt', hands, x), ['AH']);
  assert.deepEqual(legal(plain, 1).sort(), ['3S', '4D']); // no hearts, so anything goes
  assert.equal(playAll(plain, ['3S', '9H', 'KH']).hand.trick.win, 0);

  const top = playAll(setUp('kt', hands, x, { top3: true }), ['AH']);
  assert.deepEqual(legal(top, 1), ['3S']); // it counts as a heart now, so it has to follow
  assert.equal(playAll(top, ['3S', '9H', 'KH']).hand.trick.win, 1);
});

// ---------- Kali Teeri ----------

test('bidding: passes are final, bids climb in fives, last player is stuck with the minimum', () => {
  let t = start('kt', 4);
  const turn = () => ({ seat: t.hand.turn });
  assert.throws(() => apply(t, turn(), { type: 'bid', amt: 145 }), /150 or more/);
  assert.throws(() => apply(t, turn(), { type: 'bid', amt: 152 }), /fives/);
  assert.throws(() => apply(t, turn(), { type: 'bid', amt: 255 }), /250/);
  const first = t.hand.turn;
  for (let i = 0; i < 3; i++) t = apply(t, turn(), { type: 'pass' });
  assert.equal(t.hand.turn, (first + 3) % 4);
  assert.throws(() => apply(t, turn(), { type: 'pass' }), /you have to bid/);
  t = apply(t, turn(), { type: 'bid', amt: 150 });
  assert.equal(t.hand.phase, 'call');

  t = start('kt', 4);
  const a = t.hand.turn;
  t = apply(t, turn(), { type: 'bid', amt: 150 });
  t = apply(t, turn(), { type: 'pass' });
  t = apply(t, turn(), { type: 'bid', amt: 170 });
  t = apply(t, turn(), { type: 'pass' });
  assert.equal(t.hand.turn, a);
  t = apply(t, turn(), { type: 'pass' });
  assert.equal(t.hand.phase, 'call');
  assert.equal(t.hand.bid.by, (a + 2) % 4);

  t = start('kt', 8); // two decks: everything doubles
  assert.equal(minNextBid(t), 300);
  t = apply(t, turn(), { type: 'bid', amt: 500 });
  assert.equal(t.hand.phase, 'call');
});

test('one deck: whoever holds the called card is the bheru, and only they know it', () => {
  let t = start('kt', 6);
  t = apply(t, { seat: t.hand.turn }, { type: 'bid', amt: 250 });
  const s = t.hand.turn;
  const other = (s + 2) % 6;
  const [x, y] = t.hand.hands[other];
  const own = t.hand.hands[s][0];
  assert.throws(() => apply(t, { seat: s }, { type: 'call', trump: 'H', cards: [x] }), /2 bheru cards/);
  assert.throws(() => apply(t, { seat: s }, { type: 'call', trump: 'H', cards: [x, own] }), /don't have/);
  t = apply(t, { seat: s }, { type: 'call', trump: 'H', cards: [x, y] });
  assert.equal(t.hand.turn, s);
  assert.equal(surelyBheru(t, other), true);
  assert.equal(sidesKnown(t, other), true); // holds both, so knows there is nobody else
  assert.equal(sidesKnown(t, s), false);
  assert.equal(sidesKnown(t, (s + 1) % 6), false);
});

test('two decks: the first other player to put the called card down is the bheru', () => {
  const x = { trump: 'C', calls: ['AH'], found: {}, shown: [], bid: bidding(300) };
  // the bidder holds one ace of hearts too, and playing it does not count
  let t = setUp('kt', ['AH 9S', '4H 6S', 'AH2 7S', '6H 8S'], x, { decks: 2 });
  assert.equal(surelyBheru(t, 2), false); // seat 2 can't know who has the other one
  assert.deepEqual(holdsCall(t, 2), ['AH']);
  assert.deepEqual(holdsCall(t, 0), []);
  t = playAll(t, ['AH', '4H']);
  assert.deepEqual(t.hand.shown, []);
  t = playAll(t, ['AH2', '6H']);
  assert.deepEqual(t.hand.shown, [2]);
  assert.equal(t.hand.trick.win, 2);

  // two others hold it: only the first to play it joins
  t = setUp('kt', ['9H 9S', 'AH 6S', 'AH2 7S', '6H 8S'], x, { decks: 2 });
  t = playAll(t, ['9H', 'AH', 'AH2', '6H']);
  assert.deepEqual(t.hand.shown, [1]);

  // you may call a card you hold one of, but not one you hold both of
  t = setUp('kt', ['AH AS AS2', '4H', 'AH2', '6H'], { phase: 'call', bid: bidding(300) }, { decks: 2 });
  assert.throws(() => apply(t, { seat: 0 }, { type: 'call', trump: 'C', cards: ['AS'] }), /don't have/);
  assert.equal(apply(t, { seat: 0 }, { type: 'call', trump: 'C', cards: ['AH'] }).hand.phase, 'play');
});

test('two decks: the bidder can ask for the second one played instead', () => {
  const x = { trump: 'C', calls: ['AH'], second: ['AH'], found: {}, shown: [], bid: bidding(300) };
  // seats 1 and 2 hold one each, and neither can tell until one of them is down
  let t = setUp('kt', ['9H 9S', 'AH 6S', 'AH2 7S', '6H 8S'], x, { decks: 2 });
  assert.deepEqual([1, 2, 3].map((s) => mySide(t, s)), [0, 0, -1]);
  t = playAll(t, ['9H', 'AH']);
  assert.deepEqual(t.hand.shown, []);
  assert.deepEqual([t.hand.flash.kind, t.hand.flash.seat, t.hand.flash.card], ['first', 1, 'AH']);
  assert.equal(mySide(t, 1), -1); // went first, so against the bidder
  assert.equal(surelyBheru(t, 2), true); // and whoever has the other one now knows
  assert.equal(sidesKnown(t, 2), true);
  assert.equal(sidesKnown(t, 3), false);
  t = playAll(t, ['AH2', '6H']);
  assert.deepEqual([t.hand.shown, t.hand.found], [[2], { AH: 2 }]);
  assert.equal(t.hand.trick.win, 2); // the later twin takes the trick too

  // someone holding both is the bheru either way, but only shows with the second
  t = setUp('kt', ['9H 4H', '6S 7S', 'AH AH2', '6H 8H'], x, { decks: 2 });
  assert.equal(surelyBheru(t, 2), true);
  t = collect(playAll(t, ['9H', '6S', 'AH', '6H']));
  assert.deepEqual(t.hand.shown, []);
  assert.equal(surelyBheru(t, 2), true);
  assert.deepEqual(playAll(t, ['AH2']).hand.shown, [2]);
});

test('two decks: first or second is chosen card by card', () => {
  const six = ['AH QS QS2 2C', '4H', 'AH2', '6H', '5H', '7H'];
  const call = (cards, second) =>
    apply(setUp('kt', six, { phase: 'call', bid: bidding(300) }, { decks: 2 }), { seat: 0 }, { type: 'call', trump: 'C', cards, second }).hand;
  assert.deepEqual(call(['KS', 'KD'], ['KD']).second, ['KD']);
  assert.deepEqual(call(['KS', 'KD']).second, []); // first, unless told otherwise
  assert.deepEqual(call(['KS', 'KD'], ['QD']).second, []); // not a card that was called
  assert.deepEqual(call(['AH', 'KD'], ['AH', 'KD']).second, ['KD']); // holding one means you want the other
  // with one deck there is no second one
  const one = setUp('kt', ['9H', 'AH', '7H', '6H'], { phase: 'call', bid: bidding(150) });
  assert.deepEqual(apply(one, { seat: 0 }, { type: 'call', trump: 'C', cards: ['AH'], second: ['AH'] }).hand.second, []);
});

test("two decks: once the bidder's own copy is down, the other holder is certain", () => {
  const x = { trump: 'C', calls: ['AH'], found: {}, shown: [], bid: bidding(300) };
  let t = setUp('kt', ['AH 9S', '4H 6S', 'AH2 7S', '6H 8S'], x, { decks: 2 });
  assert.equal(mySide(t, 2), 0);
  assert.equal(playedOwn(t.hand, 'AH'), false);
  t = playAll(t, ['AH']);
  assert.equal(playedOwn(t.hand, 'AH'), true);
  assert.deepEqual([t.hand.flash.kind, t.hand.shown], ['own', []]); // the table says whose it was
  assert.equal(mySide(t, 2), 1);
  assert.equal(sidesKnown(t, 1), false);
});

test('scoring: every hand is played out, then the winning side each get the bid', () => {
  // Replay the last trick of a full hand with the points already taken fixed.
  const last = (pts) => {
    const past = Array.from({ length: 12 }, () => ({ w: 0, p: [] }));
    let t = setUp('kt', ['9H', '4H', 'AH', '7H'], {
      trump: 'C', calls: ['AH'], found: {}, shown: [], bid: bidding(150), pts, past,
    });
    t = playAll(t, ['9H', '4H', 'AH', '7H']);
    t.seats.forEach((s) => (s.bot = true)); // nothing to review in a made-up hand
    return collect(t);
  };
  let t = last([100, 40, 45, 25]);
  assert.equal(t.hand.phase, 'done');
  assert.deepEqual(t.hand.result, { side: [0, 2], got: 155, made: true, amt: 150, delta: [150, 0, 150, 0] });
  assert.deepEqual(t.match.scores, [150, 0, 150, 0]);
  t = last([60, 80, 45, 55]);
  assert.equal(t.hand.result.made, false);
  assert.deepEqual(t.match.scores, [0, 150, 0, 150]);
});

// ---------- Mindi Kot ----------

test('cut sir: the first card off suit names the trump and wins the trick', () => {
  let t = playAll(setUp('mk', ['AH 2S', '5D 4S', 'KH 6S', 'QD 7S']), ['AH', '5D']);
  assert.equal(t.hand.trump, 'D');
  t = playAll(t, ['KH', 'QD']);
  assert.equal(t.hand.trick.win, 3); // overcut with the queen
});

test('bandh sir: ask, the card goes back, you must cut, earlier cards of that suit do not count', () => {
  const hands = ['AH 2S', 'KD 4S', '6D 6C', 'QH 7S'];
  let t = setUp('mk', hands, { hidden: { seat: 3, card: '9D' } }, { sir: 'bandh' });
  t = playAll(t, ['AH', 'KD']); // seat 1 throws a diamond without asking
  assert.equal(t.hand.trump, null);
  assert.equal(canOpen(t, 2), true);
  t = apply(t, { id: 'p2' }, { type: 'open' });
  assert.equal(t.hand.trump, 'D');
  assert.ok(t.hand.hands[3].includes('9D'));
  assert.throws(() => apply(t, { id: 'p2' }, { type: 'play', card: '6C' }), /play one/);
  t = playAll(t, ['6D', 'QH']);
  assert.equal(t.hand.trick.win, 2); // the king went down before the trump was opened
});

test('bandh sir: the hidden trump turns out to be the suit that was led, so the highest of it wins', () => {
  let t = setUp('mk', ['6H 2S', 'KH 4S', '9S 6C', '7S 8S'], { hidden: { seat: 3, card: '3H' } }, { sir: 'bandh' });
  t = playAll(t, ['6H', 'KH', '9S']);
  t = apply(t, { id: 'p3' }, { type: 'open' });
  assert.deepEqual([t.hand.trump, legal(t, 3)], ['H', ['3H']]);
  t = playAll(t, ['3H']);
  assert.equal(t.hand.trick.win, 1); // the king, not the three that came after the trump was named
});

test('bandh sir: nobody asks, so the highest card of the suit led wins', () => {
  let t = setUp('mk', ['9H 2S', 'KD 4S', '6D 6C', 'QH 7S'], { hidden: { seat: 3, card: '9D' } }, { sir: 'bandh' });
  t = playAll(t, ['9H', 'KD', '6D', 'QH']);
  assert.equal(t.hand.trick.win, 3);
  assert.equal(t.hand.trump, null);
});

test('mindi kot results: tens first, then tricks, kot for all of them', () => {
  const end = (won) => {
    const past = won.map(([team, ...tens]) => ({ w: team, p: tens.map((s) => [team, 'T' + s, 0]) }));
    let t = setUp('mk', ['9H', '4H', 'KH', '7H'], { past });
    t = playAll(t, ['9H', '4H', 'KH', '7H']); // team 0 takes the last trick
    t.seats.forEach((s) => (s.bot = true));
    return collect(t).hand.result;
  };
  const rest = (a, b) => [...Array(a).fill([0]), ...Array(b).fill([1])];
  let r = end([[1, 'S', 'H'], [1, 'C'], [0, 'D'], ...rest(9, 0)]);
  assert.equal(r.team, 1); // three tens beat eleven tricks
  assert.equal(r.kot, false);
  r = end([[1, 'S', 'H'], [0, 'C', 'D'], ...rest(5, 5)]);
  assert.deepEqual([r.team, r.tricks], [0, [7, 6]]); // two tens each, so tricks decide
  r = end([[0, 'S', 'H', 'C', 'D'], ...rest(5, 6)]);
  assert.deepEqual([r.team, r.kot, r.sweep], [0, true, false]);
  r = end([[0, 'S', 'H', 'C', 'D'], ...rest(11, 0)]);
  assert.deepEqual([r.kot, r.sweep], [true, true]);
});

// ---------- people ----------

test('lobby: a person joining takes a bot chair, and a late joiner can take over a bot', () => {
  let t = table('mk', 2);
  t = apply(t, me('p0'), { type: 'fill' });
  assert.deepEqual(t.seats.map((s) => s.bot), [false, false, true, true]);
  t = apply(t, { id: 'p9' }, { type: 'join', name: 'Late' });
  assert.equal(t.seats.length, 4);
  assert.equal(t.seats[3].name, 'Late');
  assert.throws(() => apply(t, { id: 'p9', boss: false }, { type: 'start' }), /running the table/);
  t = apply(t, me('p0'), { type: 'start' });
  t = apply(t, { id: 'px' }, { type: 'join', name: 'Later' });
  assert.equal(t.wait.length, 1);
  assert.throws(() => apply(t, { id: 'px' }, { type: 'take', seat: 0 }), /sitting there/);
  t = apply(t, { id: 'px' }, { type: 'take', seat: 2 });
  assert.equal(t.seats[2].name, 'Later');
  assert.equal(t.wait.length, 0);
  t = apply(t, { id: 'px' }, { type: 'leave' });
  assert.equal(t.seats[2].bot, true); // a bot finishes the hand for them
});

test('lobby: when all eight chairs are taken the ninth person queues, and sits down when one frees up', () => {
  let t = table('kt', 8);
  t = apply(t, { id: 'ninth' }, { type: 'join', name: 'Ninth' });
  t = apply(t, { id: 'tenth' }, { type: 'join', name: 'Tenth' });
  assert.equal(t.seats.length, 8);
  assert.deepEqual(t.wait.map((w) => w.name), ['Ninth', 'Tenth']);
  t = apply(t, { id: 'ninth' }, { type: 'join', name: 'Ninth' }); // asking again doesn't lose your place
  t = apply(t, { id: 'p3' }, { type: 'leave' });
  assert.equal(t.seats.at(-1).id, 'ninth');
  t = apply(t, me('p0'), { type: 'remove', id: 'p1' });
  assert.equal(t.seats.at(-1).id, 'tenth');
  assert.deepEqual([t.seats.length, t.wait.length], [8, 0]);
  t = apply(t, { id: 'late' }, { type: 'join', name: 'Late' });
  t = apply(t, { id: 'late' }, { type: 'leave' }); // gave up waiting
  assert.equal(t.wait.length, 0);
});

test('names: two people never share one, emoji stay whole, bots make way', () => {
  let t = newTable('kt');
  const sit = (id, name) => (t = apply(t, me(id), { type: 'join', name })).seats.find((s) => s.id === id).name;
  assert.equal(sit('a', 'Meet'), 'Meet');
  assert.equal(sit('b', ' meet '), 'meet 2');
  assert.equal(sit('c', 'Meet'), 'Meet 3');
  assert.equal(sit('b', 'meet'), 'meet 2'); // coming back doesn't change it
  assert.equal(sit('a', 'Meet'), 'Meet');
  assert.equal(sit('d', '   '), 'Player');
  assert.equal(sit('e', 'Harvin Patel 🔥🔥'), 'Harvin Patel 🔥');
  assert.equal(sit('f', 'abc\ud83d'), 'abc'); // half an emoji
  assert.doesNotThrow(() => t.seats.forEach((s) => encodeURIComponent(s.name)));
  t = apply(newTable('kt'), me('a'), { type: 'join', name: 'Harvin' });
  for (let i = 0; i < 3; i++) t = apply(t, me('a'), { type: 'bot' });
  assert.deepEqual(t.seats.map((s) => s.name), ['Harvin', 'Popat', 'Champak', 'Chhagan']);
  t = apply(t, { id: 'b' }, { type: 'join', name: 'Popat' }); // takes the last bot's chair
  assert.equal(new Set(t.seats.map((s) => s.name)).size, 4);
  assert.equal(t.seats[3].name, 'Popat');
});

test('a bot covers for someone who stopped playing until they say they are back', () => {
  let t = start('mk', 4);
  const s = t.hand.turn;
  assert.equal(autoStep(t), null);
  t = apply(t, me('p' + ((s + 1) % 4)), { type: 'auto', seat: s, on: true, idle: true });
  assert.equal(t.seats[s].auto, 'idle');
  assert.equal(autoStep(t).action.type, 'play');
  t = apply(t, { id: 'p' + s }, { type: 'join', name: 'P' + s });
  assert.equal(t.seats[s].auto, false);
  assert.equal(autoStep(t), null);
});

test('taps that come too late do nothing: the seats moved, the move was made, someone else tapped first', () => {
  let t = table('kt', 5);
  t = apply(t, { id: 'p1' }, { type: 'leave' }); // everyone below moves up one
  t = apply(t, me('p0'), { type: 'remove', id: 'p2' });
  assert.deepEqual(t.seats.map((s) => s.id), ['p0', 'p3', 'p4']);
  t = apply(t, me('p0'), { type: 'remove', id: 'p2' });
  assert.equal(t.seats.length, 3);

  const same = (a, x) => assert.deepEqual(apply(a, me('p0'), { type: x }), a);
  t = table('kt', 4);
  same(t, 'lobby');
  same(t, 'end');
  same(t, 'again');
  t = apply(t, me('p0'), { type: 'start' });
  same(t, 'start');
  same(t, 'again');

  const s = t.hand.turn;
  t = apply(t, { id: 'p' + s }, { type: 'bid', amt: 160 });
  t = apply(t, me('p' + ((s + 1) % 4)), { type: 'auto', seat: s, on: true, idle: true });
  assert.equal(t.seats[s].auto, false); // they had just bid, so no bot
});

test('one person can be the bheru for two called cards, which leaves the side one short', () => {
  let t = setUp('kt', ['9H 4D', 'AH AD', '7H 7D', '6H 6D'], {
    trump: 'C', calls: ['AH', 'AD'], found: {}, shown: [], bid: bidding(150), pts: [100, 40, 45, 25],
    past: Array.from({ length: 11 }, () => ({ w: 0, p: [] })),
  });
  t = collect(playAll(t, ['9H', 'AH', '7H', '6H']));
  assert.equal(t.hand.flash.kind, 'bheru');
  t = playAll(t, ['AD']);
  assert.deepEqual([t.hand.flash.kind, t.hand.flash.seat, t.hand.shown], ['again', 1, [1]]);
  t.seats.forEach((s) => (s.bot = true));
  t = collect(playAll(t, ['7D', '6D', '4D']));
  assert.deepEqual(t.hand.result.side, [0, 1]);
  assert.deepEqual(t.match.scores, [150, 150, 0, 0]);
});

test('ending the game: straight to the lobby before a hand is done, final points after one', () => {
  setRandom(seeded(5));
  let t = apply(start('kt', 4), me('p0'), { type: 'end' });
  assert.equal(t.phase, 'lobby');
  t = start('kt', 4);
  while (t.hand.phase !== 'done') t = t.hand.phase === 'trick' ? collect(t) : apply(t, { seat: t.hand.turn }, botMove(t, t.hand.turn));
  t = apply(t, { id: 'p2' }, { type: 'again' });
  assert.throws(() => apply(t, { id: 'p2' }, { type: 'end' }), /running the table/);
  t = apply(t, me('p0'), { type: 'end' });
  assert.equal(t.phase, 'over');
  assert.equal(t.match.log.length, 1);
  t = apply(t, me('p0'), { type: 'lobby' });
  assert.equal(t.phase, 'lobby');
  assert.equal(t.match, null);
});

test('the table knows when it has to act by itself', () => {
  let t = table('kt', 1);
  assert.equal(autoStep(t), null);
  t = apply(t, me('p0'), { type: 'fill' });
  t = apply(t, me('p0'), { type: 'start' });
  const step = autoStep(t);
  if (t.seats[t.hand.turn].bot) assert.ok(step.wait > 0);
  else assert.equal(step, null);
  t = apply(t, { id: 'p0' }, { type: 'auto', seat: 0, on: true });
  assert.ok(autoStep(t));
});

// ---------- the referee ----------

// Plays the given tricks as the end of a hand, then returns what the referee
// says about them. In Kali Teeri seat 0 is the bidder and seat 2 the bheru, who
// showed in an earlier trick unless `hiddenBheru` says the card is still to come.
function judged(game, tricks, { amt = 150, hiddenBheru = false, decks = 1, second = [] } = {}) {
  const hands = [[], [], [], []];
  tricks.forEach(({ from, cards }) => cards.split(' ').forEach((c, i) => hands[(from + i) % 4].push(c)));
  const kt = game === 'kt';
  let t = setUp(
    game,
    hands.map((h) => h.join(' ')),
    kt ? { trump: 'C', bid: bidding(amt), calls: ['AD'], second, found: hiddenBheru ? {} : { AD: 2 }, shown: hiddenBheru ? [] : [2] } : {},
    { decks },
  );
  t.hand.turn = tricks[0].from;
  const skip = deckOf(t).length / 4 - tricks.length;
  const quiet = (c2) => ({ w: 0, p: [[0, '4S', 0], [1, '4S', 0], [2, c2, 0], [3, '4S', 0]] });
  t.hand.past = Array.from({ length: skip }, (_, i) => quiet(kt && !hiddenBheru && i === 0 ? 'AD' : '4S'));
  for (const { from, cards } of tricks) {
    assert.equal(t.hand.turn, from, `trick should be led by ${from}`);
    t = collect(playAll(t, cards.split(' ')));
  }
  return t.hand.review.filter((r) => r.trick > skip || !r.trick).map((r) => ({ ...r, trick: r.trick && r.trick - skip }));
}
const of = (list, seat) => list.filter((r) => r.seat === seat);

test('referee: points thrown on a trick the other side was winning', () => {
  const r = judged('kt', [
    { from: 0, cards: 'KH 6H 7H TH' },
    { from: 0, cards: '9H 8H JH 4H' },
  ]);
  assert.deepEqual(of(r, 3), [{ seat: 3, kind: 'gave', trick: 1, card: 'TH', better: '4H', cost: 10, who: 0 }]);
});

test('referee: playing last and passing up points you could have taken', () => {
  let r = judged('kt', [
    { from: 0, cards: 'KH 6H TH 4H' },
    { from: 0, cards: '9H 8H 7H AH' }, // the ace only ever took itself
  ]);
  assert.deepEqual(of(r, 3), [{ seat: 3, kind: 'missed', trick: 1, card: '4H', better: 'AH', cost: 20, who: 0 }]);
  r = judged('kt', [
    { from: 0, cards: 'KH 6H 7H 4H' },
    { from: 0, cards: 'QH 8H TH AH' }, // saving it paid off, so no complaint
  ]);
  assert.deepEqual(of(r, 3), []);
});

test('referee: holding points back on your bheru, then losing them', () => {
  const r = judged('kt', [
    { from: 3, cards: '6H AH 7H 4H' },
    { from: 0, cards: '9H KH TH 8H' },
  ]);
  assert.deepEqual(of(r, 2), [{ seat: 2, kind: 'kept', trick: 1, card: '4H', better: 'TH', cost: 10, who: 1 }]);
});

test('referee: trumping a trick your bheru already had', () => {
  const r = judged('kt', [
    { from: 3, cards: '6H AH 7H 9C' },
    { from: 2, cards: '8S 7S 6S 9S' },
  ]);
  assert.deepEqual(of(r, 2), [{ seat: 2, kind: 'cut', trick: 1, card: '9C', better: '8S', cost: 0, who: 0 }]);
});

test('referee: leading points into a higher card', () => {
  const r = judged('kt', [
    { from: 0, cards: 'KH AH 7H 4H' },
    { from: 1, cards: '9S 8S 7S 6D' },
  ]);
  assert.deepEqual(of(r, 0).filter((q) => q.kind !== 'bid'), [{ seat: 0, kind: 'led', trick: 1, card: 'KH', better: 'AH', cost: 10, who: 1 }]);
});

test('referee: nothing you could not have known is held against you', () => {
  // The bheru has not shown yet, so seat 3 can't know seat 2 is on the other side.
  const r = judged('kt', [
    { from: 2, cards: 'KH TH 7H 6H' },
    { from: 2, cards: 'AD 4H 7D 8D' },
  ], { hiddenBheru: true });
  assert.deepEqual(of(r, 3), []);
});

test('referee: with the second one called, you are judged from the moment you could know', () => {
  const rest = [
    { from: 1, cards: '8D AD2 9D 3D' },
    { from: 2, cards: '4H 8H 9H 5S' },
  ];
  const first = { from: 0, cards: '4D AD 6D 7D' }; // seat 1 goes first, so seat 2 must be the bheru
  const gift = { from: 1, cards: 'KH TH 6H 7H' }; // seat 2 hands seat 1 a ten
  const how = { hiddenBheru: true, decks: 2, second: ['AD'], amt: 300 };
  assert.deepEqual(of(judged('kt', [first, gift, ...rest], how), 2), [{ seat: 2, kind: 'gave', trick: 2, card: 'TH', better: '4H', cost: 10, who: 1 }]);
  // the same ten before either ace is down: seat 1 could have been a friend
  const early = [gift, { from: 1, cards: 'AD 6D 7D 4D' }, ...rest];
  assert.deepEqual(of(judged('kt', early, how), 2), []);
});

test('referee: mindi kot counts tens, and bots are left alone', () => {
  const tricks = [
    { from: 0, cards: 'KH 6H 7H TH' },
    { from: 0, cards: '9H 8H JH 4H' },
  ];
  assert.deepEqual(judged('mk', tricks), [{ seat: 3, kind: 'gave', trick: 1, card: 'TH', better: '4H', cost: 10, who: 0 }]);
});

test('referee: a missed bid says how far short it was', () => {
  const r = judged('kt', [
    { from: 0, cards: 'KH 6H 7H TH' },
    { from: 0, cards: '9H 8H JH 4H' },
  ], { amt: 200 });
  const bid = r.find((q) => q.kind === 'bid');
  assert.deepEqual([bid.seat, bid.short, bid.dropped], [0, 170, 0]); // 30 points in this made-up ending
});

// ---------- whole matches ----------

for (const [game, sizes] of Object.entries(GAMES).map(([g, x]) => [g, x.sizes])) {
  const variants =
    game === 'kt'
      ? [{ top3: false }, { top3: true }, { mates: 1 }, { decks: 2 }, { decks: 2, top3: true, mates: 3 }]
      : [{ sir: 'cut' }, { sir: 'bandh' }, { sir: 'cut', decks: 2 }, { sir: 'bandh', decks: 2 }];
  for (const n of sizes)
    for (const opts of variants)
      for (const brain of ['random', 'bots'])
        test(`${game} with ${n} players, ${JSON.stringify(opts)}, ${brain}: 40 full hands`, () => {
          const rnd = seeded(n * 7919 + brain.length * 31 + JSON.stringify(opts).length);
          setRandom(rnd);
          let t = start(game, n, opts);
          const total = totalPoints(t);
          const cards = deckOf(t).length;
          let hands = 0;
          let steps = 0;
          while (hands < 40) {
            assert.ok(++steps < 90000, 'a hand never finished');
            const h = t.hand;
            if (h.phase === 'done') {
              const r = h.result;
              // every card was played, once, and every point went somewhere
              const all = h.past.flatMap((k) => k.p.map(([, c]) => c));
              assert.equal(all.length, cards);
              assert.equal(new Set(all).size, cards);
              if (game === 'kt') {
                assert.equal(h.pts.reduce((a, b) => a + b, 0), total);
                assert.equal(r.made, r.got >= r.amt);
                assert.equal(r.side.length, new Set(r.side).size);
                assert.ok(r.side.length >= 2 && r.side.length <= 1 + matesFor(n, t.opts));
                for (const f of h.calls) {
                  const down = h.past.flatMap((k) => k.p).filter(([, c]) => face(c) === f);
                  const others = down.filter(([s]) => s !== h.bid.by);
                  if (h.second.includes(f)) assert.equal(others.length, 2); // never when the bidder held one
                  assert.equal(h.found[f], others[h.second.includes(f) ? 1 : 0][0]);
                }
              } else {
                const { tens, tricks } = teamTally(t);
                assert.equal(tens[0] + tens[1], total / 62.5);
                assert.equal((tricks[0] + tricks[1]) * n, cards);
                if (r.team !== null) assert.ok(tens[r.team] > tens[1 - r.team] || tricks[r.team] > tricks[1 - r.team]);
              }
              for (const m of h.review) {
                assert.ok(m.cost >= 0 && m.cost % 5 === 0);
                if (m.kind !== 'bid') assert.ok(m.better && m.trick >= 1);
              }
              hands++;
              t = apply(t, { id: 'p1' }, { type: 'again' });
              continue;
            }
            const now = [...h.hands.flat(), ...h.trick.plays.map((p) => p.card), ...(h.hidden && !h.trump ? [h.hidden.card] : []), ...h.past.flatMap((k) => k.p.map(([, c]) => c))];
            assert.equal(now.length, cards); // no card is ever lost
            if (h.phase === 'trick') {
              t = collect(t);
              continue;
            }
            const seat = h.turn;
            let a = botMove(t, seat);
            if (brain === 'random') {
              if (h.phase === 'call') a = { ...a, second: a.cards.filter(() => rnd(2)) };
              if (h.phase === 'bid') a = rnd(3) || h.bid.out.filter((x) => !x).length === 1 ? a : { type: 'pass' };
              if (h.phase === 'play') {
                const can = legal(t, seat);
                assert.ok(can.length, 'a player had no legal card');
                a = canOpen(t, seat) && rnd(2) ? { type: 'open' } : { type: 'play', card: can[rnd(can.length)] };
              }
              if (h.phase === 'hide') a = { type: 'hide', card: h.hands[seat][rnd(h.hands[seat].length)] };
            }
            t = apply(t, { seat }, a);
          }
        });
}
