// End of a hand, end of a game, and the record of past games.
import { useEffect, useState } from 'preact/hooks';
import { GAMES } from './engine.js';
import { Chip } from './parts.jsx';
import { games, handLine, headline, mail, mailLink, send, sendWaiting, setMail, slipLine, standings, validEmail, when } from './records.js';

const listNames = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

// ---------- end of a hand ----------

export function Result({ t, seat, room, busy }) {
  const h = t.hand;
  const r = h.result;
  const [sure, setSure] = useState(false);
  const name = (i) => (i === seat ? 'You' : t.seats[i].name);
  let title;
  let line;
  if (t.game === 'kt') {
    const side = listNames(r.side.map(name));
    title = r.made ? `${side} made ${r.amt}` : `${side} missed ${r.amt}`;
    line = r.made ? `${r.got} points in hand, target ${r.amt}.` : `${r.got} points in hand, ${r.amt - r.got} short of the target.`;
  } else if (r.team === null) {
    title = 'A draw';
    line = 'The same number of tens and tricks. Nobody scores.';
  } else {
    const side = listNames(t.seats.map((_, i) => i).filter((i) => i % 2 === r.team).map(name));
    const lost = 1 - r.team;
    title = r.sweep ? `${side} took every trick` : r.kot ? `Kot! ${side} took every ten` : `${side} won the hand`;
    line = r.tens[0] === r.tens[1] ? `${r.tens[0]} tens each, ${r.tricks[r.team]} tricks to ${r.tricks[lost]}.` : `${r.tens[r.team]} tens to ${r.tens[lost]}.`;
  }
  return (
    <div class="result" role="status">
      <div class="inner">
        <h2>{title}</h2>
        <p>{line}</p>
        <Scores t={t} seat={seat} />
        <Mistakes t={t} seat={seat} />
      </div>
      {seat >= 0 && !room.practice && (
        <div class="foot">
          <button type="button" class="btn main" disabled={busy} onClick={() => room.act({ type: 'again' })}>
            Deal the next hand
          </button>
          {room.boss && (
            <button type="button" class="btn" disabled={busy} onClick={() => (sure ? room.act({ type: 'end' }) : setSure(true))}>
              {sure ? 'Tap again to end' : 'End the game'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Scores({ t, seat }) {
  const m = t.match;
  if (!m) return null;
  if (t.game === 'mk') {
    const names = (x) => listNames(t.seats.filter((_, i) => i % 2 === x).map((s) => s.name));
    const us = seat < 0 ? 0 : seat % 2;
    return (
      <table class="scores">
        <thead>
          <tr>
            <th>Team</th>
            <th>Hands</th>
            <th>Kots</th>
          </tr>
        </thead>
        <tbody>
          {[us, 1 - us].map((x, i) => (
            <tr key={x} class={i ? 'majith' : 'haldi'}>
              <td>{names(x)}</td>
              <td>{m.wins[x]}</td>
              <td>{m.kots[x]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  const fresh = t.hand && t.hand.phase === 'done' ? t.hand.result.delta : null;
  const order = t.seats.map((_, i) => i).sort((a, b) => m.scores[b] - m.scores[a]);
  return (
    <table class="scores">
      <thead>
        <tr>
          <th>Player</th>
          {fresh && <th>This hand</th>}
          <th>Total</th>
        </tr>
      </thead>
      <tbody>
        {order.map((i) => (
          <tr key={i} class={i === seat ? 'me' : ''}>
            <td>{t.seats[i].name}</td>
            {fresh && <td>{fresh[i] ? `+${fresh[i]}` : '0'}</td>}
            <td>{m.scores[i]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// What the referee found, player by player, costliest first.
function Mistakes({ t, seat }) {
  const list = t.hand.review || [];
  const mk = t.game === 'mk';
  const cost = (x) => (mk ? `${x / 10} ${x === 10 ? 'ten' : 'tens'}` : `${x} points`);
  const who = (i) => (i === seat ? 'you' : t.seats[i].name);
  const whose = (i) => (i === seat ? 'your' : `${t.seats[i].name}'s`);
  const lines = {
    gave: (r) => (
      <>
        Threw <Chip c={r.card} /> on {whose(r.who)} trick. <Chip c={r.better} /> {r.takes ? 'would have won it.' : 'was free to throw.'}
      </>
    ),
    missed: (r) => (
      <>
        <Chip c={r.better} /> would have taken it. Played <Chip c={r.card} /> and let {who(r.who)} have it.
      </>
    ),
    kept: (r) => (
      <>
        The trick was already safe. Could have added <Chip c={r.better} />, and {who(r.who)} took it later.
      </>
    ),
    led: (r) => (
      <>
        Led <Chip c={r.card} /> into {whose(r.who)}{' '}
        <span class="keep">
          <Chip c={r.better} />.
        </span>
      </>
    ),
    cut: (r) => (
      <>
        Cut with <Chip c={r.card} /> when {who(r.who)} already had it. <Chip c={r.better} /> was enough.
      </>
    ),
    bid: (r) => (r.dropped >= r.short ? <>Fell {r.short} short, but the side's mistakes cost {r.dropped}. The bid was there.</> : <>Bid {t.hand.bid.amt} and fell {r.short} short.</>),
  };
  const seats = [...new Set(list.map((r) => r.seat))]
    .map((s) => ({ s, items: list.filter((r) => r.seat === s) }))
    .map((x) => ({ ...x, total: x.items.reduce((a, r) => a + r.cost, 0) }))
    .sort((a, b) => b.total - a.total);
  return (
    <section class="mistakes">
      <h3>Mistakes</h3>
      {!seats.length && <p>None worth mentioning. A clean hand.</p>}
      {seats.map(({ s, items, total }) => (
        <div key={s}>
          <h4>
            {s === seat ? 'You' : t.seats[s].name}
            {total > 0 && <span>{cost(total)} lost</span>}
          </h4>
          <ul>
            {items.slice(0, 4).map((r, i) => (
              <li key={i}>
                <b>{r.trick ? `Trick ${r.trick}` : 'The bid'}</b>
                <span>{lines[r.kind](r)}</span>
                {r.cost > 0 && <em>-{mk ? r.cost / 10 : r.cost}</em>}
              </li>
            ))}
          </ul>
          {items.length > 4 && <p class="more">And {items.length - 4} smaller ones.</p>}
        </div>
      ))}
    </section>
  );
}

// ---------- the record ----------

function useRecords() {
  const [, redraw] = useState(0);
  useEffect(() => {
    const f = () => redraw((x) => x + 1);
    addEventListener('patta:records', f);
    return () => removeEventListener('patta:records', f);
  }, []);
}

function Details({ g }) {
  return (
    <>
      <ol class="hands">
        {g.log.map((x, i) => (
          <li key={i}>{handLine(g, x)}</li>
        ))}
      </ol>
      {slipLine(g) && (
        <p class="hint">
          {g.game === 'mk' ? 'Tens' : 'Points'} lost to mistakes: {slipLine(g)}
        </p>
      )}
    </>
  );
}

function EmailPoints({ g }) {
  useRecords();
  const m = mail();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(m ? m.to : '');
  const [state, setState] = useState(null); // sending, confirm, failed, bad
  const now = games().find((x) => x.id === g.id) || g;

  const go = async () => {
    const x = to.trim();
    if (!validEmail(x)) return setState('bad');
    if (!m || m.to !== x) setMail(x);
    setState('sending');
    const how = await send(now);
    setState(how === 'sent' ? null : how);
    if (how === 'sent') setOpen(false);
  };
  // A finished game goes out by itself once the address is set.
  useEffect(() => {
    if (!m || now.sent || !now.over || now.people < 2) return;
    setState('sending');
    sendWaiting().then((how) => setState(how === 'sent' || !how ? null : how));
  }, [now.over]);

  const form = open || (!m && state !== null);
  return (
    <div class="email">
      {now.sent ? (
        <p>
          Points emailed to {m ? m.to : 'you'}.{' '}
          <button type="button" class="link" onClick={() => setOpen(!open)}>
            Change
          </button>
        </p>
      ) : state === 'sending' ? (
        <p>Sending the points to {to.trim()}.</p>
      ) : state === 'confirm' ? (
        <>
          <p>
            Check {to.trim()} for a message from FormSubmit, the free service that delivers these. Tap the button in it once to confirm it's your address.
            After that the points arrive by themselves when a game ends.
          </p>
          <button type="button" class="btn" onClick={go}>
            I've confirmed, send them
          </button>
        </>
      ) : state === 'failed' ? (
        <>
          <p>The email didn't go through. Your points are still saved here.</p>
          <div class="acts">
            <button type="button" class="btn" onClick={go}>
              Try again
            </button>
            <a class="btn" href={mailLink(now, to.trim())}>
              Use my mail app
            </a>
          </div>
        </>
      ) : (
        !form && (
          <button type="button" class="btn" onClick={() => (m ? go() : setOpen(true))}>
            {m ? `Email the points to ${m.to}` : 'Email me the points'}
          </button>
        )
      )}
      {form && state !== 'sending' && state !== 'confirm' && state !== 'failed' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            go();
          }}
        >
          <label class="field">
            <span>Send the points of every game to</span>
            <input type="email" inputmode="email" autocomplete="email" value={to} onInput={(e) => setTo(e.target.value)} />
            {state === 'bad' && <em>That doesn't look like an email address.</em>}
          </label>
          <p class="hint">Your address stays on this device. FormSubmit, a free service, delivers the email with everyone's names and points in it.</p>
          <button type="submit" class="btn main">
            Send
          </button>
        </form>
      )}
    </div>
  );
}

// ---------- end of the game ----------

export function GameOver({ room }) {
  useRecords();
  const t = room.table;
  const g = games().find((x) => x.id === t.match.id);
  if (!g) return null;
  return (
    <main class="over">
      <h1>{headline(g)}</h1>
      <Scores t={t} seat={room.seat} />
      <section>
        <h2>Hand by hand</h2>
        <Details g={g} />
      </section>
      <section>
        <h2>Keep a record</h2>
        <p class="hint">Saved on this device under Past games.</p>
        <EmailPoints g={g} />
      </section>
      <div class="foot">
        {room.boss ? (
          <button type="button" class="btn main" disabled={!!room.pending} onClick={() => room.act({ type: 'lobby' })}>
            Back to the lobby
          </button>
        ) : (
          <p>{room.ownerName} can take everyone back to the lobby.</p>
        )}
      </div>
    </main>
  );
}

export function PastGames({ onBack }) {
  useRecords();
  const list = games();
  return (
    <main class="past">
      <button type="button" class="link" onClick={onBack}>
        Back
      </button>
      <h1>Past games</h1>
      {!list.length && <p>Nothing here yet. Every game you play on this device is saved here with its points.</p>}
      {list.map((g) => (
        <details key={g.id}>
          <summary>
            <b>{headline(g)}</b>
            <span>
              {GAMES[g.game].name}, {when(g)}
            </span>
          </summary>
          <ol class="standings">
            {standings(g).map(([who, x, kots]) => (
              <li key={who}>
                {who} <b>{g.game === 'mk' ? `${x} won${kots ? `, ${kots} kot` : ''}` : x}</b>
              </li>
            ))}
          </ol>
          <Details g={g} />
          <EmailPoints g={g} />
        </details>
      ))}
    </main>
  );
}
