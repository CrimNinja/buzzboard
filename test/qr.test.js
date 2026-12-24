import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { errorCorrection, qrMatrix } from '../public/qr.js';

test('error correction matches the published "HELLO WORLD" 1-M example', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(errorCorrection(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('picks the smallest version and refuses text that is too long', () => {
  assert.equal(qrMatrix('x'.repeat(14)).length, 21);
  assert.equal(qrMatrix('x'.repeat(15)).length, 25);
  assert.equal(qrMatrix('x'.repeat(106)).length, 41);
  assert.equal(qrMatrix('x'.repeat(107)), null);
});

// npm carries its own QR library, which makes a handy independent reference.
let Reference;
let levels;
try {
  const require = createRequire(import.meta.url);
  const base = process.platform === 'win32'
    ? path.join(path.dirname(process.execPath), 'node_modules')
    : path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules');
  const vendor = path.join(base, 'npm', 'node_modules', 'qrcode-terminal', 'vendor', 'QRCode');
  Reference = require(vendor);
  levels = require(path.join(vendor, 'QRErrorCorrectLevel'));
} catch { /* not every npm version ships it */ }

test('matches an independent encoder for every version and mask', { skip: !Reference && 'reference library not found' }, () => {
  for (const len of [10, 24, 40, 60, 80, 106]) {
    const text = 'http://192.168.1.10:4242/'.repeat(5).slice(0, len);
    const mine = qrMatrix(text);
    const version = (mine.length - 17) / 4;
    for (let mask = 0; mask < 8; mask++) {
      const ref = new Reference(version, levels.M);
      ref.addData(text);
      ref.makeImpl(false, mask);
      assert.deepEqual(qrMatrix(text, mask), ref.modules.map((r) => r.map(Boolean)), `version ${version}, mask ${mask}`);
    }
  }
});
