// Home, lobby, and the frame around the table.
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { GAMES, MAX_SEATS, canDeal, decksFor, deckOf, matesFor, maxMates, newTable, quota, tensToWin, whoPlays } from './engine.js';
import { Room, cleanCode, newCode, savedTable, store, whoAmI } from './net.js';
import { Card, PointsRing, Sheet, initial, soundOn } from './parts.jsx';
import { keep, sendWaiting } from './records.js';
import { GameOver, PastGames, Scores } from './results.jsx';
import { Table } from './table.jsx';
import { Tutorial } from './tutorial.jsx';

const linkFor = (code) => `${location.origin}${location.pathname}#${code}`;
const tab = {
  get: () => {
    try {
      return sessionStorage.getItem('patta:at');
    } catch {
      return null;
    }
  },
  set: (code) => {
    try {
      code ? sessionStorage.setItem('patta:at', code) : sessionStorage.removeItem('patta:at');
    } catch {
      /* no storage */
    }
  },
};

function App() {
  const [me, setMe] = useState(null);
  const [name, setName] = useState(store.get('name', ''));
  const [room, setRoom] = useState(null);
  const [view, setView] = useState(null); // past, or a game to practise
  const [toast, setToast] = useState(null);
  const [, redraw] = useState(0);
  const live = useRef(null);

  const say = (text) => setToast({ text, n: Math.random() });
  useEffect(() => {
    if (!toast) return;
    const x = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(x);
  }, [toast]);

  const enter = (id, code, who, table) => {
    store.set('name', who);
    tab.set(code);
    history.replaceState(null, '', '#' + code);
    const r = new Room({
      code,
      me: id,
      name: who,
      table,
      onChange: () => {
        if (live.current !== r) return;
        if (r.table && r.table.match) keep(r.table);
        redraw((x) => x + 1);
      },
      onReject: say,
    });
    live.current = r;
    setRoom(r);
  };
  const exit = async () => {
    const r = live.current;
    live.current = null;
    setRoom(null);
    tab.set(null);
    history.replaceState(null, '', location.pathname);
    if (r) await r.leave();
  };

  useEffect(() => {
    whoAmI().then((id) => {
      setMe(id);
      const code = cleanCode(location.hash);
      const who = store.get('name', '');
      if (code.length === 4 && tab.get() === code && who) enter(id, code, who); // the page was refreshed
    });
    sendWaiting(); // points from a game that was closed before it could be emailed
    // Another invite opened in this same tab. The seat at the old table stays theirs.
    addEventListener('hashchange', () => {
      const code = cleanCode(location.hash);
      if (code.length === 4 && !(live.current && live.current.code === code)) location.reload();
    });
  }, []);

  useWakeLock(!!room);

  // The cards were dealt while someone was still practising: take them there.
  const phase = room && room.table ? room.table.phase : null;
  useEffect(() => {
    if (phase === 'play' && view) setView(null);
  }, [phase]);

  let screen;
  if (view === 'past') screen = <PastGames onBack={() => setView(null)} />;
  else if (view) screen = <Tutorial key={view} game={view} name={name.trim()} say={say} onClose={() => setView(null)} />;
  else if (!room) screen = <Home {...{ me, name, setName, enter, say, setView }} />;
  else if (room.removed)
    screen = (
      <Notice
        title="You're off this table"
        text="Someone gave your seat away, or you're playing in another browser or on another phone now. Join again to play here."
        go="Join again"
        onGo={() => {
          room.rejoin();
          redraw((x) => x + 1);
        }}
        onBack={exit}
      />
    );
  else if (room.missing) screen = <Notice title={`Nobody is at table ${room.code}`} text="Check the code. If it's right, ask one of the players to open the game page again. You'll get in by yourself as soon as they do." onBack={exit} />;
  else if (room.blocked && !room.alone)
    screen = <Notice title="Can't connect from here" text="Some office, school and hotel Wi-Fi blocks the game. Try mobile data. This page keeps trying." onBack={exit} />;
  else if (!room.table) screen = <Notice title={`Finding table ${room.code}`} text="This takes a few seconds." onBack={exit} />;
  else screen = <Shell {...{ room, exit, say, setView }} />;

  return (
    <>
      {screen}
      {toast && (
        <div class="toast" role="alert" key={toast.n}>
          {toast.text}
        </div>
      )}
    </>
  );
}

// Keep the screen on while a table is open, so nobody's phone locks mid-hand.
function useWakeLock(on) {
  useEffect(() => {
    if (!on || !navigator.wakeLock) return;
    let lock = null;
    const get = () => !document.hidden && navigator.wakeLock.request('screen').then((l) => (lock = l), () => {});
    get();
    document.addEventListener('visibilitychange', get);
    return () => {
      document.removeEventListener('visibilitychange', get);
      lock && lock.release().catch(() => {});
    };
  }, [on]);
}

const Notice = ({ title, text, go, onGo, onBack }) => (
  <main class="notice">
    <h1>{title}</h1>
    <p>{text}</p>
    {go && (
      <button type="button" class="btn main" onClick={onGo}>
        {go}
      </button>
    )}
    <button type="button" class="btn" onClick={onBack}>
      Back
    </button>
  </main>
);

// ---------- home ----------

function Home({ me, name, setName, enter, say, setView }) {
  const invited = cleanCode(location.hash);
  const [code, setCode] = useState(invited.length === 4 ? invited : '');
  const [asked, setAsked] = useState(false);
  const nameBox = useRef();
  const codeBox = useRef();
  const last = store.get('last');
  const back = last && last.code !== invited && savedTable(last.code) ? last.code : null;

  const who = () => {
    const x = name.trim();
    if (!x) {
      setAsked(true);
      nameBox.current.focus();
      return null;
    }
    return me && x;
  };
  const join = (c) => {
    const x = who();
    if (!x) return;
    if (c.length !== 4) {
      say('Table codes have four letters');
      codeBox.current && codeBox.current.focus();
      return;
    }
    enter(me, c, x);
  };
  const open = (game) => {
    const x = who();
    if (x) enter(me, newCode(), x, newTable(game));
  };
  const Game = ({ id, children }) => (
    <article class="game">
      <h3>
        {GAMES[id].name} {GAMES[id].short && <small>{GAMES[id].short}</small>}
      </h3>
      <p>{children}</p>
      <div class="acts">
        <button type="button" class="btn main" onClick={() => open(id)}>
          Start a table
        </button>
        <button type="button" class="btn" onClick={() => setView(id)}>
          Learn it
        </button>
      </div>
    </article>
  );

  return (
    <main class="home">
      <div class="hero" aria-hidden="true">
        <PointsRing R={128} target={175} mine={120} theirs={45} known />
        <Card c="TD" game="mk" w={74} cls="h1" />
        <Card c="TH" game="mk" w={74} cls="h2" />
        <Card c="3S" game="kt" w={92} cls="h3" />
      </div>
      <div class="desk">
        <h1>Patta</h1>
        <p class="lede">Card games with your cousins, wherever they are.</p>

        <label class="field">
          <span>Your name</span>
          <input
            ref={nameBox}
            value={name}
            maxLength={14}
            autocomplete="nickname"
            enterkeyhint="done"
            aria-invalid={asked && !name.trim()}
            onInput={(e) => setName(e.target.value)}
          />
          {asked && !name.trim() && <em>Add your name so the others know who's playing.</em>}
        </label>

        <form
          class="joinrow"
          onSubmit={(e) => {
            e.preventDefault();
            join(code);
          }}
        >
          <label class="field">
            <span>{invited.length === 4 && code === invited ? "You're invited to this table" : 'Table code'}</span>
            <input
              ref={codeBox}
              class="code"
              value={code}
              inputmode="text"
              autocapitalize="characters"
              autocomplete="off"
              autocorrect="off"
              spellcheck={false}
              onInput={(e) => {
                e.target.value = cleanCode(e.target.value);
                setCode(e.target.value);
              }}
            />
          </label>
          <button type="submit" class="btn main">
            Join table
          </button>
        </form>
        {back && (
          <button type="button" class="link" onClick={() => join(back)}>
            Go back to table {back}
          </button>
        )}

        <h2>Or start one</h2>
        <div class="games">
          {Game({ id: 'kt', children: '4 to 8 players. Win the bid, call a card, and find out who your bheru is when it lands.' })}
          {Game({ id: 'mk', children: '4, 6 or 8 players in two teams. Catch the tens. All of them is a kot.' })}
          {Game({ id: 'dt', children: '3 players, who need 2, 3 and 5 haath. Fall short and you owe one, or a card gets picked from your next hand.' })}
          {Game({ id: 'sa', children: '2 players, who need 7 and 8 haath. Ten of your cards lie on the table, five of them face down.' })}
        </div>
        <button type="button" class="link" onClick={() => setView('past')}>
          Past games and points
        </button>
      </div>
    </main>
  );
}

// ---------- frame ----------

function Shell({ room, exit, say, setView }) {
  const t = room.table;
  const [open, setOpen] = useState(null);
  const [quiet, setQuiet] = useState(!soundOn());
  const invite = async () => {
    const url = linkFor(room.code);
    const text = `${GAMES[t.game].name}? Join table ${room.code}`;
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try {
        await navigator.share({ text, url });
        return;
      } catch (err) {
        if (err.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      say('Invite link copied');
    } catch {
      say(url);
    }
  };
  const close = () => setOpen(null);
  return (
    <div class={`shell at-${t.phase}`}>
      <header class="bar">
        <button type="button" class="quiet" onClick={() => setOpen('leave')}>
          Leave
        </button>
        <span class="at">
          Table <b>{room.code}</b>
          {!room.linked && !room.alone ? <i class="off">Reconnecting</i> : room.stalled && <i class="off">One moment</i>}
        </span>
        <nav>
          {t.phase === 'play' && (
            <button type="button" class="quiet" onClick={() => setOpen('scores')}>
              Scores
            </button>
          )}
          <button type="button" class="quiet" onClick={() => setOpen('menu')}>
            Menu
          </button>
        </nav>
      </header>
      {t.phase === 'lobby' && <Lobby {...{ room, invite, setOpen }} />}
      {t.phase === 'play' && <Table room={room} say={say} />}
      {t.phase === 'over' && <GameOver room={room} />}

      {open === 'scores' && t.match && (
        <Sheet title="Scores" onClose={close}>
          <Scores t={t} seat={room.seat} />
        </Sheet>
      )}
      {open === 'rules' && (
        <Sheet title={`How ${GAMES[t.game].name} works`} onClose={close}>
          <Rules t={t} />
          {t.phase === 'lobby' && (
            <button
              type="button"
              class="btn main wide"
              onClick={() => {
                close();
                setView(t.game);
              }}
            >
              Play a practice hand
            </button>
          )}
        </Sheet>
      )}
      {open === 'menu' && (
        <Sheet title="Menu" onClose={close}>
          <div class="menu">
            <button
              type="button"
              class="btn"
              onClick={() => {
                close();
                invite();
              }}
            >
              Invite someone
            </button>
            <button type="button" class="btn" onClick={() => setOpen('rules')}>
              How to play
            </button>
            <button
              type="button"
              class="btn"
              onClick={() => {
                store.set('sound', quiet);
                setQuiet(!quiet);
              }}
            >
              Turn sound {quiet ? 'on' : 'off'}
            </button>
            {t.phase === 'play' && room.boss && (
              <button type="button" class="btn" onClick={() => setOpen('end')}>
                End the game
              </button>
            )}
          </div>
        </Sheet>
      )}
      {open === 'end' && (
        <Sheet title="End the game?" onClose={close}>
          <p>Everyone sees the final points. A hand that isn't finished won't count. After that you can change the game, the seats or the house rules.</p>
          <button
            type="button"
            class="btn main wide"
            onClick={() => {
              close();
              room.act({ type: 'end' });
            }}
          >
            End the game
          </button>
        </Sheet>
      )}
      {open === 'leave' && (
        <Sheet title="Leave the table?" onClose={close}>
          <p>{t.phase === 'play' && room.seat >= 0 ? 'A bot takes your seat so the others can finish.' : 'You can come back with the same code.'}</p>
          <button type="button" class="btn main wide" onClick={exit}>
            Leave
          </button>
        </Sheet>
      )}
    </div>
  );
}

// ---------- lobby ----------

const Choice = ({ label, value, options, onPick }) => (
  <div class="choice" role="group" aria-label={label}>
    {options.map(([v, text]) => (
      <button type="button" key={v} class={value === v ? 'on' : ''} aria-pressed={value === v} onClick={() => value !== v && onPick(v)}>
        {text}
      </button>
    ))}
  </div>
);

function Lobby({ room, invite, setOpen }) {
  const t = room.table;
  const n = t.seats.length;
  const boss = room.boss;
  const [from, setFrom] = useState(null);
  const busy = !!room.pending;
  const act = (x) => room.act(x);
  const sizes = GAMES[t.game].sizes;
  const target = sizes.find((x) => x >= n) || sizes[sizes.length - 1];
  const ready = canDeal(t);
  const teams = t.game === 'mk';
  const plays = whoPlays(t); // 2-3-5 and 7-8 only have so many chairs
  const watchers = t.seats.filter((_, i) => !plays[i]).map((s) => s.name);

  const tapSeat = (i) => {
    if (!boss || busy) return;
    if (from === null) setFrom(i);
    else {
      if (from !== i) act({ type: 'swap', a: from, b: i });
      setFrom(null);
    }
  };

  return (
    <main class="lobby">
      <section class="invite">
        <p>Table code</p>
        <strong class="bigcode">{room.code}</strong>
        <button type="button" class="btn main" onClick={invite}>
          Send the invite link
        </button>
      </section>

      <section class="who">
        <h2>
          {n} {n === 1 ? 'player' : 'players'}
        </h2>
        <ol>
          {t.seats.map((s, i) => (
            <li key={s.id} class={`${teams ? (i % 2 ? 'majith' : 'haldi') : ''} ${from === i ? 'moving' : ''}`}>
              <button type="button" class="person" disabled={!boss} aria-label={boss ? `Move ${s.name}` : s.name} onClick={() => tapSeat(i)}>
                <span class="disc">{initial(s.name)}</span>
                <b>{s.name}</b>
                <small>{[s.id === room.me ? 'You' : s.bot ? 'Bot' : room.online(s.id) ? '' : 'Away', plays[i] ? '' : 'watching'].filter(Boolean).join(', ')}</small>
              </button>
              {boss && s.id !== room.me && (
                <button type="button" class="quiet" aria-label={`Remove ${s.name}`} disabled={busy} onClick={() => act({ type: 'remove', id: s.id })}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ol>
        {boss && (
          <div class="acts">
            <button type="button" class="btn" disabled={busy || n >= MAX_SEATS} onClick={() => act({ type: 'bot' })}>
              Add a bot
            </button>
            {n > 2 && (
              <button type="button" class="btn" disabled={busy} onClick={() => act({ type: 'shuffle' })}>
                Shuffle seats
              </button>
            )}
          </div>
        )}
        {t.wait.length > 0 && <p>Next in line for a seat: {t.wait.map((w) => w.name).join(', ')}</p>}
        {boss && n > 1 && (
          <p class="hint">
            {from !== null
              ? `Now tap who ${t.seats[from] ? t.seats[from].name : 'they'} should swap with.`
              : teams
                ? 'Same colour plays together. Tap two names to swap them.'
                : 'Tap two names to swap seats.'}
          </p>
        )}
      </section>

      <section class="setup">
        {boss ? (
          <Choice label="Game" value={t.game} options={Object.entries(GAMES).map(([id, g]) => [id, g.short || g.name])} onPick={(game) => act({ type: 'game', game })} />
        ) : (
          <h2>{GAMES[t.game].name}</h2>
        )}
        <HouseRules t={t} boss={boss} act={act} />
        <button type="button" class="link" onClick={() => setOpen('rules')}>
          How {GAMES[t.game].name} works
        </button>
      </section>

      <footer class="deal">
        {boss ? (
          <>
            {!ready && (
              <p>
                {n > target ? `${GAMES[t.game].name} takes up to ${target}.` : `Waiting for ${target - n} more. Or fill the empty ${target - n === 1 ? 'seat with a bot' : 'seats with bots'}.`}
              </p>
            )}
            {ready && watchers.length > 0 && <p>The first {target} play. {watchers.length === 1 ? `${watchers[0]} watches` : 'The others watch'} this game and {watchers.length === 1 ? 'plays' : 'play'} the next.</p>}
            {ready ? (
              <button type="button" class="btn main wide" disabled={busy} onClick={() => act({ type: 'start' })}>
                Deal the cards
              </button>
            ) : (
              n < target && (
                <button type="button" class="btn main wide" disabled={busy} onClick={() => act({ type: 'fill' })}>
                  Add {target - n} {target - n === 1 ? 'bot' : 'bots'}
                </button>
              )
            )}
          </>
        ) : room.seat < 0 && t.wait.some((w) => w.id === room.me) ? (
          <p>The table is full, so you're in line. You get the next free seat, and you can watch until then.</p>
        ) : (
          <p>{room.ownerName} deals when everyone's in.</p>
        )}
      </footer>
    </main>
  );
}

function HouseRules({ t, boss, act }) {
  const o = t.opts;
  const top7 = o.top7 !== false;
  const piles = o.piles !== false;
  const n = Math.max(4, t.seats.length);
  const decks = decksFor(n, o);
  const set = (x) => act({ type: 'opts', set: x });
  const row = ({ name, value, options, field, note, fixed }) => (
    <div class="rule" key={name}>
      <span>{name}</span>
      {boss && !fixed ? (
        <Choice label={name} value={value} options={options} onPick={(v) => set({ [field]: v })} />
      ) : (
        <b>{(options.find(([v]) => v === value) || [0, value])[1]}</b>
      )}
      {note && <small>{note}</small>}
    </div>
  );
  if (quota(t))
    return (
      <div class="rules">
        {row({
          name: 'The 7s',
          field: 'top7',
          value: top7,
          options: [[true, '7 of hearts on top'], [false, 'Ace on top']],
          note: top7
            ? 'The 7 of hearts beats everything, then the 7 of spades, then the ace of trump. Both sevens always count as trumps.'
            : 'The ace of trump is the highest card. A 7 is the lowest of its suit.',
        })}
        {t.game === 'sa' &&
          row({
            name: 'Your 15 cards',
            field: 'piles',
            value: piles,
            options: [[true, 'Ten on the table'], [false, 'All in hand']],
            note: piles ? 'Five in hand, and five face up on the table with five face down under them.' : 'Nothing on the table. You hold all fifteen.',
          })}
        <div class="rule">
          <span>Falling short</span>
          <b>The player who's short picks how to settle</b>
          <small>Owe the haath, or let the other player pick a card from their next hand.</small>
        </div>
      </div>
    );
  const each = canDeal(t) ? deckOf(t).length / t.seats.length : 0;
  const out = canDeal(t) ? 52 * decks - deckOf(t).length : 0;
  const dealt = each ? `${each} cards each${out ? `, with ${out} of the 2s left out so it's even` : ''}.` : '';
  const deckRow = row({
    name: 'Decks',
    field: 'decks',
    value: decks,
    options: [[1, 'One deck'], [2, 'Two decks']],
    fixed: n > 6,
    note: `${n > 6 ? '7 and 8 players always use two. ' : ''}${dealt}`,
  });
  if (t.game === 'mk')
    return (
      <div class="rules">
        {deckRow}
        {row({
          name: 'Trump',
          field: 'sir',
          value: o.sir,
          options: [['cut', 'Cut sir'], ['bandh', 'Bandh sir']],
          note:
            o.sir === 'cut'
              ? "No trump at first. When someone can't follow suit, the card they throw sets it."
              : "One player hides a card. Its suit is the trump, but only once someone who can't follow suit asks to see it.",
        })}
      </div>
    );
  return (
    <div class="rules">
      {deckRow}
      {row({
        name: 'The 3 of spades',
        field: 'top3',
        value: o.top3,
        options: [[false, 'Normal 3'], [true, 'Beats everything']],
        note: o.top3 ? 'Always the highest trump, and still worth 30.' : 'Worth 30 points but ranks as an ordinary 3.',
      })}
      {row({ name: 'Lowest bid', field: 'minBid', value: o.minBid, options: [130, 150, 170].map((x) => [x, String(x * decks)]) })}
      {n >= 5 &&
        row({
          name: 'Bheru to call',
          field: 'mates',
          value: matesFor(n, o),
          options: Array.from({ length: maxMates(n) }, (_, i) => [i + 1, String(i + 1)]),
        })}
    </div>
  );
}

// ---------- rules ----------

function Rules({ t }) {
  const o = t.opts;
  if (quota(t)) return <QuotaRules t={t} />;
  const n = Math.max(4, t.seats.length);
  const decks = decksFor(n, o);
  const twins = decks === 2 && <p>With two decks every card has a twin. If both land in the same haath, the later one wins.</p>;
  if (t.game === 'mk')
    return (
      <div class="how">
        <p>
          Two teams, sitting alternately. The team that catches more tens wins the hand: {tensToWin(t)} is enough. If it's level, the team with more haath wins.
        </p>
        <p>Follow the suit that was led if you can. The highest trump takes the haath (હાથ), or the highest card of the suit led if nobody trumped.</p>
        {twins}
        {o.sir === 'cut' ? (
          <p>Cut sir: there is no trump at the start. The first time someone can't follow suit, the card they play sets the trump for the rest of the hand.</p>
        ) : (
          <>
            <p>Bandh sir: the player after the dealer hides one card face down. Its suit is the trump, but it counts only once it's opened.</p>
            <p>When you can't follow suit, you can throw any card, or ask for the trump. If you ask, the card is shown, goes back to its owner, and you have to play a trump if you have one.</p>
          </>
        )}
        <p>Catching every ten is a kot. The losing team keeps dealing. When the dealer's team wins, the deal moves on.</p>
      </div>
    );
  const mates = matesFor(n, o);
  const total = decks * 250;
  return (
    <div class="how">
      <p>
        There are {total} points in the cards. The 3 of spades is 30. Every ace, king, queen, jack and 10 is 10. Every 5 is 5. Each dot on a card and on the ring is five points.
      </p>
      <p>
        Bid how many points your side will take, from {o.minBid * decks} up to {total}. Once you pass, you're out of the bidding. If everyone else passes, the last player has to bid.
      </p>
      <p>
        The highest bidder picks the trump and calls {mates === 1 ? 'a card' : `${mates} cards`} to find their bheru, the partner{mates === 1 ? '' : 's'} for that hand.{' '}
        {decks === 1
          ? `Whoever holds ${mates === 1 ? 'it' : 'one'} is with them, and nobody else knows until the card is played.`
          : `There are two of each card, so they also say whether the 1st or the 2nd one played is with them. If they hold one themselves, it's whoever has the other.`}
      </p>
      <p>The bidder leads. Follow suit if you can, otherwise play anything. The highest trump takes the haath (હાથ), or the highest card of the suit led.</p>
      {twins}
      <p>{o.top3 ? 'At this table the 3 of spades is always the highest trump, whatever the trump suit is.' : 'At this table the 3 of spades ranks as an ordinary 3, so it needs protecting.'}</p>
      <p>Every hand is played to the last card. If the bidder's side reaches the target, each of them scores the bid. If not, everyone else scores it.</p>
    </div>
  );
}

function QuotaRules({ t }) {
  const o = t.opts;
  const three = t.game === 'dt';
  return (
    <div class="how">
      <p>
        {three
          ? 'Three players, everyone for themselves, ten haath to share. The dealer needs 2 of them, the player on their right needs 5, and the third needs 3. The deal moves round, so everyone gets each target in turn.'
          : 'Two players and fifteen haath. The dealer needs 7 of them and the other player needs 8. You take turns dealing.'}
      </p>
      <p>There are 30 cards: the eights and up, and the sevens of hearts and spades.</p>
      <p>
        Everyone gets five cards first. Whoever needs {three ? 5 : 8} picks the trump from those, and leads once the rest are dealt.
        {!three && o.piles !== false && ' You hold five. The other ten lie on the table, five face up with five face down under them. Play the top one and the one below turns over for the next haath.'}
      </p>
      <p>Follow the suit that was led if you can{!three && o.piles !== false ? ', from your hand or from the table' : ''}. The highest trump takes the haath (હાથ), or the highest card of the suit led.</p>
      <p>
        {o.top7 !== false
          ? 'The 7 of hearts beats everything, then comes the 7 of spades, then the ace of trump. Both sevens count as trumps whatever the trump is, so they never have to follow hearts or spades.'
          : 'The ace of trump is the highest card. The sevens are the lowest heart and the lowest spade.'}
      </p>
      <p>
        <b>If you fall short</b>, someone else has your haath. You pick how to settle each one:
      </p>
      <ul>
        <li>
          <b>Owe it.</b> Give a full haath back next hand. If you can't, it carries forward. Debts are simplified: if you owe Meet and Meet owes Raj, you owe Raj.
        </li>
        <li>
          <b>Let them pick a card.</b> They pick one blind from your next hand and look at it. They can keep it and give you one of theirs, or give it back.
        </li>
      </ul>
    </div>
  );
}

render(<App />, document.getElementById('app'));
