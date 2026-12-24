// The host's console: lobby, running the game, judging.

import { board as grid } from './grid.js';
import { createBoards } from './editor.js';
import { connect, countdown, h, money, mount, nameOf, storage, toast } from './lib.js';
import { qrSvg } from './qr.js';

const playEl = document.getElementById('play');
const boardsEl = document.getElementById('boards');

// The key arrives in the link's #fragment, which browsers never send over the network.
const fromLink = new URLSearchParams(location.hash.slice(1)).get('key');
if (fromLink) {
  storage.set('hostKey', fromLink);
  history.replaceState(null, '', location.pathname);
}
const key = fromLink ?? storage.get('hostKey') ?? '';

let state = null;
let chosen = null; // board id picked in the lobby

const send = connect(() => ({ role: 'host', key }), (m) => {
  if (m.type === 'denied') {
    mount(playEl, h('section.message', h('h2', 'This is the host page'),
      h('p', 'Open it with the link shown in the Buzzboard window on the host computer.'),
      h('p', h('a', { href: '/' }, 'Here to play? Join the game'))));
    return;
  }
  if (m.type !== 'state') return;
  if (!state) boards.refresh();
  state = m.state;
  render();
});
const cmd = (name, extra) => send({ type: 'host', cmd: name, ...extra }) || toast('Not connected, try again in a moment.');

const boards = createBoards({
  root: boardsEl,
  key,
  onChange: () => state?.phase === 'lobby' && render(),
  onPlay: (id) => {
    chosen = id;
    show('play');
    if (state?.phase !== 'lobby') toast('Finish the current game first, then this board is ready to start.', 'info');
    render();
  },
});

function show(tab) {
  playEl.hidden = tab !== 'play';
  boardsEl.hidden = tab !== 'boards';
  for (const t of ['play', 'boards']) document.getElementById(`tab-${t}`).setAttribute('aria-pressed', t === tab);
}
document.addEventListener('visibilitychange', () => !document.hidden && state && boards.refresh());
document.getElementById('tab-play').onclick = () => show('play');
document.getElementById('tab-boards').onclick = () => show('boards');
document.getElementById('open-screen').onclick = () => window.open('/screen', 'buzzboard-screen', 'width=1280,height=760');

// A button that asks once more before doing something that can't be undone.
function confirmButton(label, sure, action, cls = 'danger') {
  let armed = false;
  const b = h('button', { type: 'button', class: cls, onclick: () => {
    if (armed) return action();
    armed = true;
    b.textContent = sure;
    setTimeout(() => { armed = false; b.textContent = label; }, 3000);
  } }, label);
  return b;
}

// ---------- lobby ----------

function joinCard() {
  const custom = !state.joinOptions.some((o) => o.url === state.joinUrl);
  return h('section.card.joincard',
    h('h2', 'Players join here'),
    state.joinUrl
      ? [qrSvg(state.joinUrl), h('p.url', state.joinUrl)]
      : h('p.warn', 'No network found. Connect this computer to Wi-Fi.'),
    h('details', { id: 'join-help' }, h('summary', "Phones can't connect? Colleagues remote?"),
      state.joinOptions.length > 1 && h('label', 'Network ',
        h('select', { onchange: (e) => cmd('joinUrl', { url: e.target.value }) },
          custom && h('option', { selected: true, value: state.joinUrl }, 'Custom address'),
          state.joinOptions.map((o) => h('option', { value: o.url, selected: o.url === state.joinUrl }, `${o.name}: ${o.url.replace('http://', '')}`)))),
      h('ul',
        h('li', 'Phones must be on the same Wi-Fi as this computer. Guest networks often block this.'),
        h('li', 'If your computer asked about firewall access for Node.js, it must be allowed.'),
        h('li', 'For remote players or locked-down Wi-Fi, start a tunnel (see the README) and paste its address here:')),
      h('form.row', { onsubmit: (e) => { e.preventDefault(); cmd('joinUrl', { url: e.target.elements.url.value }); } },
        h('input', { id: 'join-url', name: 'url', placeholder: 'https://….trycloudflare.com', 'aria-label': 'Custom join address' }),
        h('button', 'Use'),
        custom && state.joinUrl && h('button', { type: 'button', onclick: () => cmd('joinUrl', { url: '' }) }, 'Reset'))),
    state.joinUrl && h('details', { id: 'remote' }, h('summary', 'Run the game from your own phone'),
      h('p.warn', 'Private: this code gives full control and shows the answers. Do not show it on a shared screen.'),
      qrSvg(`${state.joinUrl}/host#key=${key}`)));
}

function boardPicker() {
  const list = boards.list;
  if (!list.some((b) => b.id === chosen)) chosen = list[0]?.id ?? null;
  return h('section.card',
    h('h2', 'Board'),
    list.length === 0 && h('p', 'No boards yet.'),
    h('div.picklist', list.map((b) => h('label.pick',
      h('input', { type: 'radio', name: 'board', id: `pick-${b.id}`, checked: b.id === chosen, onchange: () => { chosen = b.id; render(); } }),
      h('span', h('strong', b.title), h('small.muted', `${b.rounds} round${b.rounds > 1 ? 's' : ''}, ${b.clues} clues`),
        b.id === chosen && b.problems.length > 0 && h('small.warn', b.problems.join(' · ')))))),
    h('div.row',
      h('button', { type: 'button', onclick: () => boards.pickFile() }, 'Import CSV or JSON'),
      h('button', { type: 'button', onclick: () => { show('boards'); boards.create(); } }, 'New board')));
}

function settingsCard() {
  const s = state.settings;
  const num = (id, label, min) => h('label', label,
    h('input', { id: `set-${id}`, type: 'number', min, value: s[id], onchange: (e) => { const v = e.target.value; e.target.value = e.target.defaultValue; cmd('settings', { [id]: v }); } }));
  return h('section.card',
    h('h2', 'Settings'),
    num('answerSeconds', 'Seconds to answer after buzzing (0 = no clock)', 0),
    num('finalSeconds', 'Seconds for the final question', 10),
    h('label.check', h('input', { type: 'checkbox', id: 'set-auto', checked: s.autoOpen, onchange: (e) => cmd('settings', { autoOpen: e.target.checked }) }),
      'Let players buzz as soon as a clue appears'));
}

function lobby() {
  return h('div.lobbygrid',
    joinCard(),
    h('div.stack', boardPicker(), settingsCard()),
    h('div.stack',
      h('button.primary.big', { type: 'button', disabled: !chosen, onclick: () => cmd('start', { board: chosen }) }, 'Start game'),
      playersCard()));
}

// ---------- in play ----------

function playersCard() {
  const inGame = state.phase !== 'lobby';
  const cur = state.current;
  return h('section.card.players',
    h('h2', `Players (${state.players.length})`),
    !state.players.length && h('p.muted', 'Nobody has joined yet.'),
    h('ul', state.players.map((p) => h('li', { class: [!p.connected && 'away', cur?.buzzed === p.id && 'up', cur?.attempted.includes(p.id) && 'out'].filter(Boolean).join(' ') },
      h('span.pname', p.name, state.phase === 'board' && state.picker === p.id && h('small', ' picks'), !p.connected && h('small', ' offline')),
      inGame && h('input.scorebox', {
        id: `score-${p.id}`, type: 'number', step: 100, value: p.score, 'aria-label': `Score for ${p.name}`,
        onchange: (e) => { const score = e.target.value; e.target.value = e.target.defaultValue; cmd('score', { id: p.id, score }); },
      }),
      state.phase === 'board' && state.picker !== p.id && h('button.small', { type: 'button', title: 'Let this player pick the next clue', onclick: () => cmd('picker', { id: p.id }) }, 'Pick'),
      confirmButton('✕', 'Remove?', () => cmd('kick', { id: p.id }), 'small danger')))));
}

const key_ = (k) => h('kbd', k);

function cluePanel() {
  const c = state.current;
  const actions = {
    clue: [
      h('button.primary.big', { type: 'button', onclick: () => cmd('open') }, 'Open buzzers ', key_('Space')),
      h('button', { type: 'button', onclick: () => cmd('reveal') }, 'Skip, show answer ', key_('R')),
    ],
    open: [
      h('p.status.go', 'Buzzers are open'),
      h('button', { type: 'button', onclick: () => cmd('reveal') }, 'Nobody knows, show answer ', key_('R')),
    ],
    buzzed: [
      h('p.status', nameOf(state, c.buzzed), ' ', countdown(state.endsAt)),
      h('button.good.big', { type: 'button', onclick: () => judge(true) }, 'Right ', key_('Y')),
      h('button.bad.big', { type: 'button', onclick: () => judge(false) }, 'Wrong ', key_('N')),
    ],
    reveal: [h('button.primary.big', { type: 'button', onclick: () => cmd('back') }, 'Back to board ', key_('Space'))],
    wager: wagerControls(c),
  }[state.phase];
  return h('section.card.cluepanel',
    h('p.cat', `${c.category} · ${c.dailyDouble && state.phase === 'wager' ? 'Daily Double' : money(c.value)}`),
    h('p.text', c.clue),
    h('p.answer', h('small', 'Answer (only you see this)'), c.answer || '(none given)'),
    h('div.actions', actions));
}

function wagerControls(c) {
  return [
    h('p.muted', 'Nobody else sees the clue until the wager is in.'),
    h('label', 'Who found it? ', h('select', { onchange: (e) => cmd('wagerPlayer', { id: e.target.value }) },
      !c.buzzed && h('option', { value: '', selected: true, disabled: true }, 'Choose a player'),
      state.players.map((p) => h('option', { value: p.id, selected: p.id === c.buzzed }, p.name)))),
    c.buzzed && h('form.row', { onsubmit: (e) => { e.preventDefault(); cmd('wager', { amount: e.target.elements.amount.value }); } },
      h('input', { id: 'dd-wager', name: 'amount', type: 'number', min: 1, max: c.maxWager, required: true, placeholder: `1–${c.maxWager}`, 'aria-label': 'Wager' }),
      h('button.primary', 'Set wager'),
      h('span.muted', 'or they enter it on their phone')),
  ];
}

const judge = (correct) => {
  const id = state.current?.buzzed ?? state.final?.up;
  if (id) cmd('judge', { id, correct });
};

function finalPanel() {
  const f = state.final;
  const up = f.finalists.find((x) => x.id === f.up);
  const note = (x) =>
    state.phase === 'finalWager' ? (x.wagered ? money(x.wager) : 'no wager yet')
    : state.phase === 'finalAnswer' ? (x.answer || '…')
    : `${x.answer || 'no answer'} (${money(x.wager ?? 0)})${x.result === null ? '' : x.result ? ' ✓' : ' ✗'}`;
  return h('section.card.cluepanel',
    h('p.cat', `Final round: ${f.category}`),
    h('p.text', f.clue),
    h('p.answer', h('small', 'Answer (only you see this)'), f.answer || '(none given)'),
    h('ul.finalists', f.finalists.map((x) => h('li', { class: x.id === f.up ? 'up' : '' }, h('strong', nameOf(state, x.id)), ' ', note(x)))),
    h('div.actions',
      state.phase === 'finalWager' && h('button.primary.big', { type: 'button', onclick: () => cmd('finalClue') },
        f.finalists.every((x) => x.wagered) ? 'Show the question ' : 'Show the question (missing wagers count as $0) ', key_('Space')),
      state.phase === 'finalAnswer' && [h('p.status', countdown(state.endsAt)), h('button', { type: 'button', onclick: () => cmd('finalLock') }, 'Stop the clock now')],
      up && [
        h('p.status', nameOf(state, up.id)),
        h('button.good.big', { type: 'button', onclick: () => judge(true) }, 'Right ', key_('Y')),
        h('button.bad.big', { type: 'button', onclick: () => judge(false) }, 'Wrong ', key_('N')),
      ]));
}

function boardPanel() {
  const r = state.round;
  const left = r.categories.reduce((n, c) => n + c.clues.filter((q) => q.open).length, 0);
  const last = r.index + 1 >= r.count;
  const cls = left ? '' : 'primary';
  return h('div.stack',
    h('div.row', h('h2', r.count > 1 ? `${r.name} (${r.index + 1} of ${r.count})` : r.name), h('span.muted', left ? 'Click the clue your player picks.' : 'All clues played.'),
      h('span.grow'),
      !last && h('button', { type: 'button', class: cls, onclick: () => cmd('nextRound') }, 'Next round →'),
      state.hasFinal && h('button', { type: 'button', class: last ? cls : '', onclick: () => cmd('startFinal') }, 'Final round →'),
      h('button', { type: 'button', class: last && !state.hasFinal ? cls : '', onclick: () => cmd('end') }, 'End game')),
    grid(r, (cat, row) => cmd('pick', { cat, row })));
}

function overPanel() {
  const ranked = [...state.players].sort((a, b) => b.score - a.score);
  return h('section.card', h('h2', 'Final scores'),
    h('ol.ranking', ranked.map((p) => h('li', h('span', p.name), h('span', money(p.score))))),
    h('button.primary.big', { type: 'button', onclick: () => cmd('toLobby') }, 'Play again with the same players'));
}

function render() {
  if (!state) return;
  if (state.phase === 'lobby') return mount(playEl, lobby());
  const main = state.phase === 'board' ? boardPanel()
    : state.phase === 'over' ? overPanel()
    : state.final ? finalPanel()
    : cluePanel();
  mount(playEl, h('div.gamegrid',
    h('div', main),
    h('aside.stack',
      playersCard(),
      h('div.row',
        h('button', { type: 'button', disabled: !state.canUndo, onclick: () => cmd('undo') }, '↶ Undo'),
        state.phase !== 'over' && confirmButton('Abandon game', 'Really? Scores are lost', () => cmd('toLobby'))),
      h('details', { id: 'late' }, h('summary', 'Someone joining late?'), state.joinUrl && [qrSvg(state.joinUrl), h('p.url', state.joinUrl)]))));
}

addEventListener('keydown', (e) => {
  if (!state || playEl.hidden || e.repeat || e.altKey || e.target.closest?.('input, textarea, select, dialog')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') {
    e.preventDefault();
    if (state.canUndo) cmd('undo');
    return;
  }
  if (e.ctrlKey || e.metaKey) return;
  const next = { clue: 'open', reveal: 'back', finalWager: 'finalClue' }[state.phase];
  if (k === ' ' && next) cmd(next);
  else if (k === 'r' && ['clue', 'open'].includes(state.phase)) cmd('reveal');
  else if (k === 'y' && ['buzzed', 'finalJudge'].includes(state.phase)) judge(true);
  else if (k === 'n' && ['buzzed', 'finalJudge'].includes(state.phase)) judge(false);
  else return;
  e.preventDefault(); // also stops Space from pressing whichever button has focus
});
