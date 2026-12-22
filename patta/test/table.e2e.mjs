// Plays real tables in real browsers: one browser profile per player, all going
// through local relays. Needs Chrome: set CHROME if it isn't in the usual place.
//   npm run test:table            everything
//   npm run test:table -- join    one scenario
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { relay, site, wall } from './local.mjs';

const only = process.argv[2];
const web = await site(8080);
const relays = [await relay(9001), await relay(9002)];
const spare = await relay(9003, 'public');
const walls = [await wall(9101), await wall(9102)];
const via = (two) => [{ url: spare.url, login: 'public', spare: true }, ...two.map((r) => ({ url: r.url }))];
const chrome = { executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] };
const browser = await chromium.launch(chrome);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];

async function person(name, speed = 6, ctx, two = relays, build) {
  const context = ctx || (await browser.newContext({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true }));
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  await page.addInitScript(([r, s, b]) => {
    window.PATTA_RELAYS = r;
    window.PATTA_SPEED = s;
    if (b) window.PATTA_BUILD = b;
  }, [via(two), speed, build]);
  page.who = name;
  return page;
}
// Somebody whose phone can really be locked: a browser of their own, whose pages are
// stopped dead by the operating system and later carry on as if no time had passed.
async function lockable(name, speed) {
  const server = await chromium.launchServer(chrome);
  const own = await chromium.connect(server.wsEndpoint());
  const page = await person(name, speed, await own.newContext({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true }));
  const hidden = (x) => page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { value: h, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, x);
  let pids = [];
  page.lock = async () => {
    await hidden(true);
    await sleep(200);
    const all = execSync('ps -eo pid=,ppid=,args=').toString().trim().split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/).slice(1));
    const under = (id) => all.filter((r) => r[1] === String(id)).flatMap((r) => [r, ...under(r[0])]);
    pids = under(server.process().pid).filter((r) => r[2].includes('--type=renderer')).map((r) => +r[0]);
    pids.forEach((x) => process.kill(x, 'SIGSTOP'));
  };
  page.unlock = async () => {
    const seen = page.evaluate(() => { window.seen = document.body.innerText; }); // the very first thing on the screen
    pids.forEach((x) => process.kill(x, 'SIGCONT'));
    await seen;
    await hidden(false);
  };
  page.quit = () => own.close().then(() => server.close());
  return page;
}
// Everything the screen says from now on, for as long as `ms`.
const watch = (page, ms) => page.evaluate((x) => new Promise((done) => {
  const all = new Set([window.seen || '']);
  const t0 = Date.now();
  const look = () => {
    all.add(document.body.innerText);
    if (Date.now() - t0 < x) setTimeout(look, 30);
    else done([...all].join('\n'));
  };
  look();
}), ms);
const screen = (width, height) => browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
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
const leave = async (page) => {
  await press(page, 'Leave');
  await page.click('.sheet .btn.main');
};
// The phone dies: no goodbye, nothing more from it.
const vanish = (page) => page.evaluate(() => {
  const r = window.pattaRoom;
  clearInterval(r.timer);
  clearTimeout(r.auto);
  r.goodbye = () => {};
  r.relays.forEach((x) => { x.dead = true; x.shut(); clearTimeout(x.timer); });
});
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

    await vanish(host);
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
    await vanish(host);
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

  // More cousins than chairs, and names nobody planned for.
  async crowd() {
    const names = ['Harvin', '🔥Raj🔥', 'હાર્વિન', 'Meet', 'Meet', '<b>Dev</b>', 'Popat', 'Jay'];
    const all = [];
    let code;
    for (const n of names) {
      const p = await person(n);
      all.push(p);
      if (all.length === 1) code = await start(p, 'kt');
      else { await ready(p, code); await join(p); }
      await until(`${n} is seated`, async () => { const d = await state(all[0]); return d && d.s.seats.length === all.length; });
    }
    const shown = await all[0].evaluate(() => [...document.querySelectorAll('.person')].map((x) => [x.querySelector('.disc').textContent, x.querySelector('b').textContent]));
    assert.deepEqual(shown.map((x) => x[1]), ['Harvin', '🔥Raj🔥', 'હાર્વિન', 'Meet', 'Meet 2', '<b>Dev</b>', 'Popat', 'Jay']);
    assert.ok(shown.every(([x]) => !/[\ud800-\udbff](?![\udc00-\udfff])/.test(x)), 'no broken letters');
    console.log(`   eight names: ${shown.map((x) => x.join(' ')).join(', ')}`);

    const [ninth, tenth] = await Promise.all([person('Ninth'), person('Tenth')]);
    for (const p of [ninth, tenth]) { await ready(p, code); await join(p); await p.waitForSelector("text=you're in line"); }
    await sleep(6000);
    assert.equal(await ninth.locator('.toast').count(), 0, 'told once, calmly');
    await tenth.close();
    await until('the tenth is out of the line', async () => (await state(all[0])).s.wait.length === 1);
    await leave(all[3]);
    await until('the ninth has the free seat', async () => { const d = await state(ninth); return d.s.seats.length === 8 && d.s.seats.some((s) => s.name === 'Ninth') && !d.s.wait.length; });
    console.log('   the ninth person waited in line and got the first free seat');
    all[3] = ninth;
    await press(all[0], 'Deal the cards');
    await playOn(all, handDone(all[1]));
    assert.equal((await agree(all)).s.hand.pts.reduce((a, b) => a + b, 0), 500);
    console.log('   and the eight of them finished a hand');
    await Promise.all(browser.contexts().map((c) => c.close()));
  },

  // Harvin makes a table, sends the link and stays in WhatsApp, so his phone has put the
  // page to sleep. Two cousins tap the link at the same moment.
  async whatsapp() {
    const host = await lockable('Harvin');
    const code = await start(host, 'kt');
    await until('a copy of the lobby is pinned', () => spare.pinned() === 1);
    await host.lock();
    const two = await Promise.all([person('Meet'), person('Raj')]);
    await Promise.all(two.map((p) => ready(p, code)));
    const t0 = Date.now();
    await Promise.all(two.map(join));
    await Promise.all(two.map((p) => until('they see the lobby', () => p.evaluate(() => {
      if (!window.pattaRoom || !window.pattaRoom.doc) return false;
      window.pattaRoom.patience = 4000; // the worst case: both lose patience at the same instant
      return true;
    }))));
    console.log(`   the lobby was there after ${((Date.now() - t0) / 1000).toFixed(1)} s with nobody awake`);
    await until('both have a seat', async () => (await Promise.all(two.map(state))).every((d) => d && d.s.seats.length === 3 && d.s.seats.filter((s) => ['Meet', 'Raj'].includes(s.name)).length === 2));
    console.log(`   both seated after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    for (const p of two) assert.ok(!(await p.textContent('body')).includes("You're off this table"));

    await host.unlock();
    const ms = await until('Harvin sees them both', async () => { const d = await state(host); return d && d.s.seats.map((s) => s.name).sort().join() === 'Harvin,Meet,Raj'; });
    console.log(`   Harvin came back and saw them ${(ms / 1000).toFixed(1)} s later`);
    await until('it is still his table', () => press(host, 'Add 1 bot'));
    await until('four seated', async () => (await state(two[0])).s.seats.length === 4);
    await until('dealt', async () => { await press(host, 'Deal the cards'); return (await state(host)).s.phase === 'play'; });
    await until('the copy is taken down', () => spare.pinned() === 0);
    await playOn([host, ...two], handDone(two[0]));
    await agree([host, ...two]);
    console.log('   and they finished a hand');

    // everyone goes home
    await press(host, 'Leave');
    await host.click('.sheet .btn.main');
    await close(two);
    await host.quit();

    // a table that was closed on purpose is gone, and says so
    const solo = await person('Solo');
    const old = await start(solo, 'kt');
    await until('pinned', () => spare.pinned() === 1);
    await leave(solo);
    await until('taken down', () => spare.pinned() === 0);
    const late = await person('Late');
    await ready(late, old);
    await join(late);
    await late.waitForSelector(`text=Nobody is at table ${old}`, { timeout: 15000 });
    console.log('   a closed table says nobody is there');
    await close([solo, late]);
  },

  // A phone is locked for a while and its lines drop. Another one refreshes the page.
  async unlock() {
    const host = await person('Harvin', 1);
    const code = await start(host, 'kt');
    const meet = await lockable('Meet', 1);
    const others = [meet, await person('Raj', 1), await person('Kinjal', 1)];
    for (const p of others) { await ready(p, code); await join(p); }
    await until('four seated', async () => (await state(host)).s.seats.length === 4);
    await press(host, 'Deal the cards');
    await until('dealt', async () => (await state(others[2])).s.phase === 'play');
    const raj = others[1];
    const seen = watch(host, 6000);
    await raj.reload({ waitUntil: 'commit' });
    await raj.waitForSelector('.play');
    assert.ok(!(await watch(raj, 4000)).includes('Away'), 'after a refresh nobody looks away');
    await seen;
    assert.ok(!(await host.textContent('.felt')).includes('Away'), 'and the others see them back');
    console.log('   refreshed: no false "Away" on either side');

    await meet.lock();
    await sleep(8000);
    for (const r of relays) { await r.down(); await r.up(); }
    await sleep(8000);
    assert.ok((await host.textContent('.felt')).includes('Away'), 'a locked phone does show as away');
    await meet.unlock();
    const text = await watch(meet, 5000);
    assert.ok(!text.includes("Can't connect"), 'no false alarm about the network');
    assert.ok(!text.includes('Away'), 'nobody else looks away');
    assert.ok(await meet.evaluate(() => window.pattaRoom.linked));
    await until('the others see Meet again', async () => !(await host.textContent('.felt')).includes('Away'));
    console.log('   locked for 16 s with the lines cut: it said "Reconnecting" and nothing scary');
    await meet.quit();
    await close([host, raj, others[2]]);
  },

  // The odd ways people get to a table, and two of them tapping the same button.
  async links() {
    const host = await person('Harvin');
    const code = await start(host, 'kt');
    const p = await person('Meet');
    await p.goto('http://localhost:8080/');
    await p.fill('.field input', '   ');
    await p.fill('.code', code);
    await join(p);
    await p.waitForSelector('text=Add your name');
    await p.fill('.field input', 'Meet');
    await p.fill('.code', `Kali Teeri? Join table ${code} https://harvinpatel.github.io/Portfolio/patta/#${code.toLowerCase()}`);
    assert.equal(await p.inputValue('.code'), code);
    await join(p);
    await until('in from a pasted message', async () => (await state(host)).s.seats.length === 2);

    const other = await person('Raj');
    const second = await start(other, 'mk');
    await Promise.all([p.waitForEvent('load'), p.evaluate((c) => { location.hash = c; }, second).catch(() => {})]);
    await until('the new invite is on the screen', () => p.evaluate((c) => (document.querySelector('.code') || {}).value === c, second));
    await join(p);
    await until('at the second table', async () => (await state(other)).s.seats.length === 2);
    console.log('   blank name, pasted message, second invite in the same tab');

    await press(other, 'Add 2 bots');
    await until('four', async () => (await state(other)).s.seats.length === 4);
    await until('dealt', async () => { await press(other, 'Deal the cards'); return (await state(other)).s.phase === 'play'; });
    await other.evaluate(() => { const r = window.pattaRoom; r.act({ type: 'start' }); r.act({ type: 'lobby' }); r.act({ type: 'again' }); });
    await sleep(300);
    assert.equal(await other.locator('.toast').count(), 0, 'late taps are quiet');
    await close([host, p, other]);
  },

  // The phone is on the table with the screen lit, but nobody is playing on it.
  async idle() {
    const host = await person('Harvin');
    const code = await start(host, 'kt');
    const lazy = await person('Sleepy');
    await ready(lazy, code);
    await join(lazy);
    await until('two seated', async () => (await state(host)).s.seats.length === 2);
    await press(host, 'Add 2 bots');
    await until('four seated', async () => (await state(host)).s.seats.length === 4);
    await press(host, 'Deal the cards');
    await playOn([host], async () => { const h = (await state(host)).s.hand; return h && h.turn === 1; });
    assert.equal(await host.locator('.prompt >> text=Let a bot play for them').count(), 0, 'not straight away');
    await host.waitForSelector('text=Let a bot play for them', { timeout: 15000 });
    await press(host, 'Let a bot play for them');
    await lazy.waitForSelector('text=A bot is playing for you');
    await playOn([host], async () => { const h = (await state(host)).s.hand; return h.past.length >= 3 || h.phase === 'done'; });
    assert.equal((await state(host)).s.seats[1].auto, 'idle', 'the bot stays until they are back');
    await press(lazy, "I'm back");
    await until('they have their seat back', async () => !(await state(host)).s.seats[1].auto);
    await playOn([host, lazy], handDone(host));
    await agree([host, lazy]);
    console.log('   a bot covered for an idle player, who then came back and finished the hand');
    await close([host, lazy]);
  },

  // Somebody still has last month's page open.
  async versions() {
    const host = await person('Old', 6, null, relays, 1);
    let loads = 0;
    host.on('load', () => loads++);
    const code = await start(host, 'kt');
    loads = 0;
    const others = await Promise.all(['Meet', 'Raj', 'Kinjal'].map((n) => person(n, 6, null, relays, 2)));
    await Promise.all(others.map((p) => ready(p, code)));
    await Promise.all(others.map(join));
    const newRuns = async () => (await Promise.all(others.map((p) => p.evaluate(() => window.pattaRoom.hosting)))).filter(Boolean).length === 1;
    await until('a phone with the new version runs the table', newRuns);
    await until('the old page has reloaded and is back in its seat', async () => { const d = await state(host); return loads === 1 && d && d.s.seats.length === 4 && (await host.evaluate(() => window.pattaRoom.linked)); });
    await sleep(6000);
    assert.equal(loads, 1, 'reloads once, not for ever');
    assert.ok(await newRuns());
    const all = [host, ...others];
    await press(others[0], 'Deal the cards') || await press(host, 'Deal the cards');
    await until('dealt', async () => (await state(host)).s.phase === 'play' || press(host, 'Deal the cards').then(() => false));
    await playOn(all, handDone(host));
    await agree(all);
    console.log('   the newest version took over the table, the old page reloaded once, and they finished a hand');
    await close(all);
  },

  // The bidder refreshes or drops out while choosing, and the table changes phones
  // between the 1st and the 2nd copy of a called card.
  async calling() {
    const bidder = async (page, wants) => page.evaluate((w) => {
      const box = document.querySelector('.bidding');
      if (!box) return;
      const [pass, bid] = box.querySelectorAll('.acts > .btn');
      (w || pass.disabled ? bid : pass).click();
    }, wants);
    const wonBy = async (all, who) => {
      const t0 = Date.now();
      for (;;) {
        const d = await state(who);
        if (d.s.hand && d.s.hand.phase === 'call') return;
        if (Date.now() - t0 > 30000) throw new Error('nobody won the bid');
        await Promise.all(all.map((p) => bidder(p, p === who)));
        await sleep(80);
      }
    };
    const seat = async () => {
      const host = await person('Harvin');
      const code = await start(host, 'kt');
      const others = await Promise.all(['Meet', 'Raj', 'Kinjal'].map((n) => person(n)));
      for (const p of others) { await ready(p, code); await join(p); }
      await until('four seated', async () => (await state(host)).s.seats.length === 4);
      await press(host, 'Two decks');
      await until('two decks', async () => (await state(host)).s.opts.decks === 2);
      await press(host, 'Deal the cards');
      await until('dealt', async () => (await state(others[2]))?.s.phase === 'play');
      return [host, ...others];
    };
    // Trump, a card the bidder has none of, and the 2nd one played.
    const second = (page) => page.evaluate(async () => {
      const wait = () => new Promise((r) => setTimeout(r, 60));
      const all = (q) => [...document.querySelectorAll(q)];
      const mine = all('.hand .card').map((x) => x.getAttribute('aria-label'));
      all('.suits button')[2].click();
      for (const tab of all('.tabs button')) {
        tab.click();
        await wait();
        const card = all('.ranks button').find((x) => !x.disabled && !mine.includes(x.getAttribute('aria-label')));
        if (!card) continue;
        card.click();
        await wait();
        all('.pair button')[1].click();
        await wait();
        return document.querySelector('.callbox .wide').click();
      }
    });
    const fair = (h) => h.calls.every((f) => {
      const down = h.past.flatMap((k) => k.p).filter(([x, c]) => c.startsWith(f) && x !== h.bid.by);
      return h.found[f] === down[h.second.includes(f) ? 1 : 0][0];
    });

    let all = await seat();
    await wonBy(all, all[1]);
    await all[1].click('.suits button');
    await all[1].reload();
    await all[1].waitForSelector('.callbox');
    await until('back online', () => all[1].evaluate(() => window.pattaRoom.linked));
    await second(all[1]);
    await until('the call is made', async () => (await state(all[0])).s.hand.phase === 'play');
    let h = (await state(all[0])).s.hand;
    const f = h.calls[0];
    assert.deepEqual(h.second, [f]);
    console.log('   refreshed while choosing: the panel came back and the call went through');
    const out = async () => { const x = (await state(all[1])).s.hand; return [...x.past.flatMap((k) => k.p.map(([, c]) => c)), ...x.trick.plays.map((p) => p.card)].filter((c) => c.startsWith(f)).length; };
    await playOn(all, async () => (await out()) > 0);
    await vanish(all[0]);
    const rest = all.slice(1);
    await until('another phone runs the table', async () => (await Promise.all(rest.map((p) => p.evaluate(() => window.pattaRoom.hosting)))).some(Boolean));
    await playOn(rest, async () => { await press(rest[1], 'Let a bot play for them'); return handDone(rest[0])(); });
    h = (await agree(rest)).s.hand;
    assert.ok(fair(h) && h.pts.reduce((a, b) => a + b, 0) === 500);
    console.log(`   the table changed phones after the 1st ${f}: the 2nd one still made the bheru`);
    await close(all);

    all = await seat();
    await wonBy(all, all[2]);
    await vanish(all[2]);
    await all[0].waitForSelector('text=Let a bot play for them', { timeout: 20000 });
    await press(all[0], 'Let a bot play for them');
    await until('a bot made the call', async () => (await state(all[0])).s.hand.phase === 'play');
    const left = [all[0], all[1], all[3]];
    await playOn(left, handDone(all[0]));
    assert.ok(fair((await agree(left)).s.hand));
    console.log('   dropped out while choosing: a bot chose, and the hand finished');
    await close(all);
  },

  // Real taps on small screens. The other scenarios press buttons from inside the page,
  // which works even when something is lying on top of them. A finger doesn't.
  async taps() {
    for (const [size, game, seats, set] of [
      [[375, 548], 'kt', 8, { decks: 2 }],
      [[360, 520], 'kt', 4, {}],
      [[360, 520], 'mk', 8, { decks: 2 }],
      [[740, 320], 'kt', 8, { decks: 2 }],
      [[740, 320], 'mk', 4, { sir: 'bandh' }],
    ]) {
      const p = await person('Harvin', 14, await screen(...size));
      const tap = (q, at) => p.locator(q).first().tap({ timeout: 4000, position: at });
      await start(p, game);
      await tap('.deal .btn'); // three bots
      for (let n = 4; n < seats; n++) { await until('a free button', () => press(p, 'Add a bot')); await sleep(60); }
      await p.evaluate((x) => window.pattaRoom.act({ type: 'opts', set: x }), set);
      await tap('.deal .btn.main');
      const t0 = Date.now();
      while (!(await handDone(p)())) {
        if (Date.now() - t0 > 60000) throw new Error('the hand never finished');
        const next = await p.evaluate(() => {
          const $ = (q) => document.querySelector(q);
          if ($('.callbox')) {
            if (!$('.suits .on')) return ['.suits button:nth-child(4)'];
            if (!$('.callbox .wide').disabled) return $('.pair button:last-child:not(.on)') ? ['.pair button:last-child:not(.on)'] : ['.callbox .wide'];
            return ['.ranks button:not(:disabled):not(.on) >> nth=-1'];
          }
          if ($('.bidding')) return ['.bidding .acts > .btn:last-child'];
          if ($('.prompt .btn')) return ['.prompt .btn'];
          const card = $('.hand .live');
          return card && [`.hand [aria-label="${card.getAttribute('aria-label')}"]`, { x: 9, y: 14 }]; // the corner that shows
        });
        if (next) await tap(...next);
        await sleep(40);
      }
      await p.locator('.result .btn.main').first().tap({ timeout: 4000 });
      await until('the next hand', async () => (await state(p)).s.hand.no === 2);
      console.log(`   ${size.join(' by ')}: ${seats} players, ${game === 'kt' ? 'Kali Teeri' : 'Mindi Kot'}, a full hand and on to the next`);
      await close([p]);
    }
  },

  // Both practice hands, start to finish, doing what the coach says.
  async practice() {
    for (const [n, name, size] of [[1, 'Kali Teeri'], [2, 'Mindi Kot'], [1, 'Kali Teeri on a small phone', [375, 548]], [2, 'Mindi Kot sideways', [740, 320]]]) {
      const p = await person('Learner', 6, size && (await screen(...size)));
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
    await wrong.waitForSelector('text=Nobody is at table', { timeout: 15000 });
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
