// End of a hand, end of a game, and the record of past games.
import { useEffect, useState } from 'preact/hooks';
import { GAMES, quota } from './engine.js';
import { Chip } from './parts.jsx';
import { cleanKey, debtLine, games, handLine, headline, inWords, mail, mailLink, send, sendWaiting, slipLine, standings, turnOff, turnOn, when } from './records.js';
import { haath, owedLines, signed } from './tricks.jsx';

const listNames = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

// ---------- end of a hand ----------

export function Result({ t, seat, room, busy }) {
  const h = t.hand;
  const r = h.result;
  const [sure, setSure] = useState(false);
  const name = (i) => (i === seat ? 'You' : t.seats[i].name);
  let title;
  let line;
  if (quota(t)) {
    // from where you sit, or from whoever did best if you're only watching
    const i = seat >= 0 ? seat : r.diff.indexOf(Math.max(...r.diff));
    const d = r.diff[i];
    title = d > 0 ? `${name(i)} made ${d} extra` : d < 0 ? `${name(i)} fell ${-d} short` : `${name(i)} made it exactly`;
    line = `${haath(h.tricks[i])}, target ${r.need[i]}.`;
  } else if (t.game === 'kt') {
    const side = listNames(r.side.map(name));
    title = r.made ? `${side} made ${r.amt}` : `${side} missed ${r.amt}`;
    line = r.made ? `${r.got} points in hand, target ${r.amt}.` : `${r.got} points in hand, ${r.amt - r.got} short of the target.`;
  } else if (r.team === null) {
    title = 'A draw';
    line = 'The same number of tens and haath. Nobody scores.';
  } else {
    const side = listNames(t.seats.map((_, i) => i).filter((i) => i % 2 === r.team).map(name));
    const lost = 1 - r.team;
    title = r.sweep ? `${side} took every haath` : r.kot ? `Kot! ${side} took every ten` : `${side} won the hand`;
    line = r.tens[0] === r.tens[1] ? `${r.tens[0]} tens each, ${haath(r.tricks[r.team])} to ${r.tricks[lost]}.` : `${r.tens[r.team]} tens to ${r.tens[lost]}.`;
  }
  return (
    <div class="result" role="status">
      <div class="inner">
        <h2>{title}</h2>
        <p>{line}</p>
        <Scores t={t} seat={seat} />
        {quota(t) && <Owed t={t} seat={seat} />}
        <Mistakes t={t} seat={seat} />
      </div>
      {!room.practice && <NextUp t={t} room={room} busy={busy} />}
      {!room.practice && (seat >= 0 || t.wait.some((w) => w.id === room.me)) && (
        <div class="foot">
          <button type="button" class="btn main" disabled={busy} onClick={() => room.act({ type: 'again' })}>
            Deal the next hand
          </button>
          {room.boss && seat >= 0 && (
            <button type="button" class="btn" disabled={busy} onClick={() => (sure ? room.act({ type: 'end' }) : setSure(true))}>
              {sure ? 'Tap again to end' : 'End the game'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// Who is waiting for a chair, so nobody is left out without the others knowing.
function NextUp({ t, room, busy }) {
  if (!t.wait.length) return null;
  const bots = t.seats.filter((s) => s.bot).length;
  const place = t.wait.findIndex((w) => w.id === room.me);
  const gone = place < 0 ? [] : t.seats.map((s, i) => ({ s, i })).filter(({ s }) => !s.bot && !room.online(s.id));
  const names = (list) => listNames(list.map((w) => w.name));
  const inNext = t.wait.slice(0, bots);
  const rest = t.wait.slice(bots);
  if (place >= 0)
    return (
      <div class="nextup">
        <p>
          <strong>{place < bots ? "You're in from the next hand" : "You're watching"}</strong>{' '}
          {place < bots ? 'You take over from a bot, with its score.' : 'Every seat is taken. You get the next one that comes free.'}
        </p>
        {gone.map(({ s, i }) => (
          <button type="button" class="btn" key={i} disabled={busy} onClick={() => room.act({ type: 'take', seat: i })}>
            Take {s.name}'s seat
          </button>
        ))}
      </div>
    );
  return (
    <div class="nextup">
      <p>
        {inNext.length > 0 && `${names(inNext)} ${inNext.length === 1 ? 'is' : 'are'} in from the next hand. `}
        {rest.length > 0 && `${names(rest)} ${rest.length === 1 ? 'is' : 'are'} watching.`}
      </p>
    </div>
  );
}

// Who still owes what, in 2-3-5 and 7-8.
function Owed({ t, seat }) {
  const lines = owedLines(t, seat);
  return (
    <section class="owed">
      <h3>{t.phase === 'over' ? 'Still owed' : 'To settle'}</h3>
      {lines.length ? lines.map((x) => <p key={x}>{x}</p>) : <p>Nobody owes anything.</p>}
    </section>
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
  if (quota(t)) {
    const r = t.hand && t.hand.phase === 'done' ? t.hand.result : null;
    const rank = t.seats.map((_, i) => i).sort((a, b) => m.scores[b] - m.scores[a]);
    return (
      <table class="scores">
        <thead>
          <tr>
            <th>Player</th>
            {r && <th>This hand</th>}
            <th>Extra in all</th>
          </tr>
        </thead>
        <tbody>
          {rank.map((i) => (
            <tr key={i} class={i === seat ? 'me' : ''}>
              <td>{t.seats[i].name}</td>
              {r && (
                <td>
                  {t.hand.tricks[i]} of {r.need[i]}
                </td>
              )}
              <td>{signed(m.scores[i])}</td>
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
  const cost = (x) => (quota(t) ? haath(x) : mk ? `${x / 10} ${x === 10 ? 'ten' : 'tens'}` : `${x} points`);
  const who = (i) => (i === seat ? 'you' : t.seats[i].name);
  const whose = (i) => (i === seat ? 'your' : `${t.seats[i].name}'s`);
  const lines = {
    gave: (r) => (
      <>
        Threw <Chip c={r.card} /> on {whose(r.who)} haath. <Chip c={r.better} /> {r.takes ? 'would have won it.' : 'was free to throw.'}
      </>
    ),
    missed: (r) =>
      !quota(t) ? (
        <>
          <Chip c={r.better} /> would have taken it. Played <Chip c={r.card} /> and let {who(r.who)} have it.
        </>
      ) : r.both ? (
        <>
          <Chip c={r.better} /> would have taken it, and <Chip c={r.card} /> would still have won haath {r.again}.
        </>
      ) : (
        <>
          <Chip c={r.better} /> would have taken it. Later, in haath {r.again}, it won nothing.
        </>
      ),
    kept: (r) => (
      <>
        The haath was already safe. Could have added <Chip c={r.better} />, and {who(r.who)} took it later.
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
    dear: (r) => (
      <>
        Won it with <Chip c={r.card} /> when <Chip c={r.better} /> was enough. That <Chip c={r.card} /> would have won haath {r.again} too.
      </>
    ),
    waste: (r) => (
      <>
        Threw <Chip c={r.card} /> on a lost haath. With <Chip c={r.better} /> there instead, it would have won haath {r.again}.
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
                <b>{r.trick ? `Haath ${r.trick}` : 'The bid'}</b>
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
          {quota(g) ? 'Haath' : g.game === 'mk' ? 'Tens' : 'Points'} lost to mistakes: {slipLine(g)}
        </p>
      )}
    </>
  );
}

function CopyPoints({ g }) {
  const [done, setDone] = useState(false);
  const copy = () => navigator.clipboard.writeText(inWords(g)).then(() => setDone(true), () => {});
  if (!navigator.clipboard) return null;
  return (
    <button type="button" class="btn" onClick={copy}>
      {done ? 'Copied' : 'Copy them'}
    </button>
  );
}

function EmailPoints({ g }) {
  useRecords();
  const on = mail();
  const [state, setState] = useState(null); // sending, badkey, failed
  const now = games().find((x) => x.id === g.id) || g;
  const settle = (how) => setState(how === 'sent' || !how ? null : how);

  // With a key on this device, a finished game goes out by itself.
  const due = !!on && !now.sent && now.over && now.people > 1;
  useEffect(() => {
    if (!due) return;
    setState('sending');
    sendWaiting().then(settle);
  }, [due]);

  return (
    <div class="email">
      {now.sent ? (
        <p>These points were emailed to you.</p>
      ) : state === 'sending' ? (
        <p>Emailing you the points.</p>
      ) : (
        on &&
        state && (
          <p>
            {state === 'badkey' ? 'Web3Forms turned your key down, so the email didn\'t go.' : 'The email didn\'t go through. It goes out the next time you open Patta.'}{' '}
            <button
              type="button"
              class="link"
              onClick={() => {
                setState('sending');
                send(now).then(settle);
              }}
            >
              Try again now
            </button>
          </p>
        )
      )}
      <div class="acts">
        <a class="btn" href={mailLink(now)}>
          Email these points
        </a>
        <CopyPoints g={now} />
      </div>
    </div>
  );
}

// For whoever keeps the record: every finished game in their inbox, hands free.
function AutoEmail() {
  useRecords();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [state, setState] = useState(null); // sending, sent, badkey, failed
  const go = async (e) => {
    e.preventDefault();
    setState('sending');
    const how = await turnOn(key);
    setState(how);
    if (how === 'sent') setOpen(false);
  };
  if (mail())
    return (
      <p class="auto">
        {state === 'sent' && 'A test is on its way to your inbox. '}
        Every game that ends on this device is emailed to you.{' '}
        <button
          type="button"
          class="link"
          onClick={() => {
            turnOff();
            setState(null);
          }}
        >
          Stop
        </button>
      </p>
    );
  if (!open)
    return (
      <button type="button" class="link auto" onClick={() => setOpen(true)}>
        Email me every game automatically
      </button>
    );
  return (
    <form class="auto" onSubmit={go}>
      <p>
        Make a free key with your email address at{' '}
        <a href="https://web3forms.com/" target="_blank" rel="noopener">
          web3forms.com
        </a>
        , then paste it here. From then on, the points land in your inbox whenever a game ends.
      </p>
      <label class="field">
        <span>Your Web3Forms key</span>
        <input autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck={false} value={key} onInput={(e) => setKey(e.target.value)} />
        {state === 'badkey' && <em>{cleanKey(key) ? "Web3Forms doesn't know this key. Copy it again from their email." : 'That isn\'t a whole key. It looks like 1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f.'}</em>}
        {state === 'failed' && <em>Web3Forms didn't answer. Check your connection and try again.</em>}
      </label>
      <button type="submit" class="btn main" disabled={state === 'sending' || !key.trim()}>
        {state === 'sending' ? 'Sending a test' : 'Turn on'}
      </button>
      <p class="hint">The key stays on this device. Web3Forms delivers the emails, with everyone's names and points in them.</p>
    </form>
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
      {quota(t) && <Owed t={t} seat={room.seat} />}
      <section>
        <h2>Hand by hand</h2>
        <Details g={g} />
      </section>
      <section>
        <h2>Keep a record</h2>
        <p class="hint">Saved on this device under Past games.</p>
        <EmailPoints g={g} />
        <AutoEmail />
      </section>
      <div class="foot">
        <button type="button" class="btn main" disabled={!!room.pending} onClick={() => room.act({ type: 'lobby' })}>
          Back to the lobby
        </button>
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
      <AutoEmail />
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
                {who} <b>{quota(g) ? signed(x) : g.game === 'mk' ? `${x} won${kots ? `, ${kots} kot` : ''}` : x}</b>
              </li>
            ))}
          </ol>
          {quota(g) && debtLine(g) && <p>Still owed: {debtLine(g)}</p>}
          <Details g={g} />
          <EmailPoints g={g} />
        </details>
      ))}
    </main>
  );
}
