// Learn by playing: a fixed practice hand on the real table, with a coach.
// Everything runs on this device, no room or connection needed.
import { useEffect, useRef, useState } from 'preact/hooks';
import { botMove } from './bots.js';
import { apply, newTable } from './engine.js';
import { Chip } from './parts.jsx';
import { Table } from './table.jsx';

const hands = (...list) => list.map((x) => x.split(' '));
const bid = (amt) => ({ type: 'bid', amt });
const pass = { type: 'pass' };
const took = (n) => (t) => t.hand.past.length >= n;

// Steps with `want` wait for that move from the player. Steps without it wait
// for a tap on Next. `when` says when a step may appear; the table plays on
// until then. `bids` and `tricks` are what the other three do.
const LESSONS = {
  kt: {
    hands: hands(
      'QS 8S 6S 4S AH 8H 3H AC KC JC 9C 6C 3C',
      'TS 9S 7S 3S KH QH TH 5H 4H 8C 5C AD QD',
      'AS KS JS 9H 7H 2H 4C KD 9D 7D 6D 4D 2D',
      '5S 2S JH 6H QC TC 7C 2C JD TD 8D 5D 3D',
    ),
    bids: [pass, bid(155), pass, pass],
    tricks: ['5C 4C 2C', '9S AS 5S', '7H JH 4H', 'KH 2H 6H', 'AD 4D TD'],
    steps: [
      { say: 'Kali Teeri is about points. Aces, kings, queens, jacks and 10s are worth 10 each, 5s are worth 5, and the black 3♠ is worth 30. One gold dot on a card is five points.' },
      { say: 'First you bid how many points your side will take, out of 250. You have six clubs and no diamonds, which is strong. Open with 150.', want: bid(150), no: 'Bid 150 for now' },
      { say: 'Champak went up to 155. Your hand is worth more. Bid 160.', want: bid(160), no: 'Bid 160 for now' },
      {
        say: 'You won the bid. Pick clubs, your longest suit, as the trump. Then call your bheru, your secret partner. You have no high spade, so call A♠. Whoever holds it is with you.',
        want: { type: 'call', trump: 'C', cards: ['AS'] },
        no: 'Pick clubs as the trump, then the ace of spades',
      },
      { say: "Nobody knows who your bheru is, not even you. You lead. Play A♣. It's the top trump, so it can't lose.", want: 'AC' },
      { say: 'That trick was worth 15. The counter at the top shows it: 15 in hand, target 160. The ring fills with the same points.', when: took(1) },
      { say: 'Now find your bheru. Lead a low spade, 4♠, and see who turns up with the ace.', want: '4S' },
      { say: 'Champak is your bheru, and his points now count for your side. He leads hearts. You have hearts, so you must follow. A♥ takes it.', when: took(2), want: 'AH' },
      { say: "You can't win every trick. Lose one cheaply: lead 3♥.", want: '3H' },
      { say: "Popat leads diamonds and you have none. Now you can throw anything, or cut with a trump. There are 20 points here, so cut with 6♣.", want: '6C' },
      { say: "That's the game: follow suit, cut when you're out, and feed points to your bheru when they're winning. Watch the rest of the hand play out.", when: took(5), go: 'Play the rest', rest: true },
      { say: 'Your side made the bid, so you and Champak score 160 each. Below that is the referee: after every hand it lists what each player got wrong and what it cost.', when: (t) => t.hand.phase === 'done', go: 'Finish', end: true },
    ],
  },
  mk: {
    hands: hands(
      'KS QS 9S 7S 2S AH 9H 6H 3H TC 8C 5C 4C',
      'JS 5S QH JH 4H JC 7C AD KD TD 8D 5D 4D',
      'AS TS 8S 4S 3S TH 5H AC 9C 6C 2C QD 6D',
      '6S KH 8H 7H 2H KC QC 3C JD 9D 7D 3D 2D',
    ),
    bids: [],
    tricks: ['4H TH 7H', 'JC AC 3C', '6D 9D TD'],
    steps: [
      { say: 'Mindi Kot is about the four tens. You and Champak, across from you, are bheru. Popat and Magan are the other team. Catch three tens and you win the hand.' },
      { say: "You lead. Play A♥. Nothing in hearts can beat it.", want: 'AH' },
      { say: 'Your bheru saw your ace was winning and gave you 10♥. One ten in hand, target 3. The ring shows it as a big dot.', when: took(1) },
      { say: "You have 10♣, but don't lead it: someone will catch it. Lead 4♣ and let your bheru try.", want: '4C' },
      { say: "Champak won and leads diamonds. You have none, and there's no trump yet. In cut sir, the first card thrown off suit sets the trump. Spades is your longest suit, so play 2♠.", when: took(2), want: '2S' },
      { say: 'Spades is the trump for the rest of the hand, and you caught a second ten, because Popat threw 10♦ on your trick.', when: took(3) },
      { say: "Follow suit, cut when you can't, and give your tens to your bheru when they're winning. Watch the rest play out.", go: 'Play the rest', rest: true },
      { say: 'Three tens to one. Your team wins the hand. All four would have been a kot. Below the score, the referee lists what each player got wrong.', when: (t) => t.hand.phase === 'done', go: 'Finish', end: true },
    ],
  },
};

// Stands in for a live room, with the same handful of things the table reads.
class Practice {
  constructor(game, name, onChange, onReject) {
    this.lesson = LESSONS[game];
    this.onChange = onChange;
    this.onReject = onReject;
    Object.assign(this, { practice: true, linked: true, alone: true, boss: false, pending: null, seat: 0, step: 0, bidNo: 0, rest: false });
    const boss = { id: 'p0', boss: true };
    let t = newTable(game);
    [name || 'You', 'Popat', 'Champak', 'Magan'].forEach((n, i) => (t = apply(t, { id: 'p' + i, boss: true }, { type: 'join', name: n })));
    t = apply(t, boss, { type: 'start' });
    t.hand.hands = this.lesson.hands.map((h) => [...h]);
    t.hand.dealer = 3;
    t.hand.turn = 0;
    this.table = t;
    this.run();
  }
  online() {
    return true;
  }
  // The step on screen, or null while the others are playing.
  get tip() {
    const s = this.lesson.steps[this.step];
    if (!s) return null;
    const h = this.table.hand;
    if (s.when && !s.when(this.table)) return null;
    if (s.want && (h.turn !== 0 || h.phase === 'trick')) return null;
    return h.phase === 'trick' ? null : s;
  }
  get paused() {
    const s = this.tip;
    return !!s && !s.want;
  }
  get hint() {
    const s = this.tip;
    return s && typeof s.want === 'string' ? s.want : null;
  }
  act(x) {
    const s = this.tip;
    if (!s || !s.want) return this.onReject('Tap Next first');
    const want = typeof s.want === 'string' ? { type: 'play', card: s.want } : s.want;
    const same = Object.keys(want).every((k) => String(x[k]) === String(want[k])); // only what the lesson asks for
    if (!same) return this.onReject(s.no || 'Play the card that stands out');
    this.step++;
    this.move({ seat: 0 }, x);
  }
  next() {
    const s = this.tip;
    if (!s || s.want) return;
    if (s.rest) this.rest = true;
    this.step++;
    this.run();
    this.onChange();
  }
  move(by, x) {
    this.table = apply(this.table, by, x);
    this.run();
    this.onChange();
  }
  run() {
    clearTimeout(this.timer);
    if (this.closed) return;
    const h = this.table.hand;
    if (h.phase === 'done') return;
    if (h.phase === 'trick') {
      this.timer = setTimeout(() => this.move({ seat: -1 }, { type: 'collect' }), this.rest ? 420 : 1900);
      return;
    }
    if (!this.rest && (this.tip || h.turn === 0)) return;
    this.timer = setTimeout(() => this.move({ seat: h.turn }, this.rest ? botMove(this.table, h.turn) : this.script()), this.rest ? 110 : 850);
  }
  // The next line in the script for the other three.
  script() {
    const h = this.table.hand;
    if (h.phase === 'bid') return this.lesson.bids[this.bidNo++];
    const said = h.trick.plays.filter((p) => p.seat !== 0).length;
    return { type: 'play', card: this.lesson.tricks[h.past.length].split(' ')[said] };
  }
  close() {
    this.closed = true;
    clearTimeout(this.timer);
  }
}

// Cards written as A♥ or 10♣ in the coach's lines are shown as little cards.
const SIGN = { '♠': 'S', '♥': 'H', '♣': 'C', '♦': 'D' };
const talk = (text) =>
  text.split(/((?:10|[2-9AKQJ])[♠♥♣♦])/).map((x) => {
    const s = SIGN[x.slice(-1)];
    return s && x.length <= 3 ? <Chip key={x} c={(x.length === 3 ? 'T' : x[0]) + s} /> : x;
  });

export function Tutorial({ game, name, onClose, say }) {
  const [, redraw] = useState(0);
  const live = useRef(null);
  if (!live.current)
    live.current = new Practice(
      game,
      name,
      () => redraw((x) => x + 1),
      say,
    );
  const room = live.current;
  useEffect(() => () => room.close(), []);
  const tip = room.tip;
  const done = tip && tip.end;
  return (
    <div class="shell at-play practice">
      <div class={`coach ${tip ? '' : 'quietly'}`} role="status">
        <header>
          <b>Practice hand</b>
          {!done && (
            <button type="button" class="quiet" onClick={onClose}>
              Leave practice
            </button>
          )}
        </header>
        <p>{tip ? talk(tip.say) : 'Watch the others play.'}</p>
        {tip && !tip.want && (
          <button type="button" class="btn main" onClick={() => (done ? onClose() : room.next())}>
            {tip.go || 'Next'}
          </button>
        )}
      </div>
      <Table room={room} say={say} hint={room.hint} />
    </div>
  );
}
