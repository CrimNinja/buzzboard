// A small WebSocket server (RFC 6455), so hosting needs nothing but Node itself.
// Text messages only, no extensions: that is all the game uses.

import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 64 * 1024;
const MAX_BACKLOG = 4 * 1024 * 1024;
const OP = { CONT: 0, TEXT: 1, CLOSE: 8, PING: 9, PONG: 10 };

function encode(op, payload) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | op, len]);
  else if (len < 65536) {
    head = Buffer.from([0x80 | op, 126, 0, 0]);
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | op;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([head, payload]);
}

// Emits 'message' (string) and 'close'.
export class Connection extends EventEmitter {
  constructor(socket, head) {
    super();
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.parts = null;
    this.alive = true;
    this.closed = false;
    socket.setNoDelay(true); // buzzes must not sit in a send buffer
    socket.setTimeout(0);
    socket.on('data', (d) => this.receive(d));
    socket.on('error', () => socket.destroy());
    socket.on('end', () => socket.end());
    socket.on('close', () => {
      if (this.closed) return;
      this.closed = true;
      this.emit('close');
    });
    // Bytes that arrived with the upgrade; wait until the caller has added listeners.
    if (head.length) queueMicrotask(() => this.receive(head));
  }

  send(obj) {
    this.write(OP.TEXT, Buffer.from(JSON.stringify(obj)));
  }

  ping() {
    this.write(OP.PING, Buffer.alloc(0));
  }

  close(code = 1000) {
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(code);
    this.write(OP.CLOSE, payload);
    this.socket.end();
  }

  write(op, payload) {
    if (this.closed || !this.socket.writable) return;
    if (this.socket.writableLength > MAX_BACKLOG) return void this.socket.destroy();
    this.socket.write(encode(op, payload));
  }

  receive(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.socket.writable && this.readFrame());
  }

  // Handles one frame; returns false when more bytes are needed.
  readFrame() {
    const b = this.buffer;
    if (b.length < 2) return false;
    const fin = Boolean(b[0] & 0x80);
    const op = b[0] & 0x0f;
    let len = b[1] & 0x7f;
    let at = 2;
    // Clients must mask, and may not use extension bits we never agreed to.
    if (b[0] & 0x70 || !(b[1] & 0x80)) return this.fail(1002);
    if (len === 126) {
      if (b.length < 4) return false;
      len = b.readUInt16BE(2);
      at = 4;
    } else if (len === 127) return this.fail(1009);
    if (len > MAX_MESSAGE) return this.fail(1009);
    if (b.length < at + 4 + len) return false;

    const mask = b.subarray(at, at + 4);
    const data = Buffer.from(b.subarray(at + 4, at + 4 + len));
    for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
    this.buffer = b.subarray(at + 4 + len);
    this.alive = true;

    if (op === OP.PING) this.write(OP.PONG, data);
    else if (op === OP.CLOSE) {
      this.close();
      return false;
    } else if (op === OP.TEXT || op === OP.CONT) {
      if ((op === OP.CONT) !== (this.parts !== null)) return this.fail(1002);
      this.parts = [...(this.parts ?? []), data];
      if (this.parts.reduce((n, p) => n + p.length, 0) > MAX_MESSAGE) return this.fail(1009);
      if (fin) {
        const message = Buffer.concat(this.parts).toString('utf8');
        this.parts = null;
        this.emit('message', message);
      }
    } else if (op !== OP.PONG) return this.fail(1003);
    return true;
  }

  fail(code) {
    this.close(code);
    return false;
  }
}

export function attachWebSockets(server, onConnection) {
  server.on('upgrade', (req, socket, head) => {
    const key = req.headers['sec-websocket-key'];
    if (!key || req.headers.upgrade?.toLowerCase() !== 'websocket' || req.headers['sec-websocket-version'] !== '13') {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return;
    }
    const accept = createHash('sha1').update(key + GUID).digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    onConnection(new Connection(socket, head), req);
  });
}
