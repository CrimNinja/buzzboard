// Works out which address phones should use to reach this computer, and which ports are free.

import dgram from 'node:dgram';
import net from 'node:net';
import os from 'node:os';

const VIRTUAL = /vethernet|wsl|hyper-v|virtualbox|vmware|vmnet|docker|bridge|tailscale|zerotier|loopback|utun|tun|tap|vpn/i;

// The address the OS would use to reach the internet. Connecting a UDP socket
// only consults the routing table; nothing is sent.
function defaultRouteAddress() {
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    const done = (v) => {
      try { sock.close(); } catch { /* already closed */ }
      resolve(v);
    };
    sock.on('error', () => done(null));
    sock.connect(53, '1.1.1.1', () => done(sock.address().address));
  });
}

// Whether something already answers on this port of this computer. Listening is not
// enough to find out: macOS lets us take 0.0.0.0:4242 while another program holds
// 127.0.0.1:4242 or [::1]:4242, and "localhost" would then open that program.
export async function portInUse(port) {
  const answers = (host) =>
    new Promise((resolve) => {
      const sock = net.connect({ host, port });
      const done = (v) => {
        sock.destroy();
        resolve(v);
      };
      sock.setTimeout(1000, () => done(false));
      sock.on('connect', () => done(true));
      sock.on('error', () => done(false));
    });
  return (await Promise.all(['127.0.0.1', '::1'].map(answers))).includes(true);
}

// Best guess first.
export async function lanAddresses() {
  const preferred = await defaultRouteAddress();
  const score = (a) => (VIRTUAL.test(a.name) ? 0 : 2) + (a.address === preferred ? 1 : 0);
  return Object.entries(os.networkInterfaces())
    .flatMap(([name, list]) => list.map((a) => ({ name, address: a.address, family: a.family, internal: a.internal })))
    .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    .sort((a, b) => score(b) - score(a))
    .map(({ name, address }) => ({ name, address }));
}
