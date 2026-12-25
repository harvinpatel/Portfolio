// The card table: points counter, seats, ring, trick, your hand, and whatever
// you have to decide next.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { SUITS, SUIT_NAME, face, points, rankLabel, suit, suitOf } from './cards.js';
import {
  bidSide,
  canOpen,
  deckOf,
  decksOf,
  holdsCall,
  ledSuit,
  legal,
  lowestBid,
  matesFor,
  minNextBid,
  mustBid,
  mySide,
  needOf,
  playedOwn,
  quota,
  rulesOf,
  sidesKnown,
  surelyBheru,
  teamTally,
  tensToWin,
  topCards,
  totalPoints,
  wantsSecond,
  wonTricks,
} from './engine.js';
import { Back, Card, Chip, PointsRing, Suit, TricksRing, cardName, initial, play as sound, useSize } from './parts.jsx';
import { Result } from './results.jsx';
import { Piles, PullBox, QuotaLine, QuotaRing, Quotas, SettleBox, TrumpBox, haath, onTable, owedLines, toneOf } from './tricks.jsx';

const clamp = (lo, x, hi) => Math.max(lo, Math.min(x, hi));

// Where everything sits. k is how many chairs to the right of you: you are 0,
// at the bottom, and play goes round to the right.
function plan(W, H, n) {
  const small = W < 560;
  const sw = small ? 72 : 100;
  const sh = small ? 72 : 90;
  const head = n === 3 ? 14 : sh; // with three players nobody sits straight across
  const R = clamp(44, Math.min(W / 2 - sw - 6, (H - head - 32) / 2), 205);
  const cx = W / 2;
  const cy = Math.max(head + 14 + R, (H + head) / 2 - 2);
  const rx = Math.min(W / 2 - sw / 2 - 2, R + sw / 2 + 34);
  const up = Math.min(cy - sh / 2 - 6, R + sh / 2 + 10);
  const down = Math.min(H - cy - sh / 2, R + 10);
  const bend = (v) => Math.sign(v) * Math.abs(v) ** 0.7;
  const angle = (k) => (2 * Math.PI * k) / n;
  const tw = clamp(32, R * (n > 6 ? 0.36 : n > 4 ? 0.41 : 0.47), 88);
  const chairs = Array.from({ length: n }, (_, k) => {
    const y = bend(Math.cos(angle(k)));
    return { x: cx + bend(Math.sin(angle(k))) * rx, y: cy + y * (y < 0 ? up : down) };
  });
  // On a short screen the chairs down each side would overlap, so space them out evenly.
  for (const side of [-1, 1]) {
    const col = chairs.slice(1).filter((c) => (c.x - cx) * side > 1).sort((a, b) => a.y - b.y);
    if (!col.some((c, i) => i && c.y - col[i - 1].y < sh - 8 && Math.abs(c.x - col[i - 1].x) < sw)) continue;
    col.forEach((c, i) => {
      c.x = cx + ((c.x - cx) * (W / 2 - sw / 2 - 2)) / rx;
      c.y = sh / 2 + ((H - sh) * i) / (col.length - 1);
    });
  }
  return {
    R,
    cx,
    cy,
    tw,
    seat: (k) => chairs[k],
    card(k) {
      const far = n > 6 ? 0.64 : n > 4 ? 0.6 : 0.52;
      return { x: Math.sin(angle(k)) * R * far, y: Math.cos(angle(k)) * R * far };
    },
  };
}

// 7-8 with cards on the table: theirs along the top, the trick in the middle with a
// player on each side of it, and the line of dots at the bottom. When it's too short
// for that, the player goes up next to their cards.
function duel(W, H) {
  const small = W < 560;
  const sw = small ? 72 : 100;
  const pile = clamp(38, Math.min((W - 40) / 5, H * 0.2), small ? 48 : 72); // width of a card in their row
  const top = pile * 1.42 + 12;
  const room = H - 26 - top;
  const cy = top + room / 2;
  const tw = clamp(34, room / 1.62, small ? 66 : 92);
  const beside = room < 78;
  return {
    R: 90,
    cx: W / 2,
    cy,
    tw,
    pile,
    shift: beside ? sw : 0, // how far their cards move over for that
    line: { width: Math.min(W - 24, 15 * 24), y: H - 14 },
    // next to the trick, and not all the way out at the side of a wide screen
    seat: (k) => ({ x: W / 2 + (k ? -1 : 1) * Math.min(W / 2 - sw / 2 - 4, tw * 1.1 + sw / 2 + 40), y: beside && k ? top / 2 + 6 : cy }),
    card: (k) => ({ x: (k ? -0.6 : 0.6) * tw, y: (k ? -0.06 : 0.06) * tw }),
  };
}

// What this game's cards look like: in 2-3-5 and 7-8 the top sevens are dressed up.
const look = (t) => (quota(t) && topCards(t).length ? 'q7' : t.game);

// A beep and a buzz when it becomes your turn, and again if nothing happens for a while.
const NUDGES = [10000, 22000, 36000];
function useTurnCall(turn) {
  const [nudge, setNudge] = useState(0);
  useEffect(() => {
    setNudge(0);
    if (!turn) return;
    const buzz = (x) => navigator.vibrate && navigator.vibrate(x);
    sound('turn');
    buzz([60, 70, 60]);
    const later = NUDGES.map((ms, i) =>
      setTimeout(() => {
        setNudge(i + 1);
        sound('nudge');
        buzz([90, 80, 90, 80, 90]);
      }, ms / (window.PATTA_SPEED || 1)),
    );
    return () => later.forEach(clearTimeout);
  }, [turn]);
  return nudge;
}

export function Table({ room, say, hint }) {
  const t = room.table;
  const h = t.hand;
  const n = t.seats.length;
  const seat = room.seat;
  const from = seat < 0 ? 0 : seat;
  const area = useRef();
  const size = useSize(area);
  const laid = onTable(t);
  const p = (laid ? duel : plan)(size.w || 390, size.h || 400, n);
  const k = (s) => (s - from + n) % n;

  // The number on the ring steps aside when a player sits right where it would go.
  const clear = (x, y) =>
    t.seats.every((_, i) => {
      const at = p.seat(k(i));
      return i === seat || Math.abs(at.x - p.cx - x) > 46 || Math.abs(at.y - p.cy - y) > 44;
    });

  const [pick, setPick] = useState(null);
  // While someone picks from your cards, you see them in the order they do.
  const picked = h.phase === 'pull' && h.pull.from === seat;
  const mine = seat < 0 ? [] : picked ? h.pull.fan : h.hands[seat];
  const myTurn = seat >= 0 && h.turn === seat && t.seats[seat].auto !== 'idle';
  const choosing = myTurn && ['play', 'hide', 'give'].includes(h.phase);
  const can = h.phase === 'hide' || h.phase === 'give' ? mine : legal(t, seat);
  const busy = !!room.pending;
  useEffect(() => setPick(null), [h.no, h.phase, h.turn]);
  // Looking at the card you just picked is still the same turn.
  const stage = h.phase === 'give' ? 'pull' : h.phase;
  const nudge = useTurnCall(myTurn && !room.paused ? [h.no, h.past.length, stage, h.queue ? h.queue.length : 0].join() : null);
  useEffect(() => {
    document.title = myTurn ? 'Your turn - Patta' : 'Patta';
    return () => (document.title = 'Patta');
  }, [myTurn]);
  const down = h.trick.plays.length;
  useEffect(() => {
    if (down) sound('card');
  }, [down]);
  useEffect(() => {
    if (h.phase === 'done') sound('win');
  }, [h.phase]);

  const put = (c) => {
    if (busy) return;
    room.act({ type: h.phase, card: c }); // play it, hide it, or give it away
    setPick(null);
  };
  const tap = (c) => {
    if (!choosing || busy) return;
    if (!can.includes(c))
      return say(h.trick.opener === seat ? 'You asked for the trump, so play one' : `Follow suit: play ${SUIT_NAME[ledSuit(t)]}`);
    if (pick === c) put(c);
    else setPick(c);
  };

  const Box = myTurn && !room.paused && { call: CallBox, trump: TrumpBox, pull: PullBox, settle: SettleBox }[h.phase];
  const cards = { t, can, choosing, pick, tap, hint, game: look(t) };
  const own = <MyPiles {...cards} seat={seat} />;
  return (
    <div class={`play ${h.phase === 'done' ? 'ended' : Box ? 'calling' : ''} ${laid ? 'duel' : ''}`}>
      {myTurn && !room.paused && <div class={`yours-now n${nudge}`} key={nudge} aria-hidden="true" />}
      <Counter t={t} seat={seat} />
      <div class="felt" ref={area}>
        {laid && <Piles t={t} seat={(from + 1) % 2} w={p.pile} game={cards.game} shift={p.shift} />}
        <div class="centre" style={{ left: p.cx, top: p.cy }}>
          {!laid && <Ring t={t} seat={seat} R={p.R} clear={clear} />}
          <Middle t={t} seat={seat} p={p} laid={laid} />
          <Trick t={t} p={p} k={k} />
        </div>
        {laid && (
          <div class="along" style={{ top: p.line.y }}>
            <QuotaLine t={t} seat={seat} width={p.line.width} />
          </div>
        )}
        {t.seats.map((s, i) => (i === seat ? null : <Seat key={i} t={t} i={i} room={room} at={p.seat(k(i))} seat={seat} />))}
        <Flash t={t} seat={seat} />
        {Box && <Box key={[h.no, h.phase, h.pull && h.pull.fan].join()} {...{ t, seat, room, busy }} />}
      </div>
      {seat < 0 ? (
        <Watching t={t} room={room} own={laid && own} />
      ) : (
        <div class="mine">
          {laid && own}
          <Prompt {...{ t, seat, room, pick, put, busy, choosing, nudge }} />
          <Hand {...cards} cards={mine} room={room} laid={laid} />
        </div>
      )}
      {h.phase === 'done' && <Result {...{ t, seat, room, busy }} />}
    </div>
  );
}

// Your five piles in 7-8, just above your hand.
function MyPiles({ t, seat, ...rest }) {
  const box = useRef();
  const { w } = useSize(box);
  const low = matchMedia('(max-height: 480px) and (orientation: landscape)').matches ? 44 : matchMedia('(max-height: 620px)').matches ? 50 : (w || 360) < 640 ? 58 : 74;
  const cw = Math.min(low, ((w || 360) - 40) / 5);
  return (
    <div ref={box}>
      <Piles t={t} seat={Math.max(0, seat)} w={cw} {...rest} {...(seat < 0 ? { tap: undefined, choosing: false } : {})} />
    </div>
  );
}

// ---------- points in hand and the target ----------

const Side = ({ name, inHand, unit, target, more, made, tone }) => (
  <div class={`side ${tone}`}>
    <span>{name}</span>
    <strong>
      {inHand} <em>{unit}</em>
    </strong>
    <small class={made ? 'made' : ''}>
      {made ? (
        <>
          <span>Target </span>
          {target} made
        </>
      ) : (
        `Target ${target}`
      )}
      {more}
    </small>
  </div>
);

function Counter({ t, seat }) {
  const h = t.hand;
  const who = (i) => (i === seat ? 'You' : t.seats[i].name);
  if (quota(t)) return <Quotas t={t} seat={seat} />;

  if (t.game === 'mk') {
    const { tricks, tens } = teamTally(t);
    const us = seat < 0 ? 0 : seat % 2;
    const goal = tensToWin(t);
    const names = (x) => t.seats.filter((_, i) => i % 2 === x).map((s) => s.name).join(', ');
    const side = (x, name, tone) => (
      <Side
        name={name}
        tone={tone}
        inHand={tens[x]}
        unit={tens[x] === 1 ? 'ten in hand' : 'tens in hand'}
        target={goal}
        made={tens[x] >= goal}
        more={<i>{haath(tricks[x])}</i>}
      />
    );
    return (
      <div class="counter">
        {side(us, seat < 0 ? names(0) : 'Your team', 'haldi')}
        <div class="between">
          <span>Trump</span>
          <strong>
            {h.trump ? (
              <>
                <Suit s={h.trump} /> {SUIT_NAME[h.trump]}
              </>
            ) : h.hidden ? (
              'Hidden'
            ) : h.phase === 'hide' ? (
              'Being hidden'
            ) : (
              'Not cut yet'
            )}
          </strong>
        </div>
        {side(1 - us, seat < 0 ? names(1) : 'Other team', 'majith')}
      </div>
    );
  }

  if (!h.trump)
    return (
      <div class="counter">
        <div class="side haldi">
          <span>Highest bid</span>
          <strong>{h.bid.amt || 'None yet'}</strong>
          <small>{h.bid.amt ? who(h.bid.by) : `Starts at ${lowestBid(t)}`}</small>
        </div>
        <div class="between">
          <span>Dealer</span>
          <strong>{who(h.dealer)}</strong>
        </div>
        <div class="side">
          <span>Points in the deck</span>
          <strong>{totalPoints(t)}</strong>
          <small>Hand {h.no}</small>
        </div>
      </div>
    );

  const { mine, theirs } = pointsBySide(t, seat);
  const amt = h.bid.amt;
  const stop = totalPoints(t) - amt + 5;
  const my = mySide(t, seat);
  return (
    <div class="counter">
      <Side tone="haldi" name={my > 0 ? 'Your side' : `${t.seats[h.bid.by].name}'s side`} inHand={mine} unit="in hand" target={amt} made={mine >= amt} />
      <div class="between">
        <strong>
          <Suit s={h.trump} /> {SUIT_NAME[h.trump]}
        </strong>
        <span class="calls">
          <b>Bheru </b>
          {h.calls.map((c) => (
            <Chip key={c} c={c} nth={h.found[c] === undefined && (playedOwn(h, c) ? 'other' : nth(t, c, h.second))} cls={h.found[c] !== undefined ? 'found' : ''} />
          ))}
        </span>
        {h.shown.length > 0 && <small>{h.shown.map(who).join(', ')}</small>}
      </div>
      <Side
        tone={sidesKnown(t, seat) ? 'majith' : ''}
        name={my < 0 ? 'Your side' : 'The others'}
        inHand={theirs}
        unit="in hand"
        target={stop}
        made={theirs >= stop}
      />
    </div>
  );
}

// Points taken by the bidder's side and by everyone else, as far as this seat
// can tell. A bheru who hasn't shown still counts with the others, except to themselves.
function pointsBySide(t, seat) {
  const h = t.hand;
  const side = new Set(bidSide(h));
  if (surelyBheru(t, seat)) side.add(seat);
  const all = h.pts.reduce((a, x) => a + x, 0);
  const mine = h.pts.reduce((a, x, i) => a + (side.has(i) ? x : 0), 0);
  return { mine, theirs: all - mine };
}

// ---------- ring and middle ----------

function Ring({ t, seat, R, clear }) {
  const h = t.hand;
  if (quota(t)) return <QuotaRing t={t} seat={seat} R={R} />;
  if (t.game === 'mk') {
    const us = seat < 0 ? 0 : seat % 2;
    const won = wonTricks(t);
    return (
      <TricksRing R={R} total={deckOf(t).length / t.seats.length} ours={won.filter((w) => w.team === us)} theirs={won.filter((w) => w.team !== us)} />
    );
  }
  if (!h.trump) return <PointsRing R={R} total={totalPoints(t)} target={h.bid.amt} mine={0} theirs={0} preview />;
  return <PointsRing R={R} total={totalPoints(t)} target={h.bid.amt} {...pointsBySide(t, seat)} known={sidesKnown(t, seat)} clear={clear} />;
}

function Middle({ t, seat, p, laid }) {
  const h = t.hand;
  const { R } = p;
  const style = { width: R * 1.4 };
  if (h.phase === 'trump') {
    if (seat < 0 || h.turn === seat) return null; // whoever picks has the panel in front of them
    return (
      <div class="middle" style={style}>
        <b class="big" style={{ fontSize: laid ? Math.min(58, p.tw) : Math.min(72, R * 0.8) }}>
          {needOf(t, seat)}
        </b>
        <span>haath for you</span>
      </div>
    );
  }
  // The card on its way between two players. Only they get to see it.
  if (h.phase === 'pull' || h.phase === 'give') {
    const mine = seat === h.pull.by || seat === h.pull.from;
    const w = Math.min(laid ? p.tw : R * 0.95, 84);
    return (
      <div class="middle handed" key={h.pull.card || 'back'}>
        {h.pull.card && mine ? <Card c={h.pull.card} game={look(t)} w={w} /> : <Back w={w} />}
      </div>
    );
  }
  if (laid) return null;
  if (h.phase === 'bid' || h.phase === 'call')
    return h.bid.amt ? (
      <div class="middle" style={style}>
        <b class="big" style={{ fontSize: Math.min(58, R * 0.66) }}>
          {h.bid.amt}
        </b>
        <span>{t.seats[h.bid.by].name}</span>
      </div>
    ) : (
      <div class="middle" style={style}>
        <span>Bids start at {lowestBid(t)}</span>
      </div>
    );
  if (h.trick.plays.length || h.phase === 'done') return null;
  return (
    <div class="middle faint" style={style}>
      {h.trump ? <Suit s={h.trump} /> : <span>{h.hidden || h.phase === 'hide' ? 'Bandh sir' : 'Cut sir'}</span>}
    </div>
  );
}

// ---------- the trick ----------

function Trick({ t, p, k }) {
  const h = t.hand;
  const done = h.past.length;
  const [sweep, setSweep] = useState(null);
  const was = useRef(done);
  useEffect(() => {
    const swept = done > was.current ? h.last : null;
    was.current = done;
    setSweep(swept);
    if (!swept) return;
    const x = setTimeout(() => setSweep(null), 420);
    return () => clearTimeout(x);
  }, [done, h.no]);
  const show = (trick, swept) =>
    trick.plays.map(({ seat, card }) => {
      const at = p.card(k(seat));
      const to = swept ? p.seat(k(trick.win)) : null;
      const won = h.phase === 'trick' && trick.win === seat;
      return (
        <div
          key={h.no + card}
          class={`laid ${swept ? 'swept' : ''} ${won ? 'won' : ''}`}
          style={{
            zIndex: Math.round(at.y) + 200, // nearer cards on top, so every rank stays readable
            '--x': at.x + 'px',
            '--y': at.y + 'px',
            '--fx': at.x * 2 + 'px',
            '--fy': at.y * 2 + 'px',
            '--tx': (to ? to.x - p.cx : 0) + 'px',
            '--ty': (to ? (k(trick.win) === 0 ? p.R * 1.4 : to.y - p.cy) : 0) + 'px',
          }}
        >
          <Card c={card} game={look(t)} w={p.tw} />
        </div>
      );
    });
  return (
    <>
      {sweep && !h.trick.plays.length && show(sweep, true)}
      {show(h.trick, false)}
    </>
  );
}

// ---------- the other players ----------

function Seat({ t, i, room, at, seat }) {
  const h = t.hand;
  const s = t.seats[i];
  const away = !s.bot && !room.online(s.id);
  const turn = h.turn === i;
  let tone = '';
  if (quota(t)) tone = toneOf(t, i, seat);
  else if (t.game === 'mk') tone = i % 2 === (seat < 0 ? 0 : seat % 2) ? 'haldi' : 'majith';
  else if (h.trump) tone = bidSide(h).includes(i) ? 'haldi' : sidesKnown(t, seat) ? 'majith' : '';
  let note = '';
  if (h.phase === 'bid') note = h.bid.says[i] === 'pass' ? 'Passed' : h.bid.says[i] || '';
  else if (t.game === 'kt' && h.trump) note = `${h.pts[i]} pts`;
  else if (t.game === 'mk') note = haath(h.tricks[i]);
  else if (quota(t)) note = `${h.tricks[i]} of ${needOf(t, i)}`;
  if (s.auto) note = 'Bot playing';
  else if (away) note = 'Away';
  return (
    <div class={`seat ${tone} ${turn ? 'turn' : ''} ${away ? 'away' : ''}`} style={{ left: at.x, top: at.y }}>
      <div class="disc">
        {initial(s.name)}
        {h.dealer === i && (
          <i title="Dealer" aria-label="Dealer">
            D
          </i>
        )}
      </div>
      <b>{s.name}</b>
      <span>{note || (s.bot ? 'Bot' : '\u00a0')}</span>
    </div>
  );
}

function Flash({ t, seat }) {
  const f = t.hand.flash;
  const [show, setShow] = useState(null);
  const seen = useRef(f ? f.n : 0);
  useEffect(() => {
    if (!f || f.n === seen.current) return;
    seen.current = f.n;
    setShow(f);
    const x = setTimeout(() => setShow(null), 3200);
    return () => clearTimeout(x);
  }, [f && f.n]);
  if (!show || !t.seats[show.seat]) return null;
  const you = show.seat === seat;
  if (you && ['trump', 'swap'].includes(show.kind)) return null; // you just did that yourself
  const who = you ? 'You' : t.seats[show.seat].name;
  const bidder = t.hand.bid && t.hand.bid.by === seat ? 'your' : t.hand.bid && t.seats[t.hand.bid.by] ? `${t.seats[t.hand.bid.by].name}'s` : '';
  const say = {
    call: () => (
      <>
        Trump is {SUIT_NAME[show.suit]}. {who} {you ? 'call' : 'calls'}{' '}
        {show.cards.map((c) => (
          <Chip key={c} c={c} nth={nth(t, c, show.second)} />
        ))}
      </>
    ),
    first: () => (
      <>
        The 1st <Chip c={show.card} /> is out. Whoever plays the 2nd is {bidder} bheru.
      </>
    ),
    again: () => (
      <>
        <Chip c={show.card} /> is {you ? 'you' : who} too, so {bidder} side has one bheru fewer.
      </>
    ),
    own: () => (
      <>
        {who} had that <Chip c={show.card} />. {you ? 'Your' : 'The'} bheru has the other one.
      </>
    ),
    bheru: () => (
      <>
        <Chip c={show.card} /> {who} {you ? 'are' : 'is'} {bidder} bheru
      </>
    ),
    cut: () => (
      <>
        {who} cut. Trump is <Suit s={show.suit} /> {SUIT_NAME[show.suit]}
      </>
    ),
    open: () => (
      <>
        Trump opened: <Suit s={show.suit} /> {SUIT_NAME[show.suit]}
      </>
    ),
    hide: () => <>{who} hid the trump card</>,
    trump: () => (
      <>
        {who} made <Suit s={show.suit} /> {SUIT_NAME[show.suit]} the trump
      </>
    ),
    swap: () => {
      const other = t.seats[show.from].name;
      const same = show.took === show.gave;
      if (show.from === seat)
        return same ? (
          <>
            {who} gave your <Chip c={show.gave} /> back
          </>
        ) : (
          <>
            {who} took your <Chip c={show.took} /> and gave you the <Chip c={show.gave} />
          </>
        );
      return same ? `${who} gave ${other}'s card back` : `${who} swapped a card with ${other}`;
    },
  }[show.kind];
  return (
    <div class="flash" role="status">
      {say && say()}
    </div>
  );
}

// ---------- your hand ----------

function Hand({ cards, can, choosing, pick, tap, hint, room, game, laid }) {
  const box = useRef();
  const { w } = useSize(box);
  const W = w || 360;
  const m = cards.length;
  const phone = W < 640;
  // No height to spare on a phone on its side, or on a small one with the practice coach on it.
  const low = matchMedia(room.practice || laid ? '(max-height: 620px)' : '(max-height: 480px) and (orientation: landscape)').matches;
  const cw = low ? 54 : W < 480 ? (m > 18 ? 56 : 60) : W < 760 ? 70 : m > 14 ? 74 : 82;
  const ch = cw * 1.42;
  const rows = low ? (m <= 13 ? 1 : 2) : phone ? (m <= 7 ? 1 : m <= 16 ? 2 : 3) : m > 14 ? 2 : 1;
  const per = Math.ceil(m / rows);
  const lift = 14;
  const gap = ch * (rows === 3 ? 0.58 : 0.64);
  const place = (i) => {
    const r = Math.floor(i / per);
    const count = Math.min(per, m - r * per);
    const step = count > 1 ? Math.min(cw + 6, (W - cw) / (count - 1)) : 0;
    return { x: (W - (step * (count - 1) + cw)) / 2 + (i % per) * step, y: r * gap + lift };
  };
  return (
    <div class="hand" ref={box} style={{ height: m ? (rows - 1) * gap + ch + lift + 2 : 0 }}>
      {cards.map((c, i) => {
        const { x, y } = place(i);
        const off = choosing && (!can.includes(c) || (hint && face(hint) !== face(c)));
        return (
          <Card
            key={c}
            c={c}
            game={game}
            w={cw}
            cls={`${off ? 'off' : ''} ${pick === c ? 'picked' : ''} ${choosing && !off ? 'live' : ''} ${hint === c && choosing && pick !== c ? 'hint' : ''}`}
            style={{ transform: `translate(${x}px, ${pick === c ? y - lift : y}px)` }}
            onClick={() => tap(c)}
            disabled={off}
            label={pick === c ? `${cardName(c)}, picked. Tap again to play it` : cardName(c)}
          />
        );
      })}
    </div>
  );
}

// ---------- what happens next ----------

// True once the same person has been on turn for a while.
function useSlow(t) {
  const h = t.hand;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    const x = setTimeout(() => setSlow(true), SLOW / (window.PATTA_SPEED || 1));
    return () => clearTimeout(x);
  }, [h.no, h.phase, h.turn, h.past.length, h.bid && h.bid.amt, h.pull && h.pull.fan.join()]);
  return slow;
}
const SLOW = 45000;

function Prompt({ t, seat, room, pick, put, busy, choosing, nudge }) {
  const h = t.hand;
  const s = t.seats[h.turn];
  const slow = useSlow(t);
  const stats = [];
  if (t.game === 'kt' && h.trump) {
    const bidder = t.seats[h.bid.by].name;
    const held = holdsCall(t, seat);
    if (surelyBheru(t, seat) && !h.shown.includes(seat)) stats.push(`Secret: you are ${bidder}'s bheru.`);
    else if (held.length && !h.shown.includes(seat))
      stats.push(
        wantsSecond(h, held[0]) ? (
          <>
            If your <Chip c={held[0]} /> is the second one played, you're {bidder}'s bheru.
          </>
        ) : (
          <>
            Play <Chip c={held[0]} /> before anyone else does and you're {bidder}'s bheru.
          </>
        ),
      );
    stats.push(`You took ${h.pts[seat]} points.`);
  }
  if (quota(t) && h.phase === 'play') for (const x of owedLines(t, seat, []).filter((x) => /[Yy]ou/.test(x))) stats.push(x);
  if (t.game === 'mk' && h.hidden && !h.trump && h.hidden.seat === seat)
    stats.push(
      <>
        You hid <Chip c={h.hidden.card} />
      </>,
    );
  const aside = stats.map((x, i) => <span key={i}>{x} </span>);

  if (room.paused) return <div class="prompt" />; // the practice coach is talking
  if (!room.linked && !room.alone)
    return (
      <div class="prompt wait">
        <p>
          <strong>Reconnecting</strong> Your cards are safe. The table picks up where it left off.
        </p>
      </div>
    );
  if (t.seats[seat].auto === 'idle')
    return (
      <div class="prompt">
        <p>
          <strong>A bot is playing for you</strong> You were away for a while.
        </p>
        <div class="acts">
          <button type="button" class="btn main" disabled={busy} onClick={() => room.act({ type: 'join', name: room.name })}>
            I'm back
          </button>
        </div>
      </div>
    );
  const loud = `prompt yours n${nudge}`;
  if (h.phase === 'bid' && h.turn === seat) return <BidBox key={h.no + '-' + h.bid.amt} t={t} room={room} busy={busy} cls={loud} />;
  if (['call', 'trump', 'pull', 'settle'].includes(h.phase) && h.turn === seat) return null; // the panel says it all, and needs the room
  if (h.phase === 'give' && h.turn === seat) {
    const got = h.pull.card;
    const who = t.seats[h.pull.from].name;
    return (
      <div class={loud}>
        <p>
          <strong>
            You got <Chip c={got} />
          </strong>{' '}
          {pick ? `Keep it, and ${who} gets this one.` : `To keep it, tap the card ${who} gets instead.`}
        </p>
        <div class="acts">
          <button type="button" class="btn main" disabled={busy} onClick={() => put(pick || got)}>
            {pick ? 'Give' : 'Give back'} <Chip c={pick || got} />
          </button>
        </div>
      </div>
    );
  }
  if (h.pull && h.pull.from === seat && (h.phase === 'pull' || h.phase === 'give')) {
    const who = t.seats[h.pull.by].name;
    return (
      <div class="prompt">
        <p>
          {h.phase === 'pull' ? (
            <>
              <strong>{who} is picking one of your cards</strong> {who} sees the backs, in this order.
            </>
          ) : (
            <>
              <strong>
                {who} got your <Chip c={h.pull.card} />
              </strong>{' '}
              They can keep it and give you another, or give it back.
            </>
          )}
        </p>
        <Cover {...{ t, room, busy, slow }} />
      </div>
    );
  }

  if (choosing) {
    const led = ledSuit(t);
    const open = canOpen(t, seat);
    const out = led && !legal(t, seat).every((c) => suitOf(c, rulesOf(t)) === led);
    let line;
    if (h.phase === 'hide') line = 'Pick a card to hide. Its suit is the trump.';
    else if (!led) line = 'You lead. Play any card.';
    else if (h.trick.opener === seat) line = 'Play a trump if you have one.';
    else if (open) line = `No ${SUIT_NAME[led]}. Throw any card, or ask for the trump.`;
    else if (out) line = t.game === 'mk' && !h.trump ? `No ${SUIT_NAME[led]}. The card you play sets the trump.` : `No ${SUIT_NAME[led]}. Play any card.`;
    else line = `Follow ${SUIT_NAME[led]}.`;
    return (
      <div class={loud}>
        <p>
          <strong>Your turn</strong> {!room.practice && line}
        </p>
        <div class="acts">
          {open && !pick && (
            <button type="button" class="btn" disabled={busy} onClick={() => room.act({ type: 'open' })}>
              Ask for trump
            </button>
          )}
          {pick && (
            <button type="button" class="btn main" disabled={busy} onClick={() => put(pick)}>
              {h.phase === 'hide' ? 'Hide' : 'Play'} <Chip c={pick} />
            </button>
          )}
        </div>
      </div>
    );
  }

  if (h.phase === 'trick') {
    const w = h.trick.win;
    const pts = h.trick.plays.reduce((a, x) => a + points(x.card), 0);
    const tens = h.trick.plays.filter((x) => x.card[0] === 'T').length;
    const what = t.game === 'kt' ? (pts ? `${pts} points` : 'No points in it') : tens ? `${tens === 1 ? 'A ten' : tens + ' tens'} in it` : '';
    return (
      <div class="prompt">
        <p>
          <strong>{w === seat ? 'You take it' : `${t.seats[w].name} takes it`}</strong> {what}
        </p>
      </div>
    );
  }
  if (!s) return <div class="prompt" />;

  const away = !s.bot && !s.auto && !room.online(s.id);
  const doing = {
    bid: 'is bidding',
    call: 'is picking the trump and a bheru',
    hide: 'is hiding the trump card',
    trump: 'is picking the trump',
    pull: () => `is picking a card from ${t.seats[h.pull.from].name}`,
    give: () => `is deciding what to give ${t.seats[h.pull.from].name}`,
    settle: () => `is ${haath(needOf(t, h.turn) - h.tricks[h.turn])} short, and choosing how to settle`,
    play: 'to play',
  }[h.phase];
  return (
    <div class="prompt">
      <p>
        <strong>
          {s.name} {away ? 'has dropped off' : typeof doing === 'function' ? doing() : doing}
        </strong>{' '}
        {away ? 'They keep their seat and can come back any time.' : aside}
      </p>
      <Cover {...{ t, room, busy, slow }} />
    </div>
  );
}

// When whoever is on turn has dropped off, or hasn't moved for a while.
function Cover({ t, room, busy, slow }) {
  const s = t.seats[t.hand.turn];
  if (s.bot || s.auto || room.practice) return null;
  const away = !room.online(s.id);
  if (!away && !slow) return null;
  return (
    <div class="acts">
      <button type="button" class="btn" disabled={busy} onClick={() => room.act({ type: 'auto', seat: t.hand.turn, on: true, idle: !away })}>
        Let a bot play for them
      </button>
    </div>
  );
}

// Hold a button to keep going: a two-deck bid can be a long way up.
function useHold(step) {
  const timer = useRef();
  const latest = useRef(step);
  latest.current = step;
  const stop = () => clearTimeout(timer.current);
  useEffect(() => stop, []);
  const run = (wait) => {
    timer.current = setTimeout(() => {
      latest.current();
      run(80);
    }, wait);
  };
  return {
    onPointerDown: (e) => {
      if (e.button) return;
      stop();
      latest.current();
      run(400);
    },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    onContextMenu: (e) => e.preventDefault(),
    onKeyDown: (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), latest.current()),
  };
}

function BidBox({ t, room, busy, cls }) {
  const low = minNextBid(t);
  const top = totalPoints(t);
  const [amt, setAmt] = useState(low);
  const forced = mustBid(t);
  const less = useHold(() => setAmt((x) => Math.max(low, x - 5)));
  const more = useHold(() => setAmt((x) => Math.min(top, x + 5)));
  return (
    <div class={`${cls} bidding`}>
      <p>
        <strong>Your bid</strong> <span class={forced ? '' : 'extra'}>{forced ? 'Everyone else passed, so you have to bid.' : `How many of the ${top} points will your side take?`}</span>
      </p>
      <div class="acts">
        <button type="button" class="btn" disabled={busy || forced} onClick={() => room.act({ type: 'pass' })}>
          Pass
        </button>
        <div class="stepper">
          <button type="button" aria-label="5 less" disabled={amt <= low} {...less}>
            −
          </button>
          <output>{amt}</output>
          <button type="button" aria-label="5 more" disabled={amt >= top} {...more}>
            +
          </button>
        </div>
        <button type="button" class="btn main" disabled={busy} onClick={() => room.act({ type: 'bid', amt })}>
          Bid {amt}
        </button>
      </div>
    </div>
  );
}

// With two decks a called card also says which copy finds the bheru.
const nth = (t, c, second = []) => (decksOf(t) > 1 ? (second.includes(c) ? '2nd' : '1st') : null);

function CallBox({ t, seat, room, busy }) {
  const mine = t.hand.hands[seat];
  const want = matesFor(t.seats.length, t.opts);
  const deck = deckOf(t);
  const [trump, setTrump] = useState(null);
  const [calls, setCalls] = useState([]);
  const [second, setSecond] = useState([]); // called cards where the 2nd one played is the bheru
  const [tab, setTab] = useState(null);
  const from = tab || trump || 'S';
  const toggle = (c) => setCalls(calls.includes(c) ? calls.filter((x) => x !== c) : want === 1 ? [c] : [...calls, c].slice(-want));
  const ranks = [...new Set(deck.filter((c) => suit(c) === from).map(face))].reverse();
  const count = (list, f) => list.filter((c) => face(c) === f).length;
  const left = want - calls.length;
  const twins = decksOf(t) > 1;
  // On a short screen this covers the score strip too, all of it. If that still isn't
  // enough the choices scroll, and the last one comes into view when it's time for it.
  const choices = useRef(null);
  const [over, setOver] = useState(0);
  useLayoutEffect(() => {
    const x = choices.current;
    if (!over && x.scrollHeight > x.clientHeight + 1) setOver(x.closest('.play').querySelector('.counter').offsetHeight);
  });
  useEffect(() => {
    if (twins && !left) choices.current.scrollTop = choices.current.scrollHeight;
  }, [left]);
  return (
    <div class={`callbox ${twins ? 'twins' : ''} ${over ? 'tall' : ''}`} style={{ '--over': `${over}px` }}>
      <div class="choices" ref={choices}>
      <div class="pickers">
      <div>
        <h3>You won the bid at {t.hand.bid.amt}. Pick the trump.</h3>
        <div class="suits">
          {SUITS.map((s) => {
            const have = mine.filter((c) => suit(c) === s).length;
            return (
              <button type="button" key={s} class={trump === s ? 'on' : ''} aria-pressed={trump === s} aria-label={`${SUIT_NAME[s]}, you have ${have}`} onClick={() => setTrump(s)}>
                <Suit s={s} />
                {have}
              </button>
            );
          })}
        </div>
      </div>
      <div>
        <h3>{want === 1 ? 'Call your bheru' : `Call ${want} bheru`}</h3>
        <p class="hint">
          {twins ? 'There are two of each card. If you have one, your bheru is whoever has the other.' : 'Whoever has the card is your bheru.'}
        </p>
        <div class="tabs">
          {SUITS.map((s) => (
            <button type="button" key={s} class={from === s ? 'on' : ''} aria-label={SUIT_NAME[s]} aria-pressed={from === s} onClick={() => setTab(s)}>
              <Suit s={s} />
            </button>
          ))}
        </div>
        <div class="ranks">
          {ranks.map((c) => {
            const have = count(mine, c) >= count(deck, c);
            return (
              <button type="button" key={c} class={calls.includes(c) ? 'on' : ''} aria-pressed={calls.includes(c)} aria-label={have ? `${cardName(c)}, you have it` : cardName(c)} disabled={have} onClick={() => toggle(c)}>
                {rankLabel(c)}
              </button>
            );
          })}
        </div>
      </div>
      </div>
      {twins && calls.length > 0 && (
        <div class="which">
          <h3>Your bheru plays it 1st or 2nd?</h3>
          <div class="pairs">
            {calls.map((c) => (
              <div class="pair" key={c} role="group" aria-label={cardName(c)}>
                <Chip c={c} />
                {count(mine, c) ? (
                  <em>The other one</em>
                ) : (
                  ['1st', '2nd'].map((x) => {
                    const on = second.includes(c) === (x === '2nd');
                    return (
                      <button type="button" key={x} class={on ? 'on' : ''} aria-pressed={on} onClick={() => setSecond([...second.filter((q) => q !== c), ...(x === '2nd' ? [c] : [])])}>
                        {x}
                      </button>
                    );
                  })
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      </div>
      <button type="button" class="btn main wide" disabled={busy || !trump || left > 0} onClick={() => room.act({ type: 'call', trump, cards: calls, second })}>
        {!trump ? (
          'Pick a trump'
        ) : left > 0 ? (
          want === 1 ? 'Pick a bheru card' : `Pick ${left} more bheru ${left === 1 ? 'card' : 'cards'}`
        ) : (
          <>
            Start, calling{' '}
            {calls.map((c) => (
              <Chip key={c} c={c} nth={count(mine, c) ? 'other' : nth(t, c, second)} />
            ))}
          </>
        )}
      </button>
    </div>
  );
}

function Watching({ t, room, own }) {
  const free = t.seats.map((s, i) => ({ s, i })).filter(({ s }) => s.bot || s.auto || !room.online(s.id));
  return (
    <div class="mine">
      {own}
      <div class="prompt">
        <p>
          <strong>You're watching</strong>{' '}
          {t.seats.some((s) => s.bot) ? "Take over now, or you're in from the next hand." : free.length ? 'You can take over for someone who is away.' : 'You get a seat when someone leaves.'}
        </p>
        <div class="acts">
          {free.map(({ s, i }) => (
            <button type="button" class="btn" key={i} disabled={!!room.pending} onClick={() => room.act({ type: 'take', seat: i })}>
              Play for {s.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
