// Entry point: starts the server and opens the host page.
//   node src/server.js [--port 4242] [--no-open]

import { spawn } from 'node:child_process';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createApp } from './app.js';
import { lanAddresses } from './network.js';
import { Store } from './store.js';

const { values: args } = parseArgs({
  options: { port: { type: 'string', default: '4242' }, 'no-open': { type: 'boolean', default: false } },
});

const root = path.join(import.meta.dirname, '..');
const store = new Store(process.env.BUZZBOARD_DATA || path.join(root, 'data'), path.join(root, 'samples'));

function openBrowser(url) {
  if (args['no-open']) return;
  const [cmd, cmdArgs] =
    process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]]
    : ['xdg-open', [url]];
  spawn(cmd, cmdArgs, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

const hostUrl = (port, key) => `http://localhost:${port}/host#key=${key}`;

async function isBuzzboard(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(1000) });
    return (await res.json()).app === 'buzzboard';
  } catch {
    return false;
  }
}

const listen = (server, port) =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => {
      server.off('error', reject);
      resolve();
    });
  });

const wanted = Number(args.port);

// Double-clicked twice? Just bring the running game back up.
if (await isBuzzboard(wanted)) {
  console.log('Buzzboard is already running. Opening the host page.');
  openBrowser(hostUrl(wanted, store.hostKey()));
} else {
  const app = createApp({ store });
  let port = wanted;
  for (;;) {
    try {
      await listen(app.server, port);
      break;
    } catch (e) {
      if (!['EADDRINUSE', 'EACCES'].includes(e.code) || port >= wanted + 20) throw e;
      port++;
    }
  }

  const [lan] = await lanAddresses();
  console.log(`
  Buzzboard is running. Keep this window open while you play.

  You (host):  ${hostUrl(port, app.hostKey)}
  Players:     ${lan ? `http://${lan.address}:${port}` : 'no network found, connect to Wi-Fi first'}

  Press Ctrl+C or close this window to stop. The game is saved and will resume.
`);
  openBrowser(hostUrl(port, app.hostKey));

  const stop = () => {
    app.close();
    process.exit(0);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
}
