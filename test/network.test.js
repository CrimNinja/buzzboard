import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { portInUse } from '../src/network.js';

for (const host of ['127.0.0.1', '::1']) {
  test(`a program listening only on ${host} counts as using the port`, async (t) => {
    const server = net.createServer((s) => s.end());
    try {
      await new Promise((resolve, reject) => server.once('error', reject).listen(0, host, resolve));
    } catch (e) {
      return t.skip(`cannot listen on ${host}: ${e.code}`);
    }
    const { port } = server.address();
    assert.equal(await portInUse(port), true);
    await new Promise((r) => server.close(r));
    assert.equal(await portInUse(port), false);
  });
}
