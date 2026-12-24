// The Boards tab: list, import, export and the board editor. Edits save themselves.

import { blankBoard, blankClue, blankRound, boardFromFile, boardToCsv } from './board.js';
import { h, mount, toast } from './lib.js';

export function createBoards({ root, key, onChange, onPlay }) {
  let list = [];
  let open = null; // { id, board, round }
  let saveTimer = null;
  let status = null;

  async function api(path, method = 'GET', body, keepalive = false) {
    let res;
    try {
      res = await fetch(`/api/boards${path}`, { method, keepalive, headers: { 'x-host-key': key }, body: body && JSON.stringify(body) });
    } catch {
      throw new Error('Cannot reach Buzzboard. Is its window still open?');
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    return data;
  }

  const attempt = (fn) => async (...args) => {
    try {
      return await fn(...args);
    } catch (e) {
      toast(e.message);
    }
  };

  const refresh = attempt(async () => {
    list = await api('');
    if (!open) renderList();
    onChange();
  });

  // ---------- files ----------

  const importFiles = attempt(async (files) => {
    const done = [];
    for (const file of files) {
      try {
        const board = boardFromFile(file.name, new Uint8Array(await file.arrayBuffer()));
        const { id } = await api('', 'POST', board);
        done.push({ id, title: board.title });
      } catch (e) {
        toast(`${file.name}: ${e.message}`);
        break;
      }
    }
    await refresh();
    if (!done.length) return;
    if (done.length === files.length) toast(`Imported ${done.map((d) => `“${d.title}”`).join(', ')}`, 'info');
    if (!open) onPlay(done.at(-1).id);
  });

  function pickFile() {
    const input = h('input', { type: 'file', accept: '.csv,.json,.tsv,.txt', multiple: true, onchange: () => importFiles([...input.files]) });
    input.click();
  }

  addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
  });
  addEventListener('drop', (e) => {
    if (!e.dataTransfer?.files.length) return;
    e.preventDefault();
    importFiles([...e.dataTransfer.files]);
  });

  function download(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    h('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  const exportBoard = attempt(async (id, format) => {
    const board = await api(`/${id}`);
    if (format === 'csv') download(`${id}.csv`, boardToCsv(board), 'text/csv');
    else download(`${id}.json`, JSON.stringify(board, null, 2), 'application/json');
  });

  // ---------- list ----------

  function renderList() {
    mount(root, h('div.stack',
      h('div.row', h('h2', 'Your boards'), h('span.grow'),
        h('button.primary', { type: 'button', onclick: create }, 'New board'),
        h('button', { type: 'button', onclick: pickFile }, 'Import CSV or JSON')),
      h('p.muted', 'You can also drop files anywhere on this page. To write one in Excel, export any board as CSV and use it as a template.'),
      h('div.boardlist', list.map((b) => {
        const del = h('button.danger', { type: 'button', onclick: () => {
          if (del.dataset.armed) return remove(b.id);
          del.dataset.armed = '1';
          del.textContent = 'Delete for good?';
          setTimeout(() => { delete del.dataset.armed; del.textContent = 'Delete'; }, 3000);
        } }, 'Delete');
        return h('section.card',
          h('h3', b.title),
          h('p.muted', `${b.rounds} round${b.rounds > 1 ? 's' : ''}, ${b.clues} clues`),
          b.problems.length > 0 && h('p.warn', b.problems.join(' · ')),
          h('div.row',
            h('button.primary', { type: 'button', onclick: () => onPlay(b.id) }, 'Play'),
            h('button', { type: 'button', onclick: () => edit(b.id) }, 'Edit'),
            h('button', { type: 'button', onclick: () => exportBoard(b.id, 'csv') }, 'CSV'),
            h('button', { type: 'button', onclick: () => exportBoard(b.id, 'json') }, 'JSON'),
            del));
      }))));
  }

  const create = attempt(async () => {
    await leave();
    const { id } = await api('', 'POST', blankBoard());
    await edit(id);
    root.querySelector('#board-title')?.select();
  });

  const edit = attempt(async (id) => {
    open = { id, board: await api(`/${id}`), round: 0 };
    renderEditor();
  });

  const remove = attempt(async (id) => {
    await api(`/${id}`, 'DELETE');
    await refresh();
  });

  // ---------- saving ----------

  function dirty() {
    setStatus('Saving…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 500);
  }

  function setStatus(message) {
    if (status) status.textContent = message;
  }

  async function save(keepalive = false) {
    if (!saveTimer || !open) return true;
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
      await api(`/${open.id}`, 'PUT', open.board, keepalive === true);
      if (!saveTimer) setStatus('All changes saved');
      return true;
    } catch (e) {
      setStatus('Not saved');
      toast(e.message);
      saveTimer ??= setTimeout(save, 3000); // keep trying: the work only exists in this tab
      return false;
    }
  }
  addEventListener('pagehide', () => save(true));

  // Closes the editor once everything is safely stored.
  async function leave() {
    if (!open) return true;
    if (!(await save())) return false;
    open = null;
    await refresh();
    return true;
  }

  // ---------- editor ----------

  const change = (fn) => () => {
    fn();
    dirty();
    renderEditor();
  };

  // An input bound to obj[prop]. Typing never redraws, so focus and cursor stay put.
  const field = (tag, obj, prop, props = {}) =>
    h(tag, { ...props, value: obj[prop], oninput: (e) => { obj[prop] = e.target.value; dirty(); } });

  function renderEditor() {
    const { board } = open;
    open.round = Math.min(open.round, board.rounds.length - 1);
    const round = board.rounds[open.round];
    const rows = Math.max(0, ...round.categories.map((c) => c.clues.length));
    status = h('span.muted', { role: 'status' }, saveTimer ? 'Saving…' : 'All changes saved');

    const cells = [];
    round.categories.forEach((cat, c) => {
      cells.push(h('div.cat', { style: `grid-column:${c + 1};grid-row:1` },
        field('textarea', cat, 'name', { rows: 2, placeholder: `Category ${c + 1}`, 'aria-label': `Name of category ${c + 1}` }),
        round.categories.length > 1 && removeButton('Remove category', cat.name || cat.clues.some((q) => q.clue || q.answer), change(() => round.categories.splice(c, 1)))));
      for (let r = 0; r < rows; r++) {
        const q = cat.clues[r];
        const pos = `grid-column:${c + 1};grid-row:${r + 2}`;
        if (!q) {
          cells.push(h('button.cell.missing', { type: 'button', style: pos, onclick: change(() => { while (cat.clues.length <= r) cat.clues.push(blankClue(open.round, cat.clues.length)); }) }, '+'));
          continue;
        }
        cells.push(h('button.cell', { type: 'button', style: pos, class: q.clue ? (q.answer ? '' : 'partial') : 'empty', onclick: () => editClue(c, r) },
          h('strong', `$${q.value}`, q.dailyDouble && ' DD'),
          h('span', q.clue || 'Add clue'),
          q.answer && h('em', q.answer)));
      }
    });
    const el = h('div.board.editing', cells);
    el.style.setProperty('--cols', round.categories.length);
    el.style.setProperty('--rows', rows);

    mount(root, h('div.stack',
      h('div.row',
        h('button', { type: 'button', onclick: leave }, '← Boards'),
        field('input', board, 'title', { id: 'board-title', class: 'title', 'aria-label': 'Board title' }),
        status,
        h('span.grow'),
        h('button.primary', { type: 'button', onclick: async () => { const { id } = open; if (await leave()) onPlay(id); } }, 'Play this board')),
      h('div.row',
        board.rounds.map((r, i) => h('button', { type: 'button', 'aria-pressed': String(i === open.round), onclick: () => { open.round = i; renderEditor(); } }, r.name)),
        h('button', { type: 'button', onclick: change(() => { board.rounds.push(blankRound(board.rounds.length, round.categories.length, rows)); open.round = board.rounds.length - 1; }) }, '+ Round'),
        h('span.grow'),
        h('button', { type: 'button', disabled: round.categories.length >= 12, onclick: change(() => round.categories.push({ name: '', clues: Array.from({ length: rows || 5 }, (_, i) => blankClue(open.round, i)) })) }, '+ Category'),
        h('button', { type: 'button', disabled: rows >= 12, onclick: change(() => round.categories.forEach((cat) => { while (cat.clues.length <= rows) cat.clues.push(blankClue(open.round, cat.clues.length)); })) }, '+ Row'),
        rows > 1 && removeButton('− Row', round.categories.some((cat) => cat.clues[rows - 1]?.clue), change(() => round.categories.forEach((cat) => (cat.clues.length = Math.min(cat.clues.length, rows - 1))))),
        board.rounds.length > 1 && removeButton('Remove round', true, change(() => board.rounds.splice(open.round, 1)))),
      el,
      finalEditor(board)));
  }

  // Asks again only when there is something to lose.
  function removeButton(label, precious, action) {
    let armed = !precious;
    const b = h('button.small.danger', { type: 'button', onclick: () => {
      if (armed) return action();
      armed = true;
      b.textContent = 'Sure?';
      setTimeout(() => { armed = false; b.textContent = label; }, 3000);
    } }, label);
    return b;
  }

  function finalEditor(board) {
    board.final ??= { category: '', clue: '', answer: '' };
    return h('section.card.finaledit',
      h('h3', 'Final question (optional)'),
      h('label', 'Category', field('input', board.final, 'category')),
      h('label', 'Clue', field('textarea', board.final, 'clue', { rows: 2 })),
      h('label', 'Answer', field('input', board.final, 'answer')));
  }

  function editClue(c, r) {
    const round = open.board.rounds[open.round];
    const dialog = h('dialog.clueedit', { onclose: () => { dialog.remove(); if (open) renderEditor(); } });

    function draw() {
      const cat = round.categories[c];
      const q = cat.clues[r];
      // Down the category, then on to the next one.
      const all = round.categories.flatMap((k, ci) => k.clues.map((_, ri) => [ci, ri]));
      const at = all.findIndex(([ci, ri]) => ci === c && ri === r);
      const go = (step) => {
        if (!all[at + step]) return dialog.close();
        [c, r] = all[at + step];
        draw();
      };
      const clue = field('textarea', q, 'clue', { rows: 4 });
      dialog.replaceChildren(h('form', { onsubmit: (e) => { e.preventDefault(); go(1); }, onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go(1); } } },
        h('h3', `${cat.name || `Category ${c + 1}`} · $${q.value}`),
        h('label', 'Clue (everyone sees this)', clue),
        h('label', 'Answer', field('input', q, 'answer', { autocomplete: 'off' })),
        h('div.row',
          h('label', 'Value', h('input', { type: 'number', min: 1, value: q.value, oninput: (e) => { const n = Math.round(Number(e.target.value)); if (n > 0) { q.value = n; dirty(); } } })),
          h('label.check', h('input', { type: 'checkbox', checked: q.dailyDouble, onchange: (e) => { q.dailyDouble = e.target.checked; dirty(); } }), 'Daily Double')),
        h('div.row',
          h('button', { type: 'button', disabled: at === 0, onclick: () => go(-1) }, '← Previous'),
          h('button.primary', all[at + 1] ? 'Next clue →' : 'Done'),
          h('span.grow'),
          h('button', { type: 'button', onclick: () => dialog.close() }, 'Close'))));
      clue.focus();
    }
    document.body.append(dialog);
    draw();
    dialog.showModal();
  }

  return { refresh, create, pickFile, get list() { return list; } };
}
