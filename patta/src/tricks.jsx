// The parts of the table that only 2-3-5 and 7-8 have: tricks against everyone's own
// target, picking the trump from five cards, settling up, and the cards that lie on
// the table in 7-8.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { SUITS, SUIT_NAME, face, suit } from './cards.js';
import { debts, needOf, owedBy, topCards } from './engine.js';
import { Back, Card, Chip, Suit, cardName, useSize } from './parts.jsx';

// A trick is a haath on the screen, whether it's one or five of them.
export const haath = (n) => `${n} haath`;
const cards = (n) => (n === 1 ? 'a card' : `${n} cards`);
export const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `\u2212${-n}` : '0');

// Turmeric for you, madder and cream for the others, going round to the right.
export const toneOf = (t, i, seat) => ['haldi', 'majith', ''][(i - Math.max(0, seat) + t.seats.length) % t.seats.length];

// ---------- tricks in hand and the target ----------

export function Quotas({ t, seat }) {
  const h = t.hand;
  const n = t.seats.length;
  const me = Math.max(0, seat);
  const name = (i) => (i === seat ? 'You' : t.seats[i].name);
  // What someone still owes comes on top of the target they have this time.
  const owed = (i) => (h.phase === 'done' || h.phase === 'settle' ? 0 : Math.max(0, -t.match.due[i]));
  const Big = ({ i }) => {
    const need = needOf(t, i);
    const made = h.tricks[i] >= need;
    return (
      <div class={`side ${toneOf(t, i, seat)}`}>
        <span>{name(i)}</span>
        <strong>
          {h.tricks[i]} <em>haath</em>
        </strong>
        <small class={made ? 'made' : ''}>
          {made ? `${need} made` : `Target ${need}`}
          {owed(i) > 0 && <i>+{owed(i)} owed</i>}
        </small>
      </div>
    );
  };
  return (
    <div class="counter">
      <Big i={me} />
      <div class="between">
        <span>Trump</span>
        <strong>
          {h.trump ? (
            <>
              <Suit s={h.trump} /> {SUIT_NAME[h.trump]}
            </>
          ) : (
            'Not picked'
          )}
        </strong>
      </div>
      {n === 2 ? (
        <Big i={1 - me} />
      ) : (
        <div class="side others">
          {[1, 2].map((k) => {
            const i = (me + k) % n;
            const need = needOf(t, i);
            return (
              <p key={i} class={`${toneOf(t, i, seat)} ${h.tricks[i] >= need ? 'made' : ''}`}>
                <span>{name(i)}</span>
                <b>
                  {h.tricks[i]} of {need}
                </b>
                {owed(i) > 0 && <i>+{owed(i)}</i>}
              </p>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Who has which dot. Everyone fills their own first. Whatever they win on top of that
// goes to the player with the most left to fill: those are the tricks they'll be short.
function filled(t) {
  const need = t.seats.map((_, i) => needOf(t, i));
  const own = need.map((x, i) => Math.min(x, t.hand.tricks[i]));
  const taken = need.map(() => []);
  t.hand.tricks.forEach((x, i) => {
    for (let extra = x - need[i]; extra > 0; extra--) {
      const room = need.map((y, s) => y - own[s] - taken[s].length);
      const s = room.indexOf(Math.max(...room));
      taken[s].push(i);
    }
  });
  return need.map((x, s) => Array.from({ length: x }, (_, d) => (d < own[s] ? s : (taken[s][x - 1 - d] ?? null))));
}

const Spot = ({ x, y, r, tone }) => (
  <g class={`dot ${tone === null ? 'empty' : tone || 'chalk'}`}>
    <circle cx={x} cy={y} r={r} />
    <circle class="knot" cx={x} cy={y} r={r * 0.3} />
  </g>
);

// One dot for every trick, each player's own share in front of them.
export function QuotaRing({ t, seat, R }) {
  const n = t.seats.length;
  const me = Math.max(0, seat);
  const spots = filled(t);
  const gap = 0.7;
  const all = spots.reduce((a, s) => a + s.length, 0) + gap * n;
  const r = Math.min(10, R * 0.092, ((2 * Math.PI * R) / all) * 0.4);
  const order = Array.from({ length: n }, (_, k) => (me + k) % n);
  let at = -spots[me].length / 2;
  const marks = [];
  for (const s of order) {
    spots[s].forEach((who, d) => {
      const a = ((at + d + 0.5) / all) * 2 * Math.PI;
      marks.push(<Spot key={s + '-' + d} x={Math.sin(a) * R} y={Math.cos(a) * R} r={r} tone={who === null ? null : toneOf(t, who, seat)} />);
    });
    at += spots[s].length + gap;
  }
  const box = R + 34;
  return (
    <svg class="ring" viewBox={`${-box} ${-box} ${2 * box} ${2 * box}`} style={{ width: 2 * box, height: 2 * box }} aria-hidden="true">
      {marks}
    </svg>
  );
}

// 7-8 with cards on the table has no room for a ring. The dots lie in a line instead:
// yours from the left, theirs from the right, and a mark where the targets meet.
export function QuotaLine({ t, seat, width }) {
  const h = t.hand;
  const me = Math.max(0, seat);
  const total = 15;
  const step = Math.min(24, width / (total + 0.6));
  const r = Math.min(8, step * 0.36);
  const mine = needOf(t, me);
  const x = (i) => (i - (total - 1) / 2) * step;
  const tone = (i) => (i < h.tricks[me] ? toneOf(t, me, seat) : i >= total - h.tricks[1 - me] ? toneOf(t, 1 - me, seat) : null);
  const cut = x(mine) - step / 2;
  return (
    <svg class="line" viewBox={`${-width / 2} -13 ${width} 26`} style={{ width, height: 26 }} aria-hidden="true">
      {Array.from({ length: total }, (_, i) => (
        <Spot key={i} x={x(i)} y={0} r={r} tone={tone(i)} />
      ))}
      <g class="mark">
        <line x1={cut} y1={-11} x2={cut} y2={11} />
      </g>
    </svg>
  );
}

// ---------- the cards on the table (7-8) ----------

export const onTable = (t) => t.game === 'sa' && t.opts.piles !== false;

// Five piles: a card face up, and one face down under it until the top one is played.
export function Piles({ t, seat, w, game, can = [], choosing, pick, tap, hint, shift = 0 }) {
  const row = t.hand.piles ? t.hand.piles[seat] : Array.from({ length: 5 }, () => [null, null]);
  const mine = !!tap;
  return (
    <div class={`piles ${mine ? 'yours' : ''}`} style={{ '--w': w + 'px', paddingLeft: shift }} role="group" aria-label={mine ? 'Your cards on the table' : `${t.seats[seat].name}'s cards on the table`}>
      {row.map(([up, under], i) => {
        const off = mine && choosing && up && (!can.includes(up) || (hint && face(hint) !== face(up)));
        return (
          <div class={`pile ${up || under ? '' : 'bare'}`} key={i}>
            {under && <Back w={w} />}
            {up && (
              <Card
                key={up}
                c={up}
                game={game}
                w={w}
                cls={`up ${off ? 'off' : ''} ${pick === up ? 'picked' : ''} ${mine && choosing && !off ? 'live' : ''} ${hint === up && choosing && pick !== up ? 'hint' : ''}`}
                onClick={mine ? () => tap(up) : undefined}
                disabled={off}
                label={pick === up ? `${cardName(up)}, picked. Tap again to play it` : cardName(up)}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---------- panels ----------

// Sits over the table. On a short screen it covers the score strip too, all of it, and
// whatever still doesn't fit scrolls. `next` names the part marked .next, which comes
// into view when it's time for it.
export function Panel({ children, foot, cls = '', next }) {
  const box = useRef(null);
  const [over, setOver] = useState(0);
  useEffect(() => {
    const at = next && box.current.querySelector('.next');
    if (at) at.scrollIntoView({ block: 'nearest' });
  }, [next]);
  useLayoutEffect(() => {
    const x = box.current;
    if (!over && x.scrollHeight > x.clientHeight + 1) setOver(x.closest('.play').querySelector('.counter').offsetHeight);
  });
  return (
    <div class={`callbox ${cls} ${over ? 'tall' : ''}`} style={{ '--over': `${over}px` }}>
      <div class="choices" ref={box}>
        <div class="pickers">{children}</div>
      </div>
      {foot}
    </div>
  );
}

export function TrumpBox({ t, seat, room, busy }) {
  const [trump, setTrump] = useState(null);
  const top = topCards(t);
  const mine = t.hand.hands[seat];
  const always = mine.filter((c) => top.includes(c));
  return (
    <Panel
      foot={
        <button type="button" class="btn main wide" disabled={busy || !trump} onClick={() => room.act({ type: 'trump', suit: trump })}>
          {trump ? `Make ${SUIT_NAME[trump]} the trump` : 'Pick a trump'}
        </button>
      }
    >
      <div>
        <h3>You need {haath(needOf(t, seat))}. Pick the trump.</h3>
        <p class="hint">
          These are your first five cards. The rest come once you've picked.{' '}
          {always.length > 0 && (
            <>
              {always.map((c) => (
                <Chip key={c} c={c} />
              ))}{' '}
              {always.length === 1 ? 'is a trump' : 'are trumps'} whatever you pick.
            </>
          )}
        </p>
        <div class="suits">
          {SUITS.map((s) => {
            const have = mine.filter((c) => suit(c) === s && !top.includes(c)).length;
            return (
              <button type="button" key={s} class={trump === s ? 'on' : ''} aria-pressed={trump === s} aria-label={`${SUIT_NAME[s]}, you have ${have}`} onClick={() => setTrump(s)}>
                <Suit s={s} />
                {have}
              </button>
            );
          })}
        </div>
      </div>
    </Panel>
  );
}

// Someone was short last time and is paying with cards: pick one without seeing it.
export function PullBox({ t, room, busy }) {
  const { from, fan } = t.hand.pull;
  const { n } = t.hand.queue[0];
  const all = t.hand.owed.filter((p) => p.by === t.hand.pull.by && p.from === from).reduce((a, p) => a + p.n, 0);
  const who = t.seats[from].name;
  const box = useRef(null);
  const { w } = useSize(box);
  const rows = Math.ceil(fan.length / (fan.length > 10 ? 8 : 5));
  const per = Math.ceil(fan.length / rows);
  const cw = Math.min(62, Math.max(34, ((w || 330) - (per - 1) * 6) / per));
  return (
    <Panel>
      <div>
        <h3>Pick one of {who}'s cards</h3>
        <p class="hint">
          {who} was {all} short. {all > 1 ? `This is card ${all - n + 1} of ${all}. ` : ''}You see it, then you can keep it and give one of yours, or give it back.
        </p>
        <div class="fan" ref={box} style={{ gridTemplateColumns: `repeat(${per}, ${cw}px)` }}>
          {fan.map((_, i) => (
            <Back key={i} w={cw} onClick={() => !busy && room.act({ type: 'pull', i })} label={`Card ${i + 1} of ${fan.length}`} />
          ))}
        </div>
      </div>
    </Panel>
  );
}

// The two ways to make up for tricks you were short, for each player you owe.
export function SettleBox({ t, seat, room, busy }) {
  const owe = owedBy(t, seat);
  const [picks, setPicks] = useState({}); // seat: how many of them to settle with a card
  const count = (d) => picks[d.to];
  const set = (to, k) => setPicks((p) => ({ ...p, [to]: k }));
  const short = needOf(t, seat) - t.hand.tricks[seat];
  const total = owe.reduce((a, d) => a + d.n, 0);
  const left = owe.filter((d) => count(d) === undefined);
  const next = left.length && left.length < owe.length ? left[0].to : null; // one player done, one to go
  return (
    <Panel
      cls="settling"
      next={next !== null && 'to' + next}
      foot={
        <button type="button" class="btn main wide" disabled={busy || left.length > 0} onClick={() => room.act({ type: 'settle', cards: owe.map((d) => [d.to, count(d)]) })}>
          {!left.length ? 'Settle it' : next === null ? 'Pick how to settle' : `Now pick for ${t.seats[next].name}`}
        </button>
      }
    >
      <div>
        <h3>You're {haath(short)} short</h3>
        <p class="hint">
          You made {t.hand.tricks[seat]} of {needOf(t, seat)}.{total > short ? ` With what you owed before, that's ${haath(total)} to settle.` : ''}
          {total < short ? ` ${haath(short - total)} of that ${short - total === 1 ? 'was' : 'were'} already owed to you.` : ''}
        </p>
      </div>
      {owe.map((d) => {
        const who = t.seats[d.to].name;
        const k = count(d);
        const some = d.n > 1 && k > 0 && k < d.n;
        const way = (on, pick, title, text) => (
          <button type="button" class={`way ${on ? 'on' : ''}`} aria-pressed={on} onClick={pick}>
            <b>{title}</b>
            <span>{text}</span>
          </button>
        );
        return (
          <div class={`ways ${d.to === next ? 'next' : ''}`} key={d.to} role="group" aria-label={`Settle with ${who}`}>
            {owe.length > 1 && (
              <h4>
                {who}, {haath(d.n)}
              </h4>
            )}
            {way(k === 0, () => set(d.to, 0), `Owe ${who} ${haath(d.n)}`, `Give ${d.n === 1 ? 'it' : 'them'} back next hand. If you can't, it carries forward.`)}
            {way(k === d.n, () => set(d.to, d.n), `Let ${who} pick ${cards(d.n)}`, `Blind, from your next hand. ${who} can keep ${d.n === 1 ? 'it' : 'each one'} and give you another, or give it back.`)}
            {d.n > 1 && (
              <div class={`split ${some ? 'on' : ''}`}>
                <span>{some ? `Owe ${d.n - k}, and ${who} picks ${k}` : 'Or some of each'}</span>
                <div class="stepper">
                  <button type="button" aria-label="Fewer cards" disabled={!k} onClick={() => set(d.to, k - 1)}>
                    −
                  </button>
                  <button type="button" aria-label="More cards" disabled={k === d.n} onClick={() => set(d.to, (k || 0) + 1)}>
                    +
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </Panel>
  );
}

// ---------- in words ----------

// Everything still open between the players, one line each.
export function owedLines(t, seat, pulls = t.match.pulls) {
  const You = (i) => (i === seat ? 'You' : t.seats[i].name);
  const you = (i) => (i === seat ? 'you' : t.seats[i].name);
  const your = (i) => (i === seat ? 'your' : `${t.seats[i].name}'s`);
  return [
    ...pulls.map((p) => `${You(p.by)} ${p.by === seat ? 'pick' : 'picks'} ${cards(p.n)} from ${your(p.from)} next hand.`),
    ...debts(t.match.due).map((d) => `${You(d.from)} ${d.from === seat ? 'owe' : 'owes'} ${you(d.to)} ${haath(d.n)}.`),
  ];
}
