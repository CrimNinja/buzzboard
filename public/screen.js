// The big screen: what everyone sees on the projector or in the screen share. It never holds secrets.

import { connect, countdown, h, money, mount, nameOf, playSounds } from './lib.js';
import { board } from './grid.js';
import { qrSvg } from './qr.js';

const app = document.getElementById('app');
const button = document.getElementById('fullscreen');
let state = null;

connect(() => ({ role: 'screen' }), (m) => {
  if (m.type !== 'state') return;
  playSounds(state, m.state);
  state = m.state;
  render();
});

button.onclick = () => document.documentElement.requestFullscreen?.().catch(() => {});
document.addEventListener('fullscreenchange', () => (button.hidden = Boolean(document.fullscreenElement)));

const bareUrl = () => state.joinUrl?.replace(/^https?:\/\//, '');

function lobby() {
  return h('section.lobby',
    h('div', h('h1.logo', 'Buzzboard'), h('p.lead', 'Scan with your phone to join'), state.joinUrl && h('p.url', bareUrl()),
      !state.joinUrl && h('p', 'No network found. Connect this computer to Wi-Fi.')),
    state.joinUrl && qrSvg(state.joinUrl),
    h('ul.names', state.players.map((p) => h('li', { class: p.connected ? '' : 'away' }, p.name))));
}

function clue() {
  const c = state.current;
  if (state.phase === 'wager') {
    return h('section.clue.dd', h('h1', 'Daily Double!'), h('p.cat', c.category), c.buzzed && h('p', `${nameOf(state, c.buzzed)} is choosing a wager`));
  }
  const status = {
    clue: null,
    open: h('p.status.go', 'Buzz now!'),
    buzzed: h('p.status', nameOf(state, c.buzzed), ' ', countdown(state.endsAt)),
    reveal: h('p.status.answer', c.answer || 'No answer given'),
  }[state.phase];
  return h('section.clue', { class: c.clue.length > 180 ? 'long' : '' }, h('p.cat', `${c.category} · ${money(c.value)}`), h('p.text', c.clue), status);
}

function final() {
  const f = state.final;
  if (state.phase === 'finalWager') {
    return h('section.clue', h('p.cat', 'Final round'), h('p.text', f.category),
      h('ul.names', f.finalists.map((x) => h('li', { class: x.wagered ? '' : 'away' }, nameOf(state, x.id), x.wagered ? ' ✓' : ' …'))));
  }
  const up = f.finalists.find((x) => x.id === f.up);
  return h('section.clue', h('p.cat', f.category), h('p.text', f.clue),
    state.phase === 'finalAnswer' && h('p.status', countdown(state.endsAt)),
    up && h('p.status', `${nameOf(state, up.id)}: ${up.answer ? `“${up.answer}”` : 'no answer'}`),
    results(f));
}

const results = (f) =>
  h('ul.names', f.finalists.filter((x) => x.result !== null).map((x) =>
    h('li', { class: x.result ? 'right' : 'wrong' }, `${nameOf(state, x.id)} ${x.result ? '+' : '−'}${money(x.wager)}`)));

function over() {
  const ranked = [...state.players].sort((a, b) => b.score - a.score);
  const top = ranked[0]?.score;
  const winners = ranked.filter((p) => p.score === top).map((p) => p.name);
  return h('section.clue.over',
    h('h1', winners.length ? `${winners.join(' & ')} ${winners.length > 1 ? 'win' : 'wins'}!` : 'Game over'),
    state.final?.answer && h('p', `Final answer: ${state.final.answer}`),
    h('ol.ranking', ranked.slice(0, 10).map((p) => h('li', h('span', p.name), h('span', money(p.score))))));
}

function render() {
  document.body.dataset.phase = state.phase;
  const main = state.phase === 'lobby' ? lobby()
    : state.phase === 'board' ? board(state.round)
    : state.phase === 'over' ? over()
    : state.final ? final()
    : clue();
  const showScores = !['lobby', 'over'].includes(state.phase);
  mount(app, main, showScores && h('footer.scores',
    state.players.map((p) => h('div.player', {
      class: [state.current?.buzzed === p.id && 'up', state.current?.attempted.includes(p.id) && 'out', !p.connected && 'away', state.phase === 'board' && state.picker === p.id && 'picker'].filter(Boolean).join(' '),
    }, h('span', p.name), h('strong', { class: p.score < 0 ? 'neg' : '' }, money(p.score)))),
    state.phase === 'board' && state.joinUrl && h('div.joinhint', 'Join: ', bareUrl())));
}
