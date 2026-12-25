// Small pieces the screens share: cards, suits, the dotted ring, pop-up sheets, sound.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { SUIT_NAME, face, points, rankLabel, suit } from './cards.js';
import { store } from './net.js';

const SHAPE = {
  S: 'M16 3c6.5 6 12 10.3 12 15.4 0 3.5-2.6 5.9-5.7 5.9-2 0-3.7-1-4.8-2.6.2 3 1.2 5.4 3.3 7.3h-9.6c2.1-1.9 3.1-4.3 3.3-7.3-1.1 1.6-2.8 2.6-4.8 2.6-3.1 0-5.7-2.4-5.7-5.9C4 13.3 9.5 9 16 3z',
  H: 'M16 28.5C7.2 20.9 3 16.3 3 11c0-4 3-7 6.8-7 2.5 0 4.8 1.4 6.2 3.8C17.4 5.4 19.7 4 22.2 4 26 4 29 7 29 11c0 5.3-4.2 9.9-13 17.5z',
  C: 'M16 3.2a6.1 6.1 0 0 1 5.2 9.3 6.1 6.1 0 1 1-3.7 9.3c.2 2.9 1.2 5.2 3.3 7.2h-9.6c2.1-2 3.1-4.3 3.3-7.2a6.1 6.1 0 1 1-3.7-9.3A6.1 6.1 0 0 1 16 3.2z',
  D: 'M16 2.8c2.7 4.8 5.9 9.2 9.6 13.2-3.7 4-6.9 8.4-9.6 13.2-2.7-4.8-5.9-9.2-9.6-13.2 3.7-4 6.9-8.4 9.6-13.2z',
};
const warm = (c) => suit(c) === 'H' || suit(c) === 'D';

export const Suit = ({ s, cls = '' }) => (
  <svg class={`suit ${s === 'H' || s === 'D' ? 'red' : 'black'} ${cls}`} viewBox="0 0 32 32" aria-hidden="true">
    <path d={SHAPE[s]} />
  </svg>
);

const LONG = { A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack', T: '10' };
export const cardName = (c) => `${LONG[c[0]] || c[0]} of ${SUIT_NAME[suit(c)]}`;

// The first letter of a name as people see it, whether that's H, હા or an emoji.
export const initial = (name) =>
  (typeof Intl !== 'undefined' && Intl.Segmenter ? [...new Intl.Segmenter().segment(name)][0].segment : Array.from(name)[0]).toUpperCase();

// A card named inside a sentence or a button.
export const Chip = ({ c, nth, cls = '' }) => (
  <span class={`chip ${cls}`} role="img" aria-label={nth ? `${nth} ${cardName(c)}` : cardName(c)}>
    {nth && <i>{nth}</i>}
    {rankLabel(c)}
    <Suit s={suit(c)} />
  </span>
);

// Kali Teeri cards carry one dot for every five points, the same dots as the ring.
export function Card({ c, game, w, cls = '', style, onClick, label, disabled }) {
  const star = game === 'kt' ? face(c) === '3S' : game === 'q7' && (c === '7H' || c === '7S');
  const ten = game === 'mk' && c[0] === 'T';
  const dots = game === 'kt' ? points(c) / 5 : 0;
  const inside = [
    <span class="corner">
      <b>{rankLabel(c)}</b>
      <Suit s={suit(c)} />
      {dots > 0 && (
        <span class="worth">
          {Array.from({ length: dots }, (_, i) => (
            <i key={i} />
          ))}
        </span>
      )}
    </span>,
    <Suit s={suit(c)} cls="pip" />,
  ];
  const props = {
    class: `card ${warm(c) ? 'warm' : ''} ${star ? 'star' : ''} ${ten ? 'ten' : ''} ${cls}`,
    style: { '--w': w + 'px', ...style },
    'data-card': c,
  };
  return onClick ? (
    <button type="button" {...props} onClick={onClick} aria-label={label || cardName(c)} aria-disabled={disabled}>
      {inside}
    </button>
  ) : (
    <div {...props} role="img" aria-label={cardName(c)}>
      {inside}
    </div>
  );
}

// The back of a card, tie-dyed like the cloth.
export const Back = ({ w, onClick, label }) =>
  onClick ? (
    <button type="button" class="card back" style={{ '--w': w + 'px' }} onClick={onClick} aria-label={label} />
  ) : (
    <div class="card back" style={{ '--w': w + 'px' }} aria-hidden="true" />
  );

// ---------- the ring ----------

// One tie-dyed dot: a filled disc with the thread mark left in the middle.
const Dot = ({ x, y, r, kind }) => (
  <g class={`dot ${kind}`}>
    <circle cx={x} cy={y} r={r} />
    <circle class="knot" cx={x} cy={y} r={r * 0.3} />
  </g>
);

const around = (R, turn) => {
  const a = turn * 2 * Math.PI;
  return [Math.sin(a) * R, -Math.cos(a) * R];
};
const frame = (R) => ({
  class: 'ring',
  viewBox: `${-R - 34} ${-R - 34} ${2 * R + 68} ${2 * R + 68}`,
  style: { width: 2 * R + 68, height: 2 * R + 68 },
  'aria-hidden': true,
});

// Five points a dot: one ring of fifty for one deck, two rings for two decks.
// The bidder's side fills from the top to the right, everyone else from the top
// to the left. The target is marked, so whoever's dots reach the mark first has it.
export function PointsRing({ R, total = 250, target, mine, theirs, known, preview, clear }) {
  const rows = total / 250;
  const r = Math.min(5.6, R * 0.043) * (rows > 1 ? 0.88 : 1);
  const gap = r * 2.45;
  const dots = 50 * rows;
  const a = Math.floor(mine / 5);
  const b = Math.floor(theirs / 5);
  const mark = target ? target / total : 0;
  const [x1, y1] = around(R - gap * (rows - 1) - r * 2.4, mark);
  const [x2, y2] = around(R + r * 2.6, mark);
  const [lx, ly] = around(R + r * 2.6 + 13, mark);
  return (
    <svg {...frame(R)}>
      {Array.from({ length: dots }, (_, i) => {
        const [x, y] = around(R - (i % rows) * gap, (Math.floor(i / rows) + 0.5) / 50);
        const kind = i < a ? 'haldi' : i >= dots - b ? (known ? 'majith' : 'chalk') : preview && i < target / 5 ? 'aim' : 'empty';
        return <Dot key={i} x={x} y={y} r={r} kind={kind} />;
      })}
      {target > 0 && !preview && (
        <g class="mark">
          <line x1={x1} y1={y1} x2={x2} y2={y2} />
          {(!clear || clear(lx, ly)) && (
            <text x={lx} y={ly} dy=".35em" text-anchor="middle">
              {target}
            </text>
          )}
        </g>
      )}
    </svg>
  );
}

// Mindi Kot: one dot for each trick. A trick with a ten in it is a bigger dot
// with the ten's suit inside, or how many tens if there was more than one.
export function TricksRing({ R, total, ours, theirs }) {
  const base = Math.min(8, R * 0.06, ((2 * Math.PI * R) / total) * 0.27);
  return (
    <svg {...frame(R)}>
      {Array.from({ length: total }, (_, i) => {
        const [x, y] = around(R, (i + 0.5) / total);
        const won = i < ours.length ? ours[i] : i >= total - theirs.length ? theirs[total - 1 - i] : null;
        const kind = !won ? 'empty' : i < ours.length ? 'haldi' : 'majith';
        if (!won || !won.tens.length) return <Dot key={i} x={x} y={y} r={base} kind={kind} />;
        const r = base * 1.85;
        return (
          <g key={i} class={`dot ${kind}`}>
            <circle cx={x} cy={y} r={r} />
            {won.tens.length === 1 ? (
              <g class="tensuit" transform={`translate(${x - r * 0.68} ${y - r * 0.68}) scale(${(r * 1.36) / 32})`}>
                <path d={SHAPE[won.tens[0]]} />
              </g>
            ) : (
              <text class="tens" x={x} y={y} dy=".36em" text-anchor="middle">
                {won.tens.length}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

// ---------- pop-up sheet ----------

export function Sheet({ title, onClose, children }) {
  const box = useRef();
  useEffect(() => {
    const back = document.activeElement;
    box.current.focus();
    const key = (e) => e.key === 'Escape' && onClose();
    addEventListener('keydown', key);
    return () => {
      removeEventListener('keydown', key);
      back && back.focus && back.focus();
    };
  }, []);
  return (
    <div class="veil" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={box}>
        <header>
          <h2>{title}</h2>
          <button type="button" class="quiet" onClick={onClose}>
            Close
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

// ---------- hooks ----------

export function useSize(ref) {
  const [size, set] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => set((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    if (typeof ResizeObserver === 'undefined') {
      addEventListener('resize', read);
      return () => removeEventListener('resize', read);
    }
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return size;
}

// ---------- sound ----------

let ctx = null;
addEventListener(
  'pointerdown',
  () => {
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume();
    } catch {
      /* no audio on this device */
    }
  },
  { passive: true },
);

export const soundOn = () => store.get('sound', true);
function note(freq, at, len, vol, type = 'sine') {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, ctx.currentTime + at);
  g.gain.linearRampToValueAtTime(vol, ctx.currentTime + at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + at + len);
  o.connect(g).connect(ctx.destination);
  o.start(ctx.currentTime + at);
  o.stop(ctx.currentTime + at + len + 0.02);
}
export function play(kind) {
  if (!ctx || !soundOn() || document.hidden) return;
  // Phones put sound to sleep when the screen locks or a call comes in. Wake it first.
  if (ctx.state !== 'running') return void ctx.resume().then(() => ctx.state === 'running' && ring(kind), () => {});
  ring(kind);
}
function ring(kind) {
  if (kind === 'card') note(190, 0, 0.07, 0.16, 'triangle');
  if (kind === 'turn') {
    note(988, 0, 0.13, 0.34, 'triangle');
    note(1319, 0.15, 0.26, 0.38, 'triangle');
  }
  if (kind === 'nudge') [0, 0.16, 0.32].forEach((at) => note(1319, at, 0.12, 0.42, 'triangle'));
  if (kind === 'win') [523, 659, 784, 1047].forEach((f, i) => note(f, i * 0.09, 0.3, 0.1));
}
