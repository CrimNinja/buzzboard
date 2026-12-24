// Board format: parsing, normalising and exporting. Shared by server and browser.
//
// { title, rounds: [{ name, categories: [{ name, clues: [{ value, clue, answer, dailyDouble }] }] }],
//   final: { category, clue, answer } | null }

export class BoardError extends Error {}

const MAX_CATEGORIES = 12;
const MAX_CLUES = 12;

const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

const first = (obj, keys) => {
  for (const k of keys) if (text(obj[k])) return text(obj[k]);
  return '';
};

const truthy = (v) => v === true || /^(1|y|yes|true|x|dd)$/i.test(text(v));

// "$1,000" -> 1000. Returns null when there is no usable number.
export function parseValue(v) {
  const n = Number(text(v).replace(/[^\d.-]/g, '') || NaN);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

export const defaultValue = (roundIndex, row) => (row + 1) * 200 * (roundIndex + 1);

export function blankBoard(title = 'Untitled board', categories = 6, rows = 5) {
  return {
    title,
    rounds: [blankRound(0, categories, rows)],
    final: { category: '', clue: '', answer: '' },
  };
}

export function blankRound(index, categories = 6, rows = 5) {
  return {
    name: `Round ${index + 1}`,
    categories: Array.from({ length: categories }, () => ({
      name: '',
      clues: Array.from({ length: rows }, (_, i) => blankClue(index, i)),
    })),
  };
}

export const blankClue = (roundIndex, row) => ({
  value: defaultValue(roundIndex, row),
  clue: '',
  answer: '',
  dailyDouble: false,
});

function normalizeClue(raw, roundIndex, row) {
  if (!raw || typeof raw !== 'object') raw = {};
  return {
    value: parseValue(raw.value ?? raw.points ?? raw.amount) ?? defaultValue(roundIndex, row),
    clue: first(raw, ['clue', 'question', 'prompt', 'text']),
    answer: first(raw, ['answer', 'response', 'solution']),
    dailyDouble: truthy(raw.dailyDouble ?? raw.daily_double),
  };
}

// Accepts anything board-shaped and returns a clean board. Blank clues are kept:
// a half-finished board must be saveable, and blanks simply can't be picked in play.
export function normalizeBoard(raw, fallbackTitle = 'Untitled board') {
  if (Array.isArray(raw)) raw = { categories: raw };
  if (!raw || typeof raw !== 'object') throw new BoardError('This file does not contain a board.');
  const rawRounds = Array.isArray(raw.rounds) ? raw.rounds : Array.isArray(raw.categories) ? [raw] : null;
  if (!rawRounds?.length) throw new BoardError('No "rounds" or "categories" list found in this file.');

  const rounds = rawRounds.map((round, r) => {
    const cats = Array.isArray(round) ? round : round?.categories;
    if (!Array.isArray(cats) || !cats.length) throw new BoardError(`Round ${r + 1} has no categories.`);
    if (cats.length > MAX_CATEGORIES) throw new BoardError(`Round ${r + 1} has more than ${MAX_CATEGORIES} categories.`);
    return {
      name: (rawRounds.length > 1 || Array.isArray(raw.rounds) ? text(round.name) : '') || `Round ${r + 1}`,
      categories: cats.map((cat, c) => {
        const clues = cat?.clues ?? cat?.questions;
        if (!Array.isArray(clues)) throw new BoardError(`Category ${c + 1} in round ${r + 1} has no "clues" list.`);
        if (clues.length > MAX_CLUES) throw new BoardError(`Category ${c + 1} in round ${r + 1} has more than ${MAX_CLUES} clues.`);
        return {
          name: first(cat, ['name', 'category', 'title']),
          clues: clues.map((clue, i) => normalizeClue(clue, r, i)),
        };
      }),
    };
  });

  let final = null;
  if (raw.final && typeof raw.final === 'object') {
    final = {
      category: first(raw.final, ['category', 'name']),
      clue: first(raw.final, ['clue', 'question', 'prompt', 'text']),
      answer: first(raw.final, ['answer', 'response', 'solution']),
    };
  }
  return { title: text(raw.title) || fallbackTitle, rounds, final };
}

// Things worth telling the host before they play. Nothing here blocks playing.
export function boardProblems(board) {
  const out = [];
  board.rounds.forEach((round) => {
    let blank = 0;
    let noAnswer = 0;
    let unnamed = 0;
    for (const cat of round.categories) {
      if (!cat.name) unnamed++;
      for (const c of cat.clues) {
        if (!c.clue) blank++;
        else if (!c.answer) noAnswer++;
      }
    }
    if (unnamed) out.push(`${round.name}: ${unnamed} unnamed ${unnamed > 1 ? 'categories' : 'category'}`);
    if (blank) out.push(`${round.name}: ${blank} blank clue${blank > 1 ? 's' : ''}`);
    if (noAnswer) out.push(`${round.name}: ${noAnswer} clue${noAnswer > 1 ? 's' : ''} without an answer`);
  });
  if (!board.final?.clue) out.push('No final question');
  return out;
}

export const playableClues = (board) =>
  board.rounds.reduce((n, r) => n + r.categories.reduce((m, c) => m + c.clues.filter((q) => q.clue).length, 0), 0);

// ---------- CSV ----------

// Excel uses ";" in many European locales and tabs when pasting, so sniff the header row.
function sniffDelimiter(src) {
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (const ch of src) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '\n') break;
    else if (!quoted && ch in counts) counts[ch]++;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

export function parseCsv(src) {
  src = src.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const delim = sniffDelimiter(src);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (src[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delim) { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  if (quoted) throw new BoardError('The CSV has an opening quote (") that is never closed.');
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim()));
}

const COLUMNS = {
  round: ['round'],
  category: ['category', 'topic'],
  value: ['value', 'points', 'amount', 'price'],
  clue: ['clue', 'question', 'prompt'],
  answer: ['answer', 'response', 'solution'],
  dailyDouble: ['dailydouble', 'dd', 'double'],
};

export function boardFromCsv(src, title) {
  const [header, ...rows] = parseCsv(src);
  if (!header) throw new BoardError('This CSV is empty.');
  const names = header.map((s) => s.toLowerCase().replace(/[^a-z]/g, ''));
  const col = {};
  for (const [key, aliases] of Object.entries(COLUMNS)) col[key] = names.findIndex((n) => aliases.includes(n));
  const missing = ['category', 'clue', 'answer'].filter((k) => col[k] < 0);
  if (missing.length) {
    throw new BoardError(`The first CSV row must name the columns. Missing: ${missing.join(', ')}.`);
  }

  const rounds = new Map();
  let final = null;
  rows.forEach((row) => {
    const get = (k) => (col[k] < 0 ? '' : text(row[col[k]]));
    const roundName = get('round') || '1';
    if (/^final/i.test(roundName)) {
      if (final) throw new BoardError('The CSV has more than one final question.');
      final = { category: get('category'), clue: get('clue'), answer: get('answer') };
      return;
    }
    const roundKey = roundName.toLowerCase();
    if (!rounds.has(roundKey)) {
      rounds.set(roundKey, { name: /^\d+$/.test(roundName) ? `Round ${roundName}` : roundName, cats: new Map() });
    }
    const { cats } = rounds.get(roundKey);
    const catKey = get('category').toLowerCase();
    if (!cats.has(catKey)) cats.set(catKey, { name: get('category'), clues: [] });
    cats.get(catKey).clues.push({
      value: parseValue(get('value')),
      clue: get('clue'),
      answer: get('answer'),
      dailyDouble: get('dailyDouble'),
    });
  });
  if (!rounds.size) throw new BoardError('The CSV has a header but no clues.');

  const raw = {
    title,
    final,
    rounds: [...rounds.values()].map(({ name, cats }) => ({
      name,
      categories: [...cats.values()].map((cat) => ({
        name: cat.name,
        // Only sort when every value is given; otherwise the file's own order is the best guide.
        clues: cat.clues.every((c) => c.value) ? cat.clues.sort((a, b) => a.value - b.value) : cat.clues,
      })),
    })),
  };
  return normalizeBoard(raw, title);
}

export function boardToCsv(board) {
  const q = (v) => (/[",;\t\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const rows = [['round', 'category', 'value', 'clue', 'answer', 'daily_double']];
  board.rounds.forEach((round) => {
    for (const cat of round.categories) {
      for (const c of cat.clues) rows.push([round.name, cat.name, c.value, c.clue, c.answer, c.dailyDouble ? 'yes' : '']);
    }
  });
  if (board.final?.clue) rows.push(['Final', board.final.category, '', board.final.clue, board.final.answer, '']);
  // The BOM makes Excel read accents correctly.
  return '\uFEFF' + rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}

// ---------- Files ----------

export function decodeText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes); // Excel's plain "CSV" export
  }
}

export function boardFromFile(filename, bytes) {
  const src = decodeText(bytes).replace(/^\uFEFF/, '');
  const name = filename.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
  const title = name ? name[0].toUpperCase() + name.slice(1) : 'Untitled board';
  if (/\.json$/i.test(filename) || /^\s*[{[]/.test(src)) {
    let raw;
    try {
      raw = JSON.parse(src);
    } catch (e) {
      throw new BoardError(`This is not valid JSON: ${e.message}`);
    }
    return normalizeBoard(raw, title);
  }
  return boardFromCsv(src, title);
}
