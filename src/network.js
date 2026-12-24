// Works out which address phones should use to reach this computer.

import dgram from 'node:dgram';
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
