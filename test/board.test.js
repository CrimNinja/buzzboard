import test from 'node:test';
import assert from 'node:assert/strict';
import { boardFromCsv, boardFromFile, boardToCsv, normalizeBoard, parseCsv, boardProblems, blankBoard } from '../public/board.js';

const bytes = (s) => new TextEncoder().encode(s);

test('CSV: quotes, embedded newlines and commas', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, ""y""","line1\nline2"\r\n'), [['a', 'b'], ['x, "y"', 'line1\nline2']]);
  assert.throws(() => parseCsv('a,b\n"oops,1'), /never closed/);
});

test('CSV: builds rounds, sorts values, reads final and daily double', () => {
  const b = boardFromCsv(
    'Round,Category,Value,Clue,Answer,Daily Double\n1,Pets,$400,Barks,Dog,yes\n1,Pets,$200,Meows,Cat,\n2,Space,400,Red planet,Mars,\nFinal,Math,,1+1,2,',
    'T',
  );
  assert.equal(b.rounds.length, 2);
  assert.deepEqual(b.rounds[0].categories[0].clues.map((c) => [c.value, c.answer, c.dailyDouble]), [[200, 'Cat', false], [400, 'Dog', true]]);
  assert.deepEqual(b.final, { category: 'Math', clue: '1+1', answer: '2' });
});

test('CSV: semicolon files from European Excel, and default values', () => {
  const b = boardFromCsv('category;question;answer\nPets;Meows, loudly;Cat\nPets;Barks;Dog', 'T');
  assert.deepEqual(b.rounds[0].categories[0].clues.map((c) => [c.value, c.clue]), [[200, 'Meows, loudly'], [400, 'Barks']]);
});

test('CSV: names missing columns', () => {
  assert.throws(() => boardFromCsv('category,foo\nx,y', 'T'), /Missing: clue, answer/);
});

test('CSV round trip keeps the board', () => {
  const b = boardFromCsv('round,category,value,clue,answer,dd\n1,"A, B",200,"say ""hi""",x,yes\nFinal,F,,q,a,', 'T');
  assert.deepEqual(boardFromFile('T.csv', bytes(boardToCsv(b))), b);
});

test('files: windows-1252 fallback and title from filename', () => {
  const src = 'category,clue,answer\nFood,Coffee shop,Caf\u00e9';
  const b = boardFromFile('team_quiz.csv', Uint8Array.from(src, (c) => c.charCodeAt(0)));
  assert.equal(b.title, 'Team quiz');
  assert.equal(b.rounds[0].categories[0].clues[0].answer, 'Caf\u00e9');
});

test('JSON: accepts shorthand and aliases, rejects junk clearly', () => {
  const b = normalizeBoard({ title: 'Q', categories: [{ category: 'A', questions: [{ question: 'q', answer: 0, points: '100' }] }] });
  assert.deepEqual(b.rounds[0], { name: 'Round 1', categories: [{ name: 'A', clues: [{ value: 100, clue: 'q', answer: '0', dailyDouble: false }] }] });
  assert.throws(() => boardFromFile('x.json', bytes('{oops')), /not valid JSON/);
  assert.throws(() => normalizeBoard({ hello: 1 }), /No "rounds"/);
  assert.throws(() => normalizeBoard({ rounds: [null] }), /no categories/);
});

test('blank boards survive normalising and report problems', () => {
  const b = blankBoard();
  assert.deepEqual(normalizeBoard(b), b);
  assert.ok(boardProblems(b).some((p) => /30 blank clues/.test(p)));
});
