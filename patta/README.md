# Patta

Kali Teeri, Mindi Kot, Do Teen Paanch (2-3-5) and Satti Atthi (7-8) online. One person starts a table, sends the link or the four-letter code, and everyone plays from their own phone or laptop. No sign-ups.

**Play:** https://harvinpatel.github.io/Portfolio/patta/

## What it does

- **Tables:** 4 to 8 players for Kali Teeri, 4, 6 or 8 for Mindi Kot, 3 for 2-3-5 and 2 for 7-8. In the first two there is one deck for up to six players, two decks for seven or eight, or two decks at any size if you like, and 2s are left out when the deal would be uneven. Bots fill empty seats. When more people than that want 2-3-5 or 7-8, the first ones in the list play, the rest watch, and whoever sat out goes first in the next game.
- **Points counter:** what each side has in hand and its target, all through the hand. The ring shows the same thing.
- **Your turn:** a beep, a buzz, a turmeric band above your cards and a glow round the screen. After 10, 22 and 36 seconds it calls again, louder. Menu has a switch for the sound.
- **Coming back:** whoever left, refreshed or changed phones gets their own seat back, whatever is on the screen by then.
- **Every hand is played to the last card.** Then the referee lists each player's mistakes and what they cost.
- **Learn it:** a practice hand with a coach, for each game.
- **Past games:** every game is saved on the device you play on. Anyone can email the points from their own mail app. To get every game by email automatically, make a free key at [web3forms.com](https://web3forms.com/) and paste it in under Past games.

## House rules it plays by

| | Default | Can be changed in the lobby |
|---|---|---|
| 3 of spades | Worth 30, ranks as a normal 3 | Or it beats every card |
| Lowest bid | 150 with one deck, 300 with two | 130 or 170 (260 or 340) |
| Bheru called | 1 for 4 or 5 players, 2 for 6 or 7, 3 for 8 | 1 to 3, depending on the table |
| Called card, two decks | First other player to put it down is the bheru | 1st or 2nd one played, chosen card by card when calling |
| Same card twice in a haath | The later one wins | |
| Bid made | Bidder and bheru each score the bid | |
| Bid missed | Everyone else scores the bid | |
| Mindi Kot trump | Cut sir: the first card thrown off suit sets it | Or bandh sir: one player hides it |
| Mindi Kot winner | More tens, then more haath. Every ten is a kot | |
| 2-3-5 and 7-8 cards | 30: the eights and up, with the 7 of hearts and the 7 of spades | |
| Targets | 2-3-5: the dealer needs 2, the next player 5, the third 3. 7-8: the dealer needs 7, the other player 8 | |
| Who picks the trump | Whoever has the biggest target, from their first five cards. They lead too | |
| The 7s | 7 of hearts on top, then 7 of spades, then the ace of trump. Both are always trumps | Or the ace of trump on top, and a 7 the lowest of its suit |
| 7-8 layout | Five cards in hand, five face up on the table, five face down under those | Or all fifteen in hand |

A trick is called a haath on the screen, and a partner a bheru.

### Falling short in 2-3-5 and 7-8

Whoever makes fewer haath than their target picks how to settle each one:

- **Owe it.** They give a full haath back out of a later hand. It is a running total, so making one extra pays one back by itself, and whatever isn't paid carries forward. Debts are kept as simple as they can be: if A owes B and B owes C, then A owes C.
- **Let the other player pick a card.** In the next hand, once the trump is picked, the player who made extra picks one of their cards without seeing it. They look at it, and either keep it and give one of their own, or give it back. Once for every haath settled this way.

Someone two or more short can do some of each.

## How multiplayer works

There is no server. GitHub Pages only hands out the files.

Every device connects to two free public message relays (HiveMQ and EMQX) and sends everything to both, scrambled with the table code. A third relay (shiftr.io) sits on the port every website uses. It stays silent until somebody at the table can't reach the other two, for example on office Wi-Fi. It also keeps a scrambled copy of the lobby until the cards are dealt, so a cousin can get in while everyone else is still in WhatsApp sending the link. One device at a time runs the table: it checks each move, applies it, and sends the whole table back out. The others resend a move until they see it confirmed. If the device running the table goes quiet, the next player's device takes over within about ten seconds, from the same state everyone already has. Between hands, the device with the newest version of the game takes over, and older pages reload themselves in the lobby.

Two things to know:

- It's made for people who trust each other. Every phone holds the whole table, so someone who digs through the browser's developer tools could find other hands.
- A network that blocks all three relays blocks the game. Mobile data gets around that.

The relays are the three addresses at the top of `src/net.js`. Private relays from any of these companies can go there instead.

## Changing it

```
npm install
npm test               # rules, bots, referee and settling up
npm run build          # turns src/ into index.html, app.js and style.css
npm run test:table     # plays real tables in Chrome, with relays and phones failing on purpose
```

Commit the built files too, but not `node_modules`: Pages serves this folder straight from the `main` branch. If the game moves to another address, change `SITE` in `build.mjs` and build again.

| File | What's in it |
|---|---|
| `src/cards.js` | Cards, decks, who takes a trick |
| `src/engine.js` | The rules of all four games, and who sits where |
| `src/quota.js` | Targets, debts and the referee for 2-3-5 and 7-8 |
| `src/review.js` | The referee for Kali Teeri and Mindi Kot |
| `src/bots.js` | How bots bid and play |
| `src/think.js` | How they play 2-3-5 and 7-8: deal the unseen cards out many times and see what works |
| `src/net.js` | Rooms, relays, taking over when someone drops |
| `src/app.jsx` | Home, lobby, menus |
| `src/table.jsx` | The card table |
| `src/tricks.jsx` | What only 2-3-5 and 7-8 have on it: targets, piles, picking and settling |
| `src/results.jsx`, `src/records.js` | Results, past games, email |
| `src/tutorial.jsx` | The practice hands |

Fonts are Shrikhand and Hind Vadodara, both under the Open Font License (`fonts/LICENSE.txt`).
