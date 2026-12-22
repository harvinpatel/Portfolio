// Plays real tables in real browsers: one browser profile per player, all going
// through local relays. Needs Chrome: set CHROME if it isn't in the usual place.
//   npm run test:table            everything
//   npm run test:table -- join    one scenario
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { relay, site, wall } from './local.mjs';

const only = process.argv[2];
const web = await site(8080);
const relays = [await relay(9001), await relay(9002)];
const spare = await relay(9003, 'public');
const walls = [await wall(9101), await wall(9102)];
const via = (two) => [{ url: spare.url, login: 'public', spare: true }, ...two.map((r) => ({ url: r.url }))];
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];

async function person(name, speed = 6, ctx, two = relays) {
  const context = ctx || (await browser.newContext({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true }));
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  await page.addInitScript(([r, s]) => {
    window.PATTA_RELAYS = r;
    window.PATTA_SPEED = s;
  }, [via(two), speed]);
  page.who = name;
  return page;
}
async function start(page, game) {
  await page.goto('http://localhost:8080/');
  await page.fill('.field input', page.who);
  await page.click(`.game:nth-child(${game === 'mk' ? 2 : 1}) .main`);
  await page.waitForSelector('.lobby');
  return (await page.textContent('.bigcode')).trim();
}
async function ready(page, code) {
  await page.goto(`http://localhost:8080/#${code}`);
  await page.fill('.field input', page.who);
}
const join = (page) => page.click('.joinrow .btn');
const state = (page) => page.evaluate(() => (window.pattaRoom && window.pattaRoom.doc ? JSON.parse(JSON.stringify(window.pattaRoom.doc)) : null)).catch(() => null);
const press = (page, text) => page.evaluate((x) => {
  const b = [...document.querySelectorAll('button')].find((q) => q.textContent.trim().startsWith(x) && !q.disabled);
  if (b) b.click();
  return !!b;
}, text);
async function until(what, test, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await test()) return Date.now() - t0;
    await sleep(60);
  }
  throw new Error(`Timed out waiting until ${what}`);
}

// One tap's worth of play, through the same buttons a person uses.
const tapOnce = (page) => page.evaluate(() => {
  const $ = (q) => document.querySelector(q);
  const all = (q) => [...document.querySelectorAll(q)];
  const any = (list) => list[Math.floor(Math.random() * list.length)];
  const box = $('.callbox');
  if (box) {
    if (!$('.suits .on')) return void any(all('.suits button')).click();
    const go = box.querySelector('.wide');
    const flip = all('.pair button').filter((x) => !x.classList.contains('on'));
    if (!go.disabled && flip.length && Math.random() < 0.5) return void any(flip).click(); // 1st or 2nd one played
    if (!go.disabled) return void go.click();
    const free = all('.ranks button').filter((x) => !x.disabled && !x.classList.contains('on'));
    if (!free.length || Math.random() < 0.2) return void any(all('.tabs button')).click();
    return void any(free).click();
  }
  const bidding = $('.bidding');
  if (bidding) {
    const b = [...bidding.querySelectorAll('.acts > .btn')];
    return void (b[0].disabled || Math.random() < 0.35 ? b[1] : b[0]).click();
  }
  const main = $('.prompt .btn.main');
  if (main) return void (main.disabled || main.click());
  const ask = all('.prompt .btn').find((x) => x.textContent.includes('Ask for trump'));
  if (ask && Math.random() < 0.5) return void ask.click();
  const live = all('.hand .live');
  if (live.length) any(live).click();
}).catch(() => {});

// Everyone keeps playing until `stop` is true.
async function playOn(pages, stop, ms = 240000) {
  const t0 = Date.now();
  let done = false;
  await Promise.all(pages.map(async (p) => {
    while (!done) {
      if (Date.now() - t0 > ms) throw new Error(`${p.who} got stuck: ${JSON.stringify(await p.evaluate(() => (document.querySelector('.prompt') || document.body).textContent.slice(0, 160)).catch(() => 'closed'))}`);
      if (await stop()) { done = true; return; }
      await tapOnce(p);
      await sleep(90 + Math.random() * 60);
    }
  }));
}
const handDone = (page) => async () => {
  const d = await state(page);
  return !!d && !!d.s.hand && d.s.hand.phase === 'done';
};
async function agree(pages) {
  await until('everyone has the same table', async () => {
    const all = await Promise.all(pages.map(state));
    return all.every((d) => d && d.e === all[0].e && d.v === all[0].v);
  });
  const all = await Promise.all(pages.map(state));
  for (const d of all) assert.deepEqual(d.s, all[0].s);
  assert.equal((await Promise.all(pages.map((p) => p.evaluate(() => window.pattaRoom.hosting)))).filter(Boolean).length, 1, 'exactly one device runs the table');
  return all[0];
}
const close = (pages) => Promise.all([...new Set(pages.map((p) => p.context()))].map((c) => c.close()));

const scenarios = {
  // The bug that sank the old Kachuful site: people joining together overwrote each other.
  async join() {
    for (let round = 1; round <= 5; round++) {
      const host = await person('Host');
      const code = await start(host, 'kt');
      const others = await Promise.all(Array.from({ length: 7 }, (_, i) => person('Cousin' + i)));
      await Promise.all(others.map((p) => ready(p, code)));
      await Promise.all(others.map(join)); // all seven in the same instant
      const ms = await until('all eight are seated everywhere', async () => (await Promise.all([host, ...others].map(state))).every((d) => d && d.s.seats.length === 8));
      const d = await agree([host, ...others]);
      assert.equal(new Set(d.s.seats.map((s) => s.name)).size, 8);
      console.log(`   round ${round}: 7 people joined at once, all seated on every phone in ${ms} ms`);
      await close([host, ...others]);
    }
  },

  async eight() {
    const host = await person('Harvin');
    const code = await start(host, 'kt');
    const others = await Promise.all(['Meet', 'Raj', 'Kinjal', 'Dev', 'Nisha', 'Jay', 'Pooja'].map((n) => person(n)));
    await Promise.all(others.map((p) => ready(p, code)));
    await Promise.all(others.map(join));
    await until('eight seated', async () => ((await state(host)) || { s: { seats: [] } }).s.seats.length === 8);
    await press(host, 'Deal the cards');
    const all = [host, ...others];
    await playOn(all, handDone(host));
    const d = await agree(all);
    assert.equal(d.s.hand.past.length, 13);
    assert.equal(d.s.hand.pts.reduce((a, b) => a + b, 0), 500);
    const { calls, second, found, bid, past } = d.s.hand;
    for (const f of calls) {
      const down = past.flatMap((k) => k.p).filter(([s, c]) => c.startsWith(f) && s !== bid.by);
      assert.equal(found[f], down[second.includes(f) ? 1 : 0][0]);
    }
    console.log(`   called ${calls.map((f) => `${second.includes(f) ? '2nd' : '1st'} ${f}`).join(', ')}, and the right people were bheru`);
    const seen = await Promise.all(all.map((p) => p.textContent('.scores tbody')));
    console.log(`   eight people, two decks, 104 cards played, 500 points, ${d.s.hand.result.made ? 'bid made' : 'bid missed'}, ${d.s.hand.review.length} mistakes found`);
    assert.ok(seen.every((x) => x.includes(String(d.s.hand.result.amt))));
    // two people press "deal" at the same moment: one new hand, not two
    await Promise.all([press(others[0], 'Deal the next hand'), press(others[3], 'Deal the next hand')]);
    await until('hand two is dealt', async () => ((await state(host)).s.hand || {}).no === 2);
    await sleep(1500);
    assert.equal((await agree(all)).s.hand.no, 2);
    await close(all);
  },

  async relays() {
    const host = await person('Harvin');
    const code = await start(host, 'mk');
    const others = await Promise.all(['Meet', 'Raj', 'Kinjal'].map((n) => person(n)));
    for (const p of others) { await ready(p, code); await join(p); }
    await until('four seated', async () => ((await state(host)) || { s: { seats: [] } }).s.seats.length === 4);
    await press(host, 'Deal the cards');
    const all = [host, ...others];
    const tricks = (n) => async () => { const d = await state(others[0]); return d.s.hand && (d.s.hand.past.length >= n || d.s.hand.phase === 'done'); };
    await playOn(all, tricks(3));
    await relays[0].down();
    console.log('   first relay down after 3 tricks');
    await playOn(all, tricks(6));
    await relays[0].up();
    await until('first relay is back', async () => (await Promise.all(all.map((p) => p.evaluate(() => window.pattaRoom.relays.every((r) => r.ready))))).every(Boolean), 30000);
    await relays[1].down();
    console.log('   first relay back, second relay down after 6 tricks');
    await playOn(all, handDone(host));
    await relays[1].up();
    const d = await agree(all);
    assert.equal(d.s.hand.past.length, 13);
    console.log('   hand finished, all four phones agree');
    await close(all);
  },

  // One cousin is on office Wi-Fi that swallows the usual relays.
  async office() {
    const seated = async (page, n) => { const d = await state(page); return !!d && d.s.seats.length === n; };
    const quiet = async (what) => {
      await sleep(21000);
      const n = spare.carried();
      await sleep(7000);
      assert.equal(spare.carried(), n, `the spare is silent ${what}`);
      console.log(`   the spare is silent ${what}`);
    };
    const host = await person('Harvin');
    const code = await start(host, 'kt');
    const others = await Promise.all(['Meet', 'Raj'].map((n) => person(n)));
    for (const p of others) { await ready(p, code); await join(p); }
    await until('three seated', () => seated(host, 3));
    await quiet('while nobody needs it');

    const office = await person('Office', 6, null, walls);
    await ready(office, code);
    let t0 = Date.now();
    await join(office);
    await until('the blocked phone is seated everywhere', async () => (await Promise.all([host, ...others, office].map((p) => seated(p, 4)))).every(Boolean));
    console.log(`   blocked phone seated on every screen in ${Date.now() - t0} ms`);
    const all = [host, ...others, office];
    await press(host, 'Deal the cards');
    const tricks = (n) => async () => { const d = await state(others[0]); return d.s.hand && (d.s.hand.past.length >= n || d.s.hand.phase === 'done'); };
    await playOn(all, tricks(3));
    await office.reload();
    await until('the blocked phone is back after a refresh', async () => { const d = await state(office); return d && d.s.phase === 'play' && (await office.evaluate(() => window.pattaRoom.linked)); });
    await playOn(all, tricks(5));

    await host.evaluate(() => { const r = window.pattaRoom; clearInterval(r.timer); clearTimeout(r.auto); r.goodbye = () => {}; r.relays.forEach((x) => { x.dead = true; x.shut(); clearTimeout(x.timer); }); });
    const rest = [...others, office];
    const ms = await until('someone else runs the table', async () => (await Promise.all(rest.map((p) => p.evaluate(() => window.pattaRoom.hosting)))).some(Boolean));
    console.log(`   host vanished: another phone took over in ${(ms / 1000).toFixed(1)} s`);
    await playOn(rest, async () => { await press(others[1], 'Let a bot play for them'); return handDone(others[0])(); });
    const d = await agree(rest);
    assert.equal(d.s.hand.past.length, 13);
    assert.equal(d.s.hand.pts.reduce((a, b) => a + b, 0), 250);
    console.log('   hand finished with 250 points, all phones agree');
    await close([office, host]);
    await quiet('again after the blocked phone leaves');
    await close(others);
  },

  // The blocked person opens the table and everybody else comes to them.
  async officehost() {
    const office = await person('Office', 6, null, walls);
    const code = await start(office, 'mk');
    const others = await Promise.all(['Meet', 'Raj', 'Kinjal'].map((n) => person(n)));
    await Promise.all(others.map((p) => ready(p, code)));
    const t0 = Date.now();
    await Promise.all(others.map(join));
    await until('four seated', async () => (await Promise.all([office, ...others].map(state))).every((d) => d && d.s.seats.length === 4));
    console.log(`   three joined a table run from a blocked phone in ${Date.now() - t0} ms`);
    const all = [office, ...others];
    await press(office, 'Deal the cards');
    await playOn(all, handDone(others[0]));
    const d = await agree(all);
    assert.equal(d.s.hand.past.length, 13);
    assert.equal(d.host, d.owner, 'the blocked phone ran the table throughout');
    console.log('   hand finished, all four phones agree');
    await close(all);
  },

  // Both usual relays fail at once: everyone moves to the spare without stopping.
  async nomain() {
    const host = await person('Harvin');
    const code = await start(host, 'kt');
    const others = await Promise.all(['Meet', 'Raj', 'Kinjal'].map((n) => person(n)));
    for (const p of others) { await ready(p, code); await join(p); }
    await until('four seated', async () => ((await state(host)) || { s: { seats: [] } }).s.seats.length === 4);
    await press(host, 'Deal the cards');
    const all = [host, ...others];
    const tricks = (n) => async () => { const d = await state(others[0]); return d.s.hand && (d.s.hand.past.length >= n || d.s.hand.phase === 'done'); };
    await playOn(all, tricks(3));
    await Promise.all(relays.map((r) => r.down()));
    const t0 = Date.now();
    await playOn(all, tricks(5));
    console.log(`   both usual relays failed: two more tricks played within ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    await playOn(all, tricks(8));
    await Promise.all(relays.map((r) => r.up()));
    await playOn(all, handDone(host));
    const d = await agree(all);
    assert.equal(d.s.hand.past.length, 13);
    assert.equal(d.s.hand.pts.reduce((a, b) => a + b, 0), 250);
    console.log(`   relays back, hand finished, all four phones agree, the table changed hands ${d.e - 1} times`);
    await close(all);
  },

  async dropout() {
    const host = await person('Harvin');
    const code = await start(host, 'kt');
    const others = await Promise.all(['Meet', 'Raj', 'Kinjal'].map((n) => person(n)));
    for (const p of others) { await ready(p, code); await join(p); }
    await until('four seated', async () => ((await state(host)) || { s: { seats: [] } }).s.seats.length === 4);
    await press(host, 'Deal the cards');
    const all = [host, ...others];
    const tricks = (n) => async () => { const d = await state(others[0]); return d.s.hand && (d.s.hand.past.length >= n || d.s.hand.phase === 'done'); };
    await playOn(all, tricks(2));

    // 1. the person running the table loses signal without warning
    await host.evaluate(() => { const r = window.pattaRoom; clearInterval(r.timer); clearTimeout(r.auto); r.goodbye = () => {}; r.relays.forEach((x) => { x.dead = true; x.shut(); clearTimeout(x.timer); }); });
    let ms = await until('someone else runs the table', async () => (await Promise.all(others.map((p) => p.evaluate(() => window.pattaRoom.hosting)))).some(Boolean), 20000);
    console.log(`   host vanished: another phone took over in ${(ms / 1000).toFixed(1)} s`);

    // 2. the others put a bot in the empty chair and carry on
    await playOn(others, async () => { await press(others[1], 'Let a bot play for them'); return tricks(5)(); });
    assert.ok((await agree(others)).s.seats[0].auto);

    // 3. they come back on the same phone and get their chair back
    const back = await person('Harvin', 6, host.context());
    await host.close();
    await back.goto(`http://localhost:8080/#${code}`);
    await back.fill('.field input', 'Harvin');
    await join(back);
    ms = await until('Harvin has his seat back', async () => { const d = await state(back); return d && d.s.seats[0].name === 'Harvin' && !d.s.seats[0].bot && !d.s.seats[0].auto; });
    console.log(`   back in the same seat ${(ms / 1000).toFixed(1)} s after rejoining`);
    const now = [back, ...others];
    await playOn(now, tricks(8));

    // 4. everybody refreshes the page, one after another, mid-hand
    for (const p of now) { await p.reload(); await until(`${p.who} is back after a refresh`, async () => { const d = await state(p); return d && d.s.phase === 'play'; }); }
    console.log('   all four refreshed mid-hand');
    await playOn(now, handDone(others[0]));
    const d = await agree(now);
    assert.equal(d.s.hand.past.length, 13);
    assert.equal(d.s.hand.pts.reduce((a, b) => a + b, 0), 250);
    console.log('   hand finished with 250 points accounted for, all four phones agree');

    // 5. the host closes the tab on purpose: no waiting around
    const boss = (await Promise.all(now.map(async (p) => [p, await p.evaluate(() => window.pattaRoom.hosting)]))).find(([, x]) => x)[0];
    await boss.close();
    const left = now.filter((p) => p !== boss);
    ms = await until('the table moves on after a closed tab', async () => (await Promise.all(left.map((p) => p.evaluate(() => window.pattaRoom.hosting)))).some(Boolean));
    console.log(`   host closed the tab: handed over in ${(ms / 1000).toFixed(1)} s`);
    await close(left);
  },

  async sleepers() {
    const host = await person('Harvin');
    const code = await start(host, 'kt');
    const others = await Promise.all(['Meet', 'Raj', 'Kinjal'].map((n) => person(n)));
    for (const p of others) { await ready(p, code); await join(p); }
    await until('four seated', async () => ((await state(host)) || { s: { seats: [] } }).s.seats.length === 4);
    const all = [host, ...others];
    const hide = (p, x) => p.evaluate((h) => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, x);
    await press(host, 'Deal the cards');
    let changes = 0;
    let going = true;
    // phones lock and unlock at random the whole way through
    const chaos = (async () => {
      while (going) {
        const p = all[Math.floor(Math.random() * all.length)];
        await hide(p, true).catch(() => {});
        await sleep(300 + Math.random() * 900);
        await hide(p, false).catch(() => {});
        changes++;
        await sleep(200);
      }
    })();
    await playOn(all, handDone(others[1]));
    going = false;
    await chaos;
    for (const p of all) await hide(p, false);
    const d = await agree(all);
    assert.equal(d.s.hand.pts.reduce((a, b) => a + b, 0), 250);
    console.log(`   phones locked and unlocked ${changes} times, the table changed hands ${d.e - 1} times, hand finished cleanly`);
    await close(all);
  },

  // Both practice hands, start to finish, doing what the coach says.
  async practice() {
    for (const [n, name] of [[1, 'Kali Teeri'], [2, 'Mindi Kot']]) {
      const p = await person('Learner');
      await p.goto('http://localhost:8080/');
      await p.click(`.game:nth-child(${n}) .btn:nth-child(2)`);
      await p.waitForSelector('.coach');
      const t0 = Date.now();
      let steps = 0;
      while (await p.locator('.coach').count()) {
        if (Date.now() - t0 > 90000) throw new Error(`stuck at: ${await p.textContent('.coach p')}`);
        if (await p.locator('.coach .btn').count()) {
          await p.click('.coach .btn');
          steps++;
        } else if (await p.locator('.hand .hint').count()) {
          await p.click('.hand .hint');
          await p.click('.prompt .main');
          steps++;
        } else if (await p.locator('.bidding').count()) {
          await p.click('.bidding .main');
          steps++;
        } else if (await p.locator('.callbox').count()) {
          await p.click('.suits button:nth-child(3)'); // clubs, and the ace of spades
          await p.click('.tabs button:nth-child(1)');
          await p.click('.ranks button:nth-child(1)');
          await p.click('.callbox .wide');
          steps++;
        }
        await sleep(120);
      }
      await p.waitForSelector('.home, .game');
      console.log(`   ${name}: ${steps} steps, finished in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
      await close([p]);
    }
  },

  // The points leave by email, against a stand-in that answers the way Web3Forms does.
  async email() {
    const key = '1a2b3c4d-1a2b-4a2b-8a2b-1a2b3c4d5e6f';
    const posts = [];
    let up = true;
    const host = await person('Harvin');
    await host.context().route('https://api.web3forms.com/**', (r) => {
      if (!up) return r.abort();
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
      const x = r.request().postDataJSON();
      if (x.access_key !== key) return r.fulfill({ status: 400, headers, json: { success: false, data: x, message: 'Invalid Form ID/Access Key! Please double check for extra space!' } });
      posts.push(x);
      return r.fulfill({ status: 200, headers, json: { success: true, body: { data: x, message: 'Email sent successfully!' } } });
    });
    await host.goto('http://localhost:8080/');
    await press(host, 'Past games');
    await press(host, 'Email me every game');
    const box = 'form.auto input';
    await host.fill(box, 'my key');
    await press(host, 'Turn on');
    await host.waitForSelector("text=That isn't a whole key");
    await host.fill(box, key.replace('1a', '9f'));
    await press(host, 'Turn on');
    await host.waitForSelector("text=Web3Forms doesn't know this key");
    await host.fill(box, ` Your Access Key: ${key.toUpperCase()} `);
    await press(host, 'Turn on');
    await host.waitForSelector('text=A test is on its way');
    assert.equal(posts.length, 1);
    console.log('   half a key, a wrong key and a right key each get the right answer');
    if (process.env.SHOTS) await host.screenshot({ path: `${process.env.SHOTS}/mail-on.png` });
    await press(host, 'Back');

    const game = async (page) => {
      const code = await start(page, 'kt');
      const meet = await person('Meet');
      await ready(meet, code);
      await join(meet);
      await until('two seated', async () => ((await state(page)) || { s: { seats: [] } }).s.seats.length === 2);
      await press(page, 'Add 2 bots');
      await until('four seated', async () => (await state(page)).s.seats.length === 4);
      await press(page, 'Deal the cards');
      await playOn([page, meet], handDone(page));
      await press(page, 'End the game');
      await page.click('text=Tap again to end');
      await until('the game is over', async () => (await state(meet)).s.phase === 'over');
      return meet;
    };
    let meet = await game(host);
    await host.waitForSelector('text=These points were emailed to you');
    await sleep(1500);
    assert.equal(posts.length, 2, 'one email for one game');
    const sent = posts[1];
    assert.match(sent.subject, /^Patta: .+ \(Kali Teeri, /);
    assert.match(sent.Game, /^Kali Teeri, 4 players, one deck, 1 hand$/);
    assert.ok(Object.keys(sent).some((k) => /^\d Harvin$/.test(k)) && Object.keys(sent).some((k) => /^\d Meet$/.test(k)) && sent['Hand 1']);
    console.log(`   sent by itself: "${sent.subject}"`);
    const link = await meet.getAttribute('a[href^="mailto:"]', 'href');
    const words = decodeURIComponent(link);
    assert.ok(link.length < 2000 && words.includes('Harvin') && words.includes('Hand 1: '));
    assert.equal(await meet.locator('text=These points were emailed').count(), 0);
    console.log('   everyone else can send it from their own mail app');
    if (process.env.SHOTS) for (const p of [host, meet]) await p.screenshot({ path: `${process.env.SHOTS}/over-${p.who}.png`, fullPage: true });
    await close([meet]);

    up = false;
    await press(host, 'Back to the lobby');
    await press(host, 'Leave');
    await sleep(300);
    await host.evaluate(() => [...document.querySelectorAll('.sheet button, dialog button')].find((b) => b.textContent.trim() === 'Leave').click());
    meet = await game(host);
    await host.waitForSelector("text=The email didn't go through");
    await close([meet]);
    up = true;
    await host.reload();
    await until('the missed email went out on the next visit', () => posts.length === 3);
    await sleep(1500);
    await host.reload();
    await sleep(1500);
    assert.equal(posts.length, 3, 'and only once');
    console.log('   no signal at the end of a game: it went out on the next visit, once');
    await close([host]);
  },

  async late() {
    const host = await person('Harvin');
    const code = await start(host, 'mk');
    await press(host, 'Add 3 bots');
    await until('bots', async () => (await state(host)).s.seats.length === 4);
    await press(host, 'Deal the cards');
    await until('dealt', async () => (await state(host)).s.phase === 'play');
    const p = await person('Late');
    await ready(p, code);
    await join(p);
    await until('watching', async () => { const d = await state(p); return d && d.s.wait.length === 1; });
    await p.waitForSelector('.prompt .btn');
    await p.click('.prompt .btn');
    await until('seated', async () => (await state(host)).s.seats.some((s) => s.name === 'Late' && !s.bot));
    console.log('   joined mid-hand and took over a bot');
    const wrong = await person('Wrong');
    await ready(wrong, code === 'BBBB' ? 'CCCC' : 'BBBB');
    await join(wrong);
    await wrong.waitForSelector('text=No table open at', { timeout: 15000 });
    console.log('   wrong code says so');
    await close([host, p, wrong]);
  },
};

let failed = 0;
for (const [name, run] of Object.entries(scenarios)) {
  if (only && only !== name) continue;
  const t0 = Date.now();
  console.log(name);
  try {
    await run();
    console.log(`   ok, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  } catch (err) {
    failed++;
    console.log(`   FAILED: ${err.message.split('\n').slice(0, 6).join('\n   ')}`);
    await Promise.all(browser.contexts().map((c) => c.close()));
  }
}
if (problems.length) console.log('page errors:', [...new Set(problems)]);
await browser.close();
web.close();
process.exit(failed || problems.length ? 1 : 0);
