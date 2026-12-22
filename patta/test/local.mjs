// A stand-in for the internet: serves the site and runs message relays on this
// computer, so tests can switch them off mid-game.
import { createServer } from 'node:http';
import { createServer as createTcp } from 'node:net';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { Aedes } from 'aedes';
import { WebSocketServer, createWebSocketStream } from 'ws';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };

export async function site(port = 8080, root = process.cwd()) {
  const s = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    const file = path === '/' ? '/index.html' : path;
    try {
      const body = await readFile(join(root, file.replace(/\.\./g, '')));
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'text/plain' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((r) => s.listen(port, r));
  return s;
}

export async function relay(port, login) {
  const broker = await Aedes.createBroker();
  let carried = 0;
  const pinned = new Set(); // topics with a message kept for people who come later
  broker.on('publish', (m, client) => {
    if (client) carried++;
    if (client && m.retain) m.payload.length ? pinned.add(m.topic) : pinned.delete(m.topic);
  });
  if (login) broker.authenticate = (_, name, pass, done) => done(null, name === login && String(pass) === login);
  let http;
  const up = async () => {
    http = createServer();
    const wss = new WebSocketServer({ server: http, handleProtocols: (p) => (p.has('mqtt') ? 'mqtt' : false) });
    http.wss = wss;
    wss.on('connection', (ws, req) => {
      const stream = createWebSocketStream(ws);
      stream.on('error', () => {});
      broker.handle(stream, req);
    });
    await new Promise((r) => http.listen(port, r));
  };
  const down = async () => {
    for (const c of http.wss.clients) c.terminate();
    http.wss.close();
    await new Promise((r) => http.close(r));
  };
  await up();
  return { up, down, url: `ws://localhost:${port}/mqtt`, carried: () => carried, pinned: () => pinned.size };
}

// A strict firewall: the connection opens and then nothing ever comes back.
export async function wall(port) {
  const s = createTcp((c) => c.on('error', () => {}));
  await new Promise((r) => s.listen(port, r));
  return { url: `ws://localhost:${port}/mqtt` };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  await site(8080);
  const a = await relay(9001);
  const b = await relay(9002);
  const c = await relay(9003, 'public');
  console.log('http://localhost:8080 with relays', a.url, b.url, 'and the spare', c.url);
}
