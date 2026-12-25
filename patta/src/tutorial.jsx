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
const over = (t) => t.hand.phase === 'done';
const settling = (t) => t.hand.phase === 'settle';

// Steps with `want` wait for that move from the player. Steps without it wait
// for a tap on Next. `when` says when a step may appear; the table plays on
// until then. `bids` are what the others bid, and `tricks` every card that gets
// played, in order. Where the script ends, bots take over.
//
// 2-3-5 and 7-8 also have `rest`, the cards dealt after the trump is picked. In 7-8
// that is five for under the piles and then the five on top. `pulls` are the cards
// owed from the hand before, and `card` is the one you get, whichever you tap.
const LESSONS = {
  kt: {
    hands: hands(
      'QS 8S 6S 4S AH 8H 3H AC KC JC 9C 6C 3C',
      'TS 9S 7S 3S KH QH TH 5H 4H 8C 5C AD QD',
      'AS KS JS 9H 7H 2H 4C KD 9D 7D 6D 4D 2D',
      '5S 2S JH 6H QC TC 7C 2C JD TD 8D 5D 3D',
    ),
    bids: [pass, bid(155), pass, pass],
    tricks: ['AC 5C 4C 2C', '4S 9S AS 5S', '7H JH AH 4H', '3H KH 2H 6H', 'AD 4D TD 6C'],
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
      { say: 'That haath was worth 15. The counter at the top shows it: 15 in hand, target 160. The ring fills with the same points.', when: took(1) },
      { say: 'Now find your bheru. Lead a low spade, 4♠, and see who turns up with the ace.', want: '4S' },
      { say: 'Champak is your bheru, and his points now count for your side. He leads hearts. You have hearts, so you must follow. A♥ takes it.', when: took(2), want: 'AH' },
      { say: "You can't win every haath. Lose one cheaply: lead 3♥.", want: '3H' },
      { say: "Popat leads diamonds and you have none. Now you can throw anything, or cut with a trump. There are 20 points here, so cut with 6♣.", want: '6C' },
      { say: "That's the game: follow suit, cut when you're out, and feed points to your bheru when they're winning. Watch the rest of the hand play out.", when: took(5), go: 'Play the rest', rest: true },
      { say: 'Your side made the bid, so you and Champak score 160 each. Below that is the referee: after every hand it lists what each player got wrong and what it cost.', when: over, go: 'Finish', end: true },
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
    tricks: ['AH 4H TH 7H', '4C JC AC 3C', '6D 9D 2S TD'],
    steps: [
      { say: 'Mindi Kot is about the four tens. You and Champak, across from you, are bheru. Popat and Magan are the other team. Catch three tens and you win the hand.' },
      { say: "You lead. Play A♥. Nothing in hearts can beat it.", want: 'AH' },
      { say: 'Your bheru saw your ace was winning and gave you 10♥. One ten in hand, target 3. The ring shows it as a big dot.', when: took(1) },
      { say: "You have 10♣, but don't lead it: someone will catch it. Lead 4♣ and let your bheru try.", want: '4C' },
      { say: "Champak won and leads diamonds. You have none, and there's no trump yet. In cut sir, the first card thrown off suit sets the trump. Spades is your longest suit, so play 2♠.", when: took(2), want: '2S' },
      { say: 'Spades is the trump for the rest of the hand, and you caught a second ten, because Popat threw 10♦ on your haath.', when: took(3) },
      { say: "Follow suit, cut when you can't, and give your tens to your bheru when they're winning. Watch the rest play out.", go: 'Play the rest', rest: true },
      { say: 'Three tens to one. Your team wins the hand. All four would have been a kot. Below the score, the referee lists what each player got wrong.', when: over, go: 'Finish', end: true },
    ],
  },
  dt: {
    hands: hands('7H 8S AC 9C 8D', 'QC 8C JC KC TC', '7S KH AD KS JD'),
    rest: hands('QS JS TH 9H QH', 'AH QD 9D TD JH', 'KD 8H 9S TS AS'),
    pulls: [{ by: 0, from: 1, n: 1 }],
    card: 'QC',
    tricks: ['7H 8C 7S', 'AC TC 9S', '8S 8D AS', 'KD 9C 9D', 'JS QD KS', 'TS QS TD', '9H JH KH', '8H TH AH', 'KC JD QC', 'JC AD QH'],
    steps: [
      { say: 'Three players, ten haath, everyone for themselves. The dealer needs 2 haath, the next player 5 and the third 3. The deal moves round, so you get each target in turn. This time you need 5.' },
      {
        say: 'Whoever needs 5 picks the trump, from their first five cards. You have A♣ and 9♣, and 7♥ is a trump whatever you pick. Make it clubs.',
        want: { type: 'trump', suit: 'C' },
        no: 'Pick clubs as the trump',
      },
      { say: "Last hand Popat was one haath short, and he's paying for it with a card. Tap any of his. You can't see what they are.", want: { type: 'pull' } },
      {
        say: 'You got Q♣, a trump, so keep it. Popat gets one of yours instead. Give him 8♦, your only diamond. Then you can cut when someone leads diamonds.',
        want: { type: 'give', card: '8D' },
        no: 'Tap the 8 of diamonds, then give it',
      },
      { say: 'You lead. 7♥ beats every card there is. After it comes 7♠, and then the ace of trump. Play 7♥.', want: '7H' },
      { say: 'One haath in hand, target 5. It even caught 7♠: both sevens count as trumps, so Champak had to follow with it.', when: took(1) },
      { say: 'With both sevens gone, nothing beats A♣. Play it.', want: 'AC' },
      { say: "You can't win every haath. Lead 8♠, your lowest.", want: '8S' },
      { say: 'Champak leads K♦, and you have no diamonds. Cut with 9♣.', want: '9C' },
      { say: "Three in hand, two to go. That's all there is to the play: follow suit, and cut when you can't. Watch the rest of the hand.", when: took(4), go: 'Play the rest', rest: true },
      {
        say: 'You made 4 of your 5, and Champak made one extra. You choose how to settle it. Owe him the haath, or let him pick a card from your next hand, the way you picked from Popat. Take either one.',
        when: settling,
        want: { type: 'settle' },
      },
      {
        say: (t) =>
          t.match.pulls.length
            ? "Champak picks a card from your next hand, and you're even. Below that is the referee: Champak won haath 3 with A♠ when 10♠ was enough, and it cost him another one."
            : "You owe Champak a haath. Make one extra next hand and it's paid. If you can't, it carries forward. Below that is the referee: Champak won haath 3 with A♠ when 10♠ was enough.",
        when: over,
        go: 'Finish',
        end: true,
      },
    ],
  },
  sa: {
    hands: hands('AH JH 9H KC 8D', '9S KH QC 9D QD'),
    rest: hands('TD KS KD 8S AD AC JC JS JD 7S', 'QH TS TC 7H 9C 8H TH QS AS 8C'),
    tricks: ['AC 8C', '8D 9D', 'QS JS', 'AS 9H', 'KC TC', 'JC QC', '9C JD', '7H JH', '9S KS', '7S 8H', '8S QD', 'TD TH', 'TS KD', 'QH AH', 'AD KH'],
    steps: [
      { say: 'Two players, fifteen haath. The dealer needs 7 of them and the other player needs 8. This time you need 8, so you pick the trump, from your first five cards.' },
      { say: 'You have three hearts, with the ace. Make hearts the trump.', want: { type: 'trump', suit: 'H' }, no: 'Pick hearts as the trump' },
      { say: 'Now the rest are dealt. You hold five cards. Ten more lie on the table in front of you: five face up, where Popat can see them too, and five face down under those. You can play from your hand or from the table.' },
      { say: 'You lead. Play A♣ from the table.', want: 'AC' },
      { say: 'The card under it turned over, so 10♦ is yours to play now. The dots are the haath: yours fill up from the left and Popat\'s from the right. The mark is where the two targets meet.', when: took(1) },
      { say: "You can't win every haath. Lead 8♦, your lowest card.", want: '8D' },
      { say: "Popat leads Q♠. You have no spade in your hand, but J♠ is face up on the table, so you have to follow with it.", want: 'JS' },
      { say: "Now you're out of spades. 7♠ doesn't count as one: like 7♥, it's always a trump, and beats even the ace of trump. So you can cut, and 9♥ is enough.", want: '9H' },
      { say: "That's all there is to the play: follow suit from your hand or the table, and cut when you can't. Watch the rest of the hand.", when: took(4), go: 'Play the rest', rest: true },
      {
        say: 'You made 7 of your 8, so Popat has one extra. You choose how to settle it. Owe him the haath and give it back next hand, or let him pick a card from your next hand. Take either one.',
        when: settling,
        want: { type: 'settle' },
      },
      {
        say: (t) =>
          t.match.pulls.length
            ? 'Popat picks a card from your next hand without seeing it. He can keep it and give you one of his, or give it back. Then you\'re even. Below that is the referee, with what each player got wrong.'
            : "You owe Popat a haath. Make one extra next hand and it's paid. If you can't, it carries forward. Below that is the referee, with what each player got wrong.",
        when: over,
        go: 'Finish',
        end: true,
      },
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
    const { hands, rest, pulls = [] } = this.lesson;
    let t = newTable(game);
    [name || 'You', 'Popat', 'Champak', 'Magan'].slice(0, hands.length).forEach((n, i) => (t = apply(t, { id: 'p' + i, boss: true }, { type: 'join', name: n })));
    t = apply(t, boss, { type: 'start' });
    Object.assign(t.hand, { hands: hands.map((h) => [...h]), dealer: hands.length - 1, turn: 0 });
    if (rest) Object.assign(t.hand, { rest, owed: pulls, queue: pulls.map((p) => ({ ...p })) });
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
  get say() {
    const { say } = this.tip;
    return typeof say === 'function' ? say(this.table) : say;
  }
  get hint() {
    const s = this.tip;
    return (s && s.want && (typeof s.want === 'string' ? s.want : s.want.card)) || null;
  }
  act(x) {
    const s = this.tip;
    if (!s || !s.want) return this.onReject('Tap Next first');
    const want = typeof s.want === 'string' ? { type: 'play', card: s.want } : s.want;
    const same = Object.keys(want).every((k) => String(x[k]) === String(want[k])); // only what the lesson asks for
    if (!same) return this.onReject(s.no || 'Play the card that stands out');
    if (x.type === 'pull') {
      const { fan } = this.table.hand.pull;
      const j = fan.indexOf(this.lesson.card);
      [fan[x.i], fan[j]] = [fan[j], fan[x.i]];
    }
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
    if (this.tip || (!this.rest && h.turn === 0)) return;
    this.timer = setTimeout(() => this.move({ seat: h.turn }, this.script()), this.rest ? 110 : 850);
  }
  // What happens next at the table, once you've had your say.
  script() {
    const h = this.table.hand;
    if (h.phase === 'bid') return this.lesson.bids[this.bidNo++];
    const line = this.lesson.tricks[h.past.length];
    return line ? { type: 'play', card: line.split(' ')[h.trick.plays.length] } : botMove(this.table, h.turn);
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
  // On a phone on its side the coach sits above your cards. In 7-8 some of your cards
  // are up there too, and so is the button for giving one away, so then it moves over.
  const aside = room.hint && (game === 'sa' || room.table.hand.phase === 'give');
  return (
    <div class="shell at-play practice">
      <div class={`coach ${tip ? '' : 'quietly'} ${aside ? 'aside' : ''}`} role="status">
        <header>
          <b>Practice hand</b>
          {!done && (
            <button type="button" class="quiet" onClick={onClose}>
              Leave practice
            </button>
          )}
        </header>
        <p>{tip ? talk(room.say) : 'Watch the others play.'}</p>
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
