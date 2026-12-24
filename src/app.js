// HTTP + WebSocket server around one Game.

import { timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { BoardError } from '../public/board.js';
import { Game, GameError } from './game.js';
import { lanAddresses } from './network.js';
import { attachWebSockets } from './ws.js';

const PUBLIC = path.join(import.meta.dirname, '..', 'public');
const PAGES = { '/': 'play.html', '/host': 'host.html', '/screen': 'screen.html' };
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const MAX_BODY = 5 * 1024 * 1024;
const HEARTBEAT_MS = 10_000;

export function createApp({ store }) {
  const game = new Game(store.loadSession());
  const hostKey = store.hostKey();
  const clients = new Set(); // { conn, role, playerId }

  const isHostKey = (key) => {
    const a = Buffer.from(String(key ?? ''));
    const b = Buffer.from(hostKey);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  // ---------- game state ----------

  const isConnected = (playerId) => [...clients].some((c) => c.playerId === playerId);

  // Where phones should go: the LAN address, unless the host picked something else (e.g. a tunnel).
  let addresses = [];
  let customJoinUrl = null;
  const joinUrl = () => customJoinUrl ?? (addresses[0] ? `http://${addresses[0].address}:${server.address()?.port}` : null);

  async function refreshAddresses() {
    const before = JSON.stringify(addresses);
    addresses = await lanAddresses();
    if (!closed && JSON.stringify(addresses) !== before) broadcast();
  }

  function setJoinUrl(value) {
    const text = String(value ?? '').trim();
    if (!text) return void (customJoinUrl = null);
    let url;
    try {
      url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    } catch {
      throw new GameError('That does not look like a web address.');
    }
    customJoinUrl = url.origin;
  }

  function sendState(c) {
    const state = game.view(c.role, c.playerId, isConnected);
    if (c.role !== 'player') state.joinUrl = joinUrl();
    if (c.role === 'host') state.joinOptions = addresses.map((a) => ({ name: a.name, url: `http://${a.address}:${server.address()?.port}` }));
    c.conn.send({ type: 'state', state });
  }

  const broadcast = () => {
    for (const c of clients) if (c.role) sendState(c);
  };

  let closed = false;

  let saveTimer = null;
  const flush = () => {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
      store.saveSession(game.s);
    } catch (e) {
      console.warn(`Could not save the game: ${e.message}`);
    }
  };

  let deadlineTimer = null;
  function changed() {
    if (closed) return;
    broadcast();
    saveTimer ??= setTimeout(flush, 200);
    armDeadline();
  }

  // Locks the final when its time is up, asking again if the timer fired a touch early.
  function armDeadline() {
    clearTimeout(deadlineTimer);
    if (closed || game.s.phase !== 'finalAnswer') return;
    deadlineTimer = setTimeout(() => (game.tick() ? changed() : armDeadline()), Math.max(1, game.s.deadline - game.now()));
  }

  // A real buzz during the early-tap penalty counts as soon as the penalty is over.
  // Timers can fire a touch before the clock gets there, so keep asking until it has.
  function buzzWhenUnlocked(c, clue) {
    setTimeout(() => {
      if (closed || !c.playerId || game.s.current !== clue) return;
      const result = game.buzz(c.playerId);
      if (result === 'won') changed();
      else if (result === 'locked') buzzWhenUnlocked(c, clue);
    }, Math.max(1, game.lockedUntil.get(c.playerId) - game.now()));
  }

  const playerHandlers = {
    buzz: (c) => {
      const result = game.buzz(c.playerId);
      if (result === 'locked') buzzWhenUnlocked(c, game.s.current);
      else if (result !== 'won') c.conn.send({ type: 'buzz', result });
      return result === 'won';
    },
    wager: (c, m) => game.playerWager(c.playerId, m.amount),
    answer: (c, m) => game.finalAnswer(c.playerId, m.answer),
    rename: (c, m) => void game.join(game.player(c.playerId).token, m.name, isConnected),
  };

  function hello(c, m) {
    if (m.role === 'host') {
      if (!isHostKey(m.key)) return c.conn.send({ type: 'denied' });
      c.role = 'host';
    } else if (m.role === 'screen') {
      c.role = 'screen';
    } else if (m.role === 'player') {
      // Without a name this only resumes: a returning phone is recognised, a new one is asked.
      const known = game.byToken(m.token);
      const player = m.name ? game.join(m.token, m.name, isConnected) : known;
      if (!player) return c.conn.send({ type: 'who' });
      c.role = 'player';
      c.playerId = player.id;
    } else return;
    changed();
  }

  function handle(c, m) {
    if (m.type === 'hello') return hello(c, m);
    if (c.role === 'host' && m.type === 'host') {
      if (m.cmd === 'start') {
        const board = store.readBoard(String(m.board));
        if (!board) throw new GameError('That board no longer exists.');
        game.start(board);
      } else if (m.cmd === 'joinUrl') {
        setJoinUrl(m.url);
      } else {
        if (!Object.hasOwn(game.host, m.cmd)) throw new GameError('Unknown command.');
        game.host[m.cmd](m);
      }
      if (m.cmd === 'kick') {
        for (const other of clients) {
          if (other.playerId !== m.id) continue;
          other.role = other.playerId = null;
          other.conn.send({ type: 'who' });
        }
      }
      return changed();
    }
    if (c.role === 'player' && Object.hasOwn(playerHandlers, m.type)) {
      if (playerHandlers[m.type](c, m) !== false) changed();
    }
  }

  // ---------- HTTP ----------

  const json = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  async function readJson(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw new BoardError('That board is too large.');
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new BoardError('Invalid JSON.');
    }
  }

  async function api(req, res, url) {
    if (url.pathname === '/api/ping') return json(res, 200, { app: 'buzzboard' });
    if (!isHostKey(req.headers['x-host-key'])) return json(res, 403, { error: 'Host key required.' });
    const [, id] = url.pathname.match(/^\/api\/boards(?:\/([^/]+))?$/) ?? [null, null];
    if (!url.pathname.startsWith('/api/boards') || id === null) return json(res, 404, { error: 'Not found.' });
    if (!id) {
      if (req.method === 'GET') return json(res, 200, store.listBoards());
      if (req.method === 'POST') return json(res, 201, { id: store.saveBoard(null, await readJson(req)) });
    } else {
      const board = store.readBoard(id);
      if (!board) return json(res, 404, { error: 'That board no longer exists.' });
      if (req.method === 'GET') return json(res, 200, board);
      if (req.method === 'PUT') return json(res, 200, { id: store.saveBoard(id, await readJson(req)) });
      if (req.method === 'DELETE') {
        store.deleteBoard(id);
        return json(res, 200, {});
      }
    }
    return json(res, 405, { error: 'Not allowed.' });
  }

  function serveFile(req, res, url) {
    const name = PAGES[url.pathname] ?? url.pathname.slice(1);
    const type = TYPES[path.extname(name)];
    // Flat folder: anything with a slash, dot-dot or unknown type is simply not there.
    if (!type || !/^[\w-]+\.\w+$/.test(name)) return notFound(res);
    fs.readFile(path.join(PUBLIC, name), (err, data) => {
      if (err) return notFound(res);
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' });
      res.end(data);
    });
  }

  const notFound = (res) => {
    // Mistyped links land on the join page rather than an error.
    res.writeHead(302, { location: '/' });
    res.end();
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) await api(req, res, url);
      else serveFile(req, res, url);
    } catch (e) {
      if (!(e instanceof BoardError)) console.error(e);
      if (!res.headersSent) json(res, e instanceof BoardError ? 400 : 500, { error: e instanceof BoardError ? e.message : 'Something went wrong.' });
    }
  });

  attachWebSockets(server, (conn) => {
    const c = { conn, role: null, playerId: null };
    clients.add(c);
    conn.on('message', (raw) => {
      try {
        const m = JSON.parse(raw);
        if (m && typeof m === 'object') handle(c, m);
      } catch (e) {
        if (e instanceof GameError) conn.send({ type: 'error', message: e.message });
        else console.error(e);
      }
    });
    conn.on('close', () => {
      clients.delete(c);
      if (c.playerId) changed();
    });
  });

  // Drops phones that vanished without saying goodbye, and lets pages notice a dead link.
  server.on('listening', refreshAddresses);
  const heartbeat = setInterval(() => {
    refreshAddresses();
    for (const { conn } of clients) {
      if (!conn.alive) {
        conn.socket.destroy();
        continue;
      }
      conn.alive = false;
      conn.ping();
      conn.send({ type: 'beat' });
    }
  }, HEARTBEAT_MS);

  armDeadline(); // a restart may have interrupted the final

  return {
    server,
    game,
    hostKey,
    close() {
      closed = true;
      clearInterval(heartbeat);
      clearTimeout(deadlineTimer);
      flush();
      for (const { conn } of clients) conn.socket.destroy();
      server.close();
    },
  };
}
