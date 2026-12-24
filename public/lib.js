// Small shared helpers: DOM building, rendering, the live connection, sounds.

// h('button.primary', { onclick }, 'Go'). Strings become text nodes, so user input is never parsed as HTML.
export function h(tag, ...args) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  const isProps = args[0] && typeof args[0] === 'object' && !Array.isArray(args[0]) && !(args[0] instanceof Node);
  const props = isProps ? args.shift() : {};
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (k === 'class') el.className = `${el.className} ${v}`.trim();
    else if (k === 'value' && 'defaultValue' in el) el.defaultValue = v; // so mount() can tell what was typed
    else if (k in el) el[k] = v;
    else if (v !== false) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...args.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const TEXT_INPUT = 'input:not([type=checkbox]):not([type=radio]):not([type=file])[id], textarea[id]';

// Replaces the contents of root. Anything half-typed in an input that has an id survives,
// as do focus, the cursor and opened <details>, so live updates never get in the way.
export function mount(root, ...nodes) {
  const active = root.contains(document.activeElement) ? document.activeElement : null;
  const focus = active?.id ? { id: active.id, start: active.selectionStart, end: active.selectionEnd } : null;
  const typed = [...root.querySelectorAll(TEXT_INPUT)].filter((i) => i.value !== i.defaultValue).map((i) => [i.id, i.value]);
  const open = [...root.querySelectorAll('details[open][id]')].map((d) => d.id);
  const byId = (id) => root.querySelector(`#${CSS.escape(id)}`);

  root.replaceChildren(...nodes.flat(Infinity).filter(Boolean));

  for (const id of open) byId(id)?.setAttribute('open', '');
  for (const [id, value] of typed) {
    const el = byId(id);
    if (el) el.value = value;
  }
  const el = focus && byId(focus.id);
  if (!el) return;
  el.focus({ preventScroll: true });
  try {
    if (focus.start != null) el.setSelectionRange(focus.start, focus.end);
  } catch { /* number inputs have no cursor position */ }
}
export const money = (n) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US')}`;

export const nameOf = (state, id) => state.players.find((p) => p.id === id)?.name ?? 'Someone';

// localStorage can be blocked in private windows; the game still works, it just forgets.
export const storage = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};

let toastTimer;
export function toast(message, kind = 'error') {
  document.querySelector('.toast')?.remove();
  const el = h('div.toast', { class: kind, role: 'status' }, message);
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 5000);
}

// Keeps one live connection and quietly reconnects. hello() is called on every (re)connect.
export function connect(hello, onMessage) {
  const badge = h('div.offline', { hidden: true, role: 'status' }, 'Reconnecting…');
  document.body.append(badge);
  let ws;
  let lastHeard = 0;
  let retry = null;

  function open() {
    clearTimeout(retry);
    retry = null;
    lastHeard = Date.now();
    const sock = (ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`));
    sock.onopen = () => sock === ws && sock.send(JSON.stringify({ type: 'hello', ...hello() }));
    sock.onmessage = (e) => {
      if (sock !== ws) return;
      lastHeard = Date.now();
      badge.hidden = true;
      const m = JSON.parse(e.data);
      if (m.type === 'beat') return;
      if (m.type === 'error') return toast(m.message);
      if (m.type === 'state') m.state.endsAt = m.state.remaining === null ? null : Date.now() + m.state.remaining;
      onMessage(m);
    };
    sock.onclose = () => sock === ws && lost();
  }

  function lost() {
    ws = null;
    badge.hidden = false;
    retry ??= setTimeout(open, 1000);
  }

  function check() {
    // The server beats every 10 s. Silence means a dead link, even if the browser hasn't noticed.
    if (ws && Date.now() - lastHeard > 25_000) {
      const dead = ws;
      ws = null;
      dead.close();
      lost();
    } else if (!ws && !retry) open();
  }
  setInterval(check, 3000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (!ws) open();
    else check();
  });
  addEventListener('online', () => !ws && open());
  open();

  return (message) => {
    if (ws?.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(message));
    return true;
  };
}

// A countdown in whole seconds that keeps itself up to date.
export function countdown(endsAt) {
  if (!endsAt) return null;
  const el = h('span.countdown', { role: 'timer' });
  el.endsAt = endsAt;
  tickOne(el);
  return el;
}
function tickOne(el) {
  const left = Math.max(0, Math.ceil((el.endsAt - Date.now()) / 1000));
  el.textContent = left ? String(left) : 'Time!';
  el.classList.toggle('low', left <= 3);
}
setInterval(() => document.querySelectorAll('.countdown').forEach(tickOne), 200);

// Browsers only allow sound after the page has been clicked.
let audio;
addEventListener('pointerdown', () => {
  audio ??= new (window.AudioContext ?? window.webkitAudioContext)();
  audio.resume();
}, true);

export function beep(...notes) {
  if (audio?.state !== 'running') return;
  let t = audio.currentTime;
  for (const [freq, secs, type = 'triangle'] of notes) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.25, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + secs);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + secs);
    t += secs * 0.8;
  }
}

// Plays the right sound when the game moves from one state to the next.
export function playSounds(prev, next) {
  if (!prev || prev.phase === next.phase) return;
  if (next.phase === 'buzzed' && prev.phase === 'open') beep([880, 0.15], [1175, 0.3]);
  else if (next.phase === 'wager') beep([523, 0.15], [659, 0.15], [784, 0.15], [1047, 0.4]);
  else if (next.phase === 'finalJudge') beep([220, 0.5, 'sawtooth']);
  else if (next.phase === 'over') beep([523, 0.2], [659, 0.2], [784, 0.2], [1047, 0.6]);
  else if (prev.phase === 'buzzed' && next.phase === 'open') beep([160, 0.45, 'sawtooth']);
  else if (prev.phase === 'buzzed' && next.phase === 'reveal') {
    const total = (s) => s.players.reduce((n, p) => n + p.score, 0);
    if (total(next) > total(prev)) beep([784, 0.12], [1047, 0.3]);
    else if (total(next) < total(prev)) beep([160, 0.45, 'sawtooth']);
  }
}
