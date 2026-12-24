import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { normalizeBoard } from '../public/board.js';

const board = () => normalizeBoard({
  title: 'T',
  rounds: [
    { categories: [{ name: 'A', clues: [{ value: 200, clue: 'q1', answer: 'SECRET1' }, { value: 400, clue: 'q2', answer: 'SECRET2', dailyDouble: true }, { value: 600, clue: '' }] }] },
    { categories: [{ name: 'B', clues: [{ value: 400, clue: 'q3', answer: 'SECRET3' }] }] },
  ],
  final: { category: 'F', clue: 'FINALCLUE', answer: 'SECRETF' },
});

function setup() {
  const clock = { t: 1000 };
  const g = new Game(null, () => clock.t);
  const ann = g.join('a'.repeat(16), 'Ann').id;
  const bob = g.join('b'.repeat(16), 'Bob').id;
  g.start(board());
  const score = (id) => g.player(id).score;
  return { g, clock, ann, bob, score };
}

test('first buzz wins; a wrong answer reopens for the others only', () => {
  const { g, ann, bob, score } = setup();
  g.host.pick({ cat: 0, row: 0 });
  g.host.open();
  assert.equal(g.buzz(ann), 'won');
  assert.equal(g.buzz(bob), 'ignored');
  g.host.judge({ id: ann, correct: false });
  assert.equal(score(ann), -200);
  assert.equal(g.s.phase, 'open');
  assert.equal(g.buzz(ann), 'ignored');
  assert.equal(g.buzz(bob), 'won');
  assert.throws(() => g.host.judge({ id: ann, correct: false }), /Someone else/);
  g.host.judge({ id: bob, correct: true });
  assert.equal(score(bob), 200);
  assert.equal(g.s.picker, bob);
  assert.equal(g.s.phase, 'reveal');
});

test('everyone wrong reveals the answer', () => {
  const { g, ann, bob } = setup();
  g.host.pick({ cat: 0, row: 0 });
  g.host.open();
  for (const id of [ann, bob]) { g.buzz(id); g.host.judge({ id, correct: false }); }
  assert.equal(g.s.phase, 'reveal');
});

test('buzzing early locks you out briefly', () => {
  const { g, clock, ann, bob } = setup();
  g.host.pick({ cat: 0, row: 0 });
  assert.equal(g.buzz(ann), 'early');
  g.host.open();
  assert.equal(g.buzz(ann), 'locked');
  clock.t += 250;
  assert.equal(g.buzz(ann), 'won');
  assert.equal(g.buzz(bob), 'ignored');
});

test('used and blank clues cannot be picked', () => {
  const { g } = setup();
  g.host.pick({ cat: 0, row: 0 });
  g.host.reveal();
  g.host.back();
  assert.throws(() => g.host.pick({ cat: 0, row: 0 }), /not available/);
  assert.throws(() => g.host.pick({ cat: 0, row: 2 }), /not available/);
  assert.throws(() => g.host.pick({ cat: 9, row: 0 }), /not available/);
});

test('daily double: wager limits, no reopening', () => {
  const { g, ann, bob, score } = setup();
  g.host.pick({ cat: 0, row: 1 });
  assert.equal(g.s.phase, 'wager');
  assert.throws(() => g.host.wager({ amount: 100 }), /Choose who/);
  g.host.wagerPlayer({ id: ann });
  assert.throws(() => g.playerWager(bob, 5), /not your/);
  assert.throws(() => g.playerWager(ann, 601), /between 1 and 600/);
  assert.throws(() => g.playerWager(ann, ''), /whole number/);
  g.playerWager(ann, 500);
  g.host.judge({ id: ann, correct: false });
  assert.equal(score(ann), -500);
  assert.equal(g.s.phase, 'reveal');
});

test('undo restores scores and phase, and keeps late joiners', () => {
  const { g, ann, score } = setup();
  g.host.pick({ cat: 0, row: 0 });
  g.host.open();
  g.buzz(ann);
  g.host.judge({ id: ann, correct: true });
  const cy = g.join('c'.repeat(16), 'Cy').id;
  g.host.undo();
  assert.equal(score(ann), 0);
  assert.equal(g.s.phase, 'buzzed');
  assert.ok(g.player(cy));
  g.host.undo(); g.host.undo(); g.host.undo();
  assert.equal(g.s.phase, 'board');
  g.host.pick({ cat: 0, row: 0 });
});

test('final: wagers, timer lock, judging order and result', () => {
  const { g, clock, ann, bob, score } = setup();
  g.host.score({ id: ann, score: 1000 });
  assert.throws(() => { g.host.score({ id: bob, score: 'x' }); }, /whole number/);
  g.host.score({ id: bob, score: 300 });
  g.host.startFinal();
  assert.throws(() => g.playerWager(bob, 301), /between 0 and 300/);
  g.playerWager(bob, 300);
  g.playerWager(ann, 100);
  g.host.finalClue();
  g.finalAnswer(bob, 'x');
  clock.t += 44_000;
  assert.equal(g.tick(), false);
  clock.t += 1000;
  assert.equal(g.tick(), true);
  g.finalAnswer(bob, 'too late');
  assert.equal(g.s.final.answers[bob], 'x');
  assert.equal(g.finalistUp(), bob);
  g.host.judge({ id: bob, correct: true });
  g.host.judge({ id: ann, correct: false });
  assert.deepEqual([score(ann), score(bob), g.s.phase], [900, 600, 'over']);
});

test('final needs someone with a positive score', () => {
  const { g } = setup();
  assert.throws(() => g.host.startFinal(), /positive score/);
});

test('answers and secrets never reach screens or players early', () => {
  const { g, ann, bob } = setup();
  const leak = () => JSON.stringify([g.view('screen'), g.view('player', ann)]);
  const secret = /SECRET|aaaaaaaa|bbbbbbbb/;
  assert.doesNotMatch(leak(), secret);
  assert.doesNotMatch(leak(), /dailyDouble/);
  g.host.pick({ cat: 0, row: 1 });
  g.host.wagerPlayer({ id: ann });
  assert.doesNotMatch(leak(), /q2|SECRET/);
  g.host.wager({ amount: 500 });
  assert.match(leak(), /q2/);
  assert.doesNotMatch(leak(), secret);
  g.host.judge({ id: ann, correct: true });
  assert.match(leak(), /SECRET2/);
  g.host.back();
  g.host.score({ id: bob, score: 500 });
  g.host.startFinal();
  assert.doesNotMatch(leak(), /FINALCLUE|SECRETF/);
  g.playerWager(bob, 432);
  g.host.finalClue();
  g.finalAnswer(bob, 'bobs guess');
  assert.doesNotMatch(leak(), /432|bobs guess|SECRETF/);
});

test('rejoining: same phone, new phone, and name clashes', () => {
  const { g, ann } = setup();
  g.player(ann).score = 700;
  assert.equal(g.join('a'.repeat(16), 'Annie').id, ann);
  assert.throws(() => g.join('z'.repeat(16), 'annie', () => true), /taken/);
  const back = g.join('z'.repeat(16), 'annie', () => false);
  assert.deepEqual([back.id, back.score], [ann, 700]);
});

test('removing the player who is up does not stall the game', () => {
  const { g, ann, bob } = setup();
  g.host.pick({ cat: 0, row: 0 });
  g.host.open();
  g.buzz(ann);
  g.host.kick({ id: ann });
  assert.equal(g.s.phase, 'open');
  assert.equal(g.buzz(bob), 'won');
});

test('state survives a save and reload', () => {
  const { g, ann } = setup();
  g.host.pick({ cat: 0, row: 0 });
  const g2 = new Game(JSON.parse(JSON.stringify(g.s)));
  g2.host.open();
  assert.equal(g2.buzz(ann), 'won');
});
