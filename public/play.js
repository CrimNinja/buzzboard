// The player's phone.

import { connect, countdown, h, money, mount, nameOf, storage, toast } from './lib.js';

const app = document.getElementById('app');

// crypto.randomUUID needs https, which a laptop on the office Wi-Fi doesn't have.
let token = storage.get('token');
if (!token) {
  token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  storage.set('token', token);
}

let state = null;
let joinName = null; // set while joining, so a reconnect mid-join doesn't lose the name
let early = false;
let earlyTimer;

const send = connect(
  () => ({ role: 'player', token, name: joinName ?? undefined }),
  (m) => {
    if (m.type === 'who') {
      state = null;
      joinName = null;
      renderJoin();
    } else if (m.type === 'buzz') {
      if (m.result === 'early') flashEarly();
    } else if (m.type === 'state') {
      const was = state;
      state = m.state;
      joinName = null;
      const mine = (s) => s?.phase === 'buzzed' && s.current.buzzed === s.me;
      if (mine(state) && !mine(was)) navigator.vibrate?.([80, 40, 80]);
      render();
      keepAwake();
    }
  },
);

function join(name) {
  name = name.trim();
  if (!name) return;
  storage.set('name', name);
  if (state) {
    send({ type: 'rename', name });
    return;
  }
  joinName = name;
  if (!send({ type: 'hello', role: 'player', token, name })) toast('Still connecting, hold on…', 'info');
}

function renderJoin() {
  mount(app,
    h('form.join', { onsubmit: (e) => { e.preventDefault(); join(e.target.elements.name.value); } },
      h('h1.logo', 'Buzzboard'),
      h('label', { htmlFor: 'name' }, 'Your name'),
      h('input', { id: 'name', name: 'name', maxLength: 24, required: true, autocomplete: 'nickname', enterKeyHint: 'go', value: storage.get('name') ?? '' }),
      h('button.primary.big', 'Join game')));
  document.getElementById('name').focus();
}

function flashEarly() {
  early = true;
  clearTimeout(earlyTimer);
  earlyTimer = setTimeout(() => { early = false; if (state) render(); }, 600);
  render();
}

// Not available over plain http on most phones; harmless when missing.
let lock = null;
async function keepAwake() {
  if (lock || document.hidden || !navigator.wakeLock) return;
  try {
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => (lock = null));
  } catch { /* low battery or not allowed */ }
}

const message = (title, ...rest) => h('section.message', h('h2', title), ...rest);

function buzzer(label, cls, sub) {
  return h('button.buzzer', {
    class: cls,
    type: 'button',
    // pointerdown fires on touch rather than on release: that is worth ~100 ms.
    onpointerdown: (e) => { e.preventDefault(); send({ type: 'buzz' }); },
    onkeydown: (e) => { if (!e.repeat && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); send({ type: 'buzz' }); } },
    oncontextmenu: (e) => e.preventDefault(),
  }, h('span', label), sub && h('small', sub));
}

function clueCard() {
  const c = state.current;
  return h('section.cluecard', h('p.muted', `${c.category} · ${money(c.value)}`), c.clue && h('p', c.clue));
}

function wagerForm(max, min, onSend, current) {
  const input = h('input', { id: 'wager', type: 'number', inputMode: 'numeric', min, max, step: 1, required: true, placeholder: `${min}–${max}`, value: current ?? '' });
  return h('form.wager', { onsubmit: (e) => { e.preventDefault(); input.blur(); onSend(Number(input.value)); } },
    h('label', { htmlFor: 'wager' }, `Your wager (up to ${money(max)})`),
    input,
    h('button', { type: 'button', onclick: () => (input.value = max) }, 'All in'),
    h('button.primary', current === null ? 'Lock in wager' : 'Change wager'));
}

let answerTimer;
function answerForm(mine) {
  const push = (e) => {
    const { value } = e.target;
    clearTimeout(answerTimer);
    answerTimer = setTimeout(() => send({ type: 'answer', answer: value }), e.type === 'change' ? 0 : 250);
  };
  return h('div.wager',
    h('label', { htmlFor: 'answer' }, 'Your answer (saved as you type)'),
    h('input', { id: 'answer', maxLength: 200, autocomplete: 'off', value: mine.answer ?? '', oninput: push, onchange: push }));
}

function body(me) {
  const c = state.current;
  switch (state.phase) {
    case 'lobby':
      return message(`You're in, ${me.name}!`, h('p', 'Waiting for the host to start.'), renameBox(me));
    case 'board':
      return state.picker === me.id
        ? message('Your pick!', h('p', 'Call out a category and an amount.'))
        : message('Get ready', h('p', state.picker ? `${nameOf(state, state.picker)} picks the next clue.` : 'The host is picking the next clue.'));
    case 'clue':
      return [clueCard(), early ? buzzer('Too early!', 'early', 'Wait for the green light') : buzzer('Wait…', 'wait', 'Opens when the host has finished reading')];
    case 'open':
      if (c.attempted.includes(me.id)) return [clueCard(), buzzer('Locked out', 'out', 'You already had a go')];
      return [clueCard(), buzzer('BUZZ!', 'go')];
    case 'buzzed':
      if (c.buzzed === me.id) return [clueCard(), h('section.message.mine', h('h2', "You're up!"), h('p', 'Say your answer out loud.'), countdown(state.endsAt))];
      return [clueCard(), message(`${nameOf(state, c.buzzed)} is answering`, countdown(state.endsAt))];
    case 'wager':
      if (c.buzzed === me.id) {
        return message('Daily Double!', h('p', c.category), wagerForm(c.maxWager, 1, (amount) => send({ type: 'wager', amount }), null));
      }
      return message('Daily Double!', h('p', c.buzzed ? `${nameOf(state, c.buzzed)} is choosing a wager.` : 'Someone is about to wager.'));
    case 'reveal':
      return [clueCard(), message(c.answer || 'No answer given', h('p.muted', 'Correct answer'))];
    default:
      return finalBody(me);
  }
}

function finalBody(me) {
  const f = state.final;
  if (state.phase === 'over') {
    const rank = 1 + state.players.filter((p) => p.score > me.score).length;
    return message(rank === 1 ? 'You won! 🏆' : `You finished #${rank}`, h('p', `Final score: ${money(me.score)}`));
  }
  const mine = f.finalists.find((x) => x.id === me.id);
  if (!mine) return message('Final round', h('p', 'The final is for players with a positive score. Enjoy the show!'));
  if (state.phase === 'finalWager') {
    return message('Final round', h('p', `Category: ${f.category || 'a surprise'}`),
      mine.wager !== null && h('p.ok', `Your wager: ${money(mine.wager)}`),
      wagerForm(Math.max(0, me.score), 0, (amount) => send({ type: 'wager', amount }), mine.wager));
  }
  if (state.phase === 'finalAnswer') {
    return [h('section.cluecard', h('p.muted', f.category), h('p', f.clue)), h('p.center', countdown(state.endsAt)), answerForm(mine)];
  }
  const result = mine.result === null ? 'Waiting for the verdict…' : mine.result ? `Correct! +${money(mine.wager)}` : `Wrong. ${money(-mine.wager)}`;
  return message(mine.answer ? `“${mine.answer}”` : 'No answer', h('p', result));
}

const renameBox = (me) =>
  h('details', { id: 'rename' }, h('summary', 'Change name'),
    h('form.wager', { onsubmit: (e) => { e.preventDefault(); join(e.target.elements.newname.value); } },
      h('input', { id: 'newname', name: 'newname', maxLength: 24, required: true, 'aria-label': 'New name', value: me.name }),
      h('button', 'Save')));

function render() {
  const me = state?.players.find((p) => p.id === state.me);
  if (!me) return;
  mount(app,
    h('header.me', h('strong', me.name), h('span.score', { class: me.score < 0 ? 'neg' : '' }, money(me.score))),
    h('div.stage', body(me)));
}
