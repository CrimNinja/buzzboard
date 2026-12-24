import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { Store } from '../src/store.js';

const board = { title: 'Quiz', categories: [{ name: 'A', clues: [{ value: 200, clue: 'q', answer: 'HIDDEN' }] }] };

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buzzboard-'));
  const app = createApp({ store: new Store(dir) });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const { port } = app.server.address();
  t.after(() => {
    app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const api = (p, method = 'GET', body, key = app.hostKey) =>
    fetch(`http://127.0.0.1:${port}/api/${p}`, { method, headers: { 'x-host-key': key }, body: body && JSON.stringify(body) });
  return { app, dir, port, api };
}

// A client that lets tests wait for a message matching a condition.
async function connect(port, hello) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const seen = [];
  const waiting = new Set();
  ws.onmessage = (e) => {
    seen.push(JSON.parse(e.data));
    for (const w of waiting) w();
  };
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const send = (m) => ws.send(JSON.stringify(m));
  const until = (match) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out; last: ${JSON.stringify(seen.at(-1))}`)), 3000);
      const check = () => {
        const i = seen.findIndex(match);
        if (i < 0) return;
        clearTimeout(timer);
        waiting.delete(check);
        resolve(seen.splice(0, i + 1).at(-1));
      };
      waiting.add(check);
      check();
    });
  const phase = (p) => until((m) => m.state?.phase === p);
  if (hello) send({ type: 'hello', ...hello });
  return { ws, send, until, phase, host: (cmd, extra) => send({ type: 'host', cmd, ...extra }) };
}

test('a full clue over real sockets', async (t) => {
  const { app, port, api } = await setup(t);
  const { id } = await (await api('boards', 'POST', board)).json();
  const host = await connect(port, { role: 'host', key: app.hostKey });
  const ann = await connect(port, { role: 'player', token: 'a'.repeat(20), name: 'Ann' });
  const bob = await connect(port, { role: 'player', token: 'b'.repeat(20), name: 'Bob' });
  await host.until((m) => m.state?.players.length === 2);

  host.host('start', { board: id });
  await ann.phase('board');
  host.host('pick', { cat: 0, row: 0 });
  const clue = await ann.phase('clue');
  assert.equal(clue.state.current.clue, 'q');
  assert.equal(clue.state.current.answer, null);
  assert.equal((await host.phase('clue')).state.current.answer, 'HIDDEN');

  bob.send({ type: 'buzz' });
  assert.equal((await bob.until((m) => m.type === 'buzz')).result, 'early');
  host.host('open');
  await ann.phase('open');
  bob.send({ type: 'buzz' }); // still inside the early penalty: must not be lost, only late
  const late = await host.phase('buzzed');
  assert.equal(late.state.players.find((p) => p.id === late.state.current.buzzed).name, 'Bob');
  host.host('undo');
  await host.phase('open');
  ann.send({ type: 'buzz' });
  const buzzed = await host.phase('buzzed');
  host.host('judge', { id: buzzed.state.current.buzzed, correct: true });
  const done = await bob.phase('reveal');
  assert.equal(done.state.players.find((p) => p.name === 'Ann').score, 200);
  assert.equal(done.state.current.answer, 'HIDDEN');
});

test('players and strangers cannot run host commands or read boards', async (t) => {
  const { port, api, app } = await setup(t);
  assert.equal((await api('boards', 'GET', null, 'nope')).status, 403);
  assert.equal((await api('boards', 'POST', board, '')).status, 403);
  const fake = await connect(port, { role: 'host', key: 'wrong' });
  await fake.until((m) => m.type === 'denied');
  const ann = await connect(port, { role: 'player', token: 'a'.repeat(20), name: 'Ann' });
  await ann.phase('lobby');
  ann.host('score', { id: app.game.s.players[0].id, score: 9999 });
  ann.send({ type: 'constructor' });
  ann.send({ type: 'rename', name: 'Anna' });
  await ann.until((m) => m.state?.players[0].name === 'Anna');
  assert.equal(app.game.s.players[0].score, 0);
});

test('a dropped phone shows as offline and resumes without a name', async (t) => {
  const { app, port } = await setup(t);
  const host = await connect(port, { role: 'host', key: app.hostKey });
  const token = 'a'.repeat(20);
  const ann = await connect(port, { role: 'player', token, name: 'Ann' });
  await host.until((m) => m.state?.players[0]?.connected);
  ann.ws.close();
  await host.until((m) => m.state?.players[0]?.connected === false);
  const again = await connect(port, { role: 'player', token });
  assert.equal((await again.phase('lobby')).state.players.length, 1);
  const stranger = await connect(port, { role: 'player', token: 'x'.repeat(20) });
  await stranger.until((m) => m.type === 'who');
});

test('the game resumes after a restart', async (t) => {
  const { app, dir, port } = await setup(t);
  const ann = await connect(port, { role: 'player', token: 'a'.repeat(20), name: 'Ann' });
  await ann.phase('lobby');
  app.close();
  const again = createApp({ store: new Store(dir) });
  t.after(() => again.close());
  assert.equal(again.game.s.players[0].name, 'Ann');
  assert.equal(again.hostKey, app.hostKey);
});

test('board API: create, unique ids, update, delete, errors', async (t) => {
  const { api } = await setup(t);
  assert.equal((await (await api('boards', 'POST', board)).json()).id, 'quiz');
  assert.equal((await (await api('boards', 'POST', board)).json()).id, 'quiz-2');
  await api('boards/quiz', 'PUT', { ...board, title: 'Renamed' });
  assert.equal((await (await api('boards/quiz')).json()).title, 'Renamed');
  await api('boards/quiz-2', 'DELETE');
  assert.deepEqual((await (await api('boards')).json()).map((b) => b.id), ['quiz']);
  const bad = await api('boards', 'POST', { nope: 1 });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /No "rounds"/);
  assert.equal((await api('boards/..%2f..%2fpackage')).status, 404);
});

test('static files cannot escape the public folder', async (t) => {
  const { port } = await setup(t);
  const raw = (target) =>
    new Promise((resolve) => {
      const s = net.connect(port, '127.0.0.1', () => s.write(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
      let out = '';
      s.on('data', (d) => (out += d)).on('close', () => resolve(out.split('\r\n')[0]));
    });
  for (const p of ['/../package.json', '/..%5csrc%5capp.js', '/../src/app.js', '/nothing']) {
    assert.match(await raw(p), /302/);
  }
  assert.match(await raw('/board.js'), /200/);
});

test('websocket: split, fragmented and coalesced frames; oversize is refused', async (t) => {
  const { port } = await setup(t);
  const frame = (op, fin, str) => {
    const data = Buffer.from(str);
    const mask = Buffer.from([1, 2, 3, 4]);
    const head = data.length < 126 ? Buffer.from([(fin ? 0x80 : 0) | op, 0x80 | data.length]) : Buffer.from([(fin ? 0x80 : 0) | op, 0x80 | 126, data.length >> 8, data.length & 255]);
    return Buffer.concat([head, mask, data.map((b, i) => b ^ mask[i % 4])]);
  };
  const open = (send) =>
    new Promise((resolve, reject) => {
      const s = net.connect(port, '127.0.0.1', () =>
        s.write('GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n'));
      let out = Buffer.alloc(0);
      let started = false;
      s.setTimeout(3000, () => reject(new Error('timed out')));
      s.on('data', (d) => {
        out = Buffer.concat([out, d]);
        if (!started) { started = true; send(s); }
      }).on('close', () => resolve(out)).on('error', reject);
    });

  const msg = JSON.stringify({ type: 'hello', role: 'player', token: 'x'.repeat(200) });
  const out = await open(async (s) => {
    // One message in two fragments, delivered a few bytes at a time, with a ping in between.
    const all = Buffer.concat([frame(1, false, msg.slice(0, 50)), frame(9, true, 'hi'), frame(0, true, msg.slice(50)), frame(8, true, '')]);
    for (let i = 0; i < all.length; i += 7) {
      s.write(all.subarray(i, i + 7));
      if (i % 70 === 0) await new Promise((r) => setTimeout(r, 1));
    }
  });
  const reply = out.toString('latin1');
  assert.match(reply, /s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=/); // the example from RFC 6455
  assert.match(reply, /\x8a\x02hi/);
  assert.match(reply, /\{"type":"who"\}/);

  const big = await open((s) => s.write(Buffer.from([0x81, 0xff, 0, 0, 0, 0, 1, 0, 0, 0])));
  assert.equal(big.readUInt16BE(big.length - 2), 1009);
});

test('join address: LAN by default, host can override, players never see it', async (t) => {
  const { app, port } = await setup(t);
  const host = await connect(port, { role: 'host', key: app.hostKey });
  host.host('joinUrl', { url: 'quiz.example.com/some/path' });
  assert.equal((await host.until((m) => m.state?.joinUrl === 'https://quiz.example.com')).state.phase, 'lobby');
  host.host('joinUrl', { url: 'http://' });
  await host.until((m) => m.type === 'error');
  host.host('joinUrl', { url: '' });
  await host.until((m) => m.state && m.state.joinUrl !== 'https://quiz.example.com');
  const ann = await connect(port, { role: 'player', token: 'a'.repeat(20), name: 'Ann' });
  assert.equal('joinUrl' in (await ann.phase('lobby')).state, false);
});

// Timers can fire slightly before the wall clock reaches their due time. Freezing the
// game's clock exaggerates that: the timer fires while the clock says "not yet".
test('a timer that fires early never loses a buzz or stalls the final', async (t) => {
  const { app, port, api } = await setup(t);
  let now = Date.now();
  app.game.now = () => now;
  const { id } = await (await api('boards', 'POST', { ...board, final: { category: 'F', clue: 'f', answer: 'a' } })).json();
  const host = await connect(port, { role: 'host', key: app.hostKey });
  const ann = await connect(port, { role: 'player', token: 'a'.repeat(20), name: 'Ann' });
  await ann.phase('lobby');
  host.host('start', { board: id });
  host.host('pick', { cat: 0, row: 0 });
  await ann.phase('clue');
  ann.send({ type: 'buzz' });
  await ann.until((m) => m.type === 'buzz');
  host.host('open');
  await ann.phase('open');
  ann.send({ type: 'buzz' });
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(app.game.s.phase, 'open');
  now += 250;
  const { state } = await host.phase('buzzed');

  host.host('judge', { id: state.current.buzzed, correct: true });
  host.host('back');
  host.host('startFinal');
  await host.phase('finalWager');
  app.game.s.settings.finalSeconds = 0.1;
  host.host('finalClue');
  await host.phase('finalAnswer');
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(app.game.s.phase, 'finalAnswer');
  now += 100;
  await host.phase('finalJudge');
});
