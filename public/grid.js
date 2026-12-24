// The clue grid. Pass onPick to make open clues clickable (host only).

import { h, money } from './lib.js';

export function board(round, onPick) {
  const rows = Math.max(...round.categories.map((c) => c.clues.length));
  const cells = [];
  round.categories.forEach((c, cat) => cells.push(h('div.cat', { style: `grid-column:${cat + 1};grid-row:1` }, c.name)));
  round.categories.forEach((c, cat) => {
    for (let row = 0; row < rows; row++) {
      const q = c.clues[row];
      const open = q?.open;
      cells.push(h(onPick && open ? 'button.cell' : 'div.cell', {
        style: `grid-column:${cat + 1};grid-row:${row + 2}`,
        class: open ? '' : 'used',
        ...(onPick && open && { onclick: () => onPick(cat, row), 'aria-label': `${c.name} for ${q.value}` }),
      }, open ? money(q.value) : '', open && q.dailyDouble && h('small', 'DD')));
    }
  });
  const el = h('div.board', cells);
  el.style.setProperty('--cols', round.categories.length);
  el.style.setProperty('--rows', rows);
  return el;
}
