// The game's rules as a plain state machine: no network, no timers, no DOM.
//
// Phases:
//   lobby -> board -> clue -> open -> buzzed -> reveal -> board ...
//                  -> wager (daily double) -> buzzed -> reveal
//   board -> finalWager -> finalAnswer -> finalJudge -> over

import { randomUUID } from 'node:crypto';

export class GameError extends Error {}

const EARLY_LOCKOUT_MS = 250;
const HISTORY_LIMIT = 100;
const UNDOABLE = ['phase', 'round', 'used', 'current', 'picker', 'final', 'deadline'];

const DEFAULT_SETTINGS = { answerSeconds: 10, finalSeconds: 45, autoOpen: false };

const fresh = (players = [], settings = DEFAULT_SETTINGS) => ({
  phase: 'lobby',
  board: null,
  round: 0,
  used: [],
  players,
  picker: null,
  current: null,
  final: null,
  deadline: null,
  settings: { ...DEFAULT_SETTINGS, ...settings },
});

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function wholeNumber(v) {
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v);
  if (!Number.isInteger(n)) throw new GameError('Enter a whole number.');
  return n;
}

export class Game {
  constructor(saved, now = Date.now) {
    this.s = saved ?? fresh();
    this.now = now;
    this.history = [];
    this.lockedUntil = new Map();
  }

  // ---------- helpers ----------

  need(...phases) {
    if (!phases.includes(this.s.phase)) throw new GameError('That is not possible right now.');
  }

  player(id) {
    const p = this.s.players.find((x) => x.id === id);
    if (!p) throw new GameError('That player is no longer in the game.');
    return p;
  }

  byToken(token) {
    return this.s.players.find((p) => p.token === token);
  }

  checkpoint() {
    const snap = Object.fromEntries(UNDOABLE.map((k) => [k, structuredClone(this.s[k])]));
    snap.scores = Object.fromEntries(this.s.players.map((p) => [p.id, p.score]));
    this.history.push(snap);
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
  }

  roundData() {
    return this.s.board.rounds[this.s.round];
  }

  currentClue() {
    const { cat, row } = this.s.current;
    return this.roundData().categories[cat].clues[row];
  }

  startAnswerClock() {
    const secs = this.s.settings.answerSeconds;
    this.s.deadline = secs ? this.now() + secs * 1000 : null;
  }

  maxWager(player) {
    if (this.s.phase === 'finalWager') return Math.max(0, player.score);
    const top = Math.max(...this.roundData().categories.flatMap((c) => c.clues.map((q) => q.value)));
    return Math.max(player.score, top);
  }

  // ---------- players ----------

  join(token, name, isConnected = () => false) {
    name = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!name) throw new GameError('Enter a name.');
    if (typeof token !== 'string' || token.length < 16 || token.length > 100) throw new GameError('Reload the page and try again.');
    const mine = this.byToken(token);
    const same = this.s.players.find((p) => p !== mine && p.name.toLowerCase() === name.toLowerCase());
    if (same) {
      // Someone whose phone died or who switched browser gets their score back.
      if (mine || isConnected(same.id)) throw new GameError(`"${name}" is already taken.`);
      same.token = token;
      return same;
    }
    if (mine) {
      mine.name = name;
      return mine;
    }
    if (this.s.players.length >= 100) throw new GameError('The game is full.');
    const p = { id: randomUUID().slice(0, 8), token, name, score: 0 };
    this.s.players.push(p);
    return p;
  }

  buzz(id) {
    const p = this.player(id);
    const now = this.now();
    if (this.s.phase === 'clue') {
      this.lockedUntil.set(id, now + EARLY_LOCKOUT_MS);
      return 'early';
    }
    if (this.s.phase !== 'open' || this.s.current.attempted.includes(id)) return 'ignored';
    if (now < (this.lockedUntil.get(id) ?? 0)) return 'locked';
    this.checkpoint();
    this.s.current.buzzed = p.id;
    this.s.phase = 'buzzed';
    this.startAnswerClock();
    return 'won';
  }

  playerWager(id, amount) {
    if (this.s.phase === 'wager') {
      if (this.s.current.buzzed !== id) throw new GameError('It is not your wager.');
      return this.setWager(amount);
    }
    this.need('finalWager');
    const p = this.player(id);
    if (!this.s.final.finalists.includes(id)) throw new GameError('You are sitting this one out.');
    const n = wholeNumber(amount);
    const max = this.maxWager(p);
    if (n < 0 || n > max) throw new GameError(`Wager between 0 and ${max}.`);
    this.s.final.wagers[id] = n;
  }

  finalAnswer(id, answer) {
    if (this.s.phase !== 'finalAnswer' || !this.s.final.finalists.includes(id)) return;
    this.s.final.answers[id] = String(answer ?? '').slice(0, 200);
  }

  // ---------- host ----------

  start(board) {
    this.need('lobby', 'over');
    if (!board.rounds.some((r) => r.categories.some((c) => c.clues.some((q) => q.clue)))) {
      throw new GameError('This board has no clues yet.');
    }
    const players = this.s.players.map((p) => ({ ...p, score: 0 }));
    this.s = { ...fresh(players, this.s.settings), board, phase: 'board' };
    this.history = [];
  }

  host = {
    toLobby: () => {
      this.s = fresh(this.s.players.map((p) => ({ ...p, score: 0 })), this.s.settings);
      this.history = [];
    },

    settings: (m) => {
      const s = this.s.settings;
      if (m.answerSeconds !== undefined) s.answerSeconds = clamp(wholeNumber(m.answerSeconds), 0, 300);
      if (m.finalSeconds !== undefined) s.finalSeconds = clamp(wholeNumber(m.finalSeconds), 10, 600);
      if (m.autoOpen !== undefined) s.autoOpen = Boolean(m.autoOpen);
    },

    pick: ({ cat, row }) => {
      this.need('board');
      const clue = this.roundData().categories[cat]?.clues[row];
      const key = `${this.s.round}:${cat}:${row}`;
      if (!clue?.clue || this.s.used.includes(key)) throw new GameError('That clue is not available.');
      this.checkpoint();
      this.s.used.push(key);
      this.s.current = { cat, row, value: clue.value, dailyDouble: clue.dailyDouble, attempted: [], buzzed: null };
      this.lockedUntil.clear();
      if (clue.dailyDouble) {
        this.s.phase = 'wager';
        this.s.current.buzzed = this.s.players.some((p) => p.id === this.s.picker) ? this.s.picker : null;
      } else {
        this.s.phase = this.s.settings.autoOpen ? 'open' : 'clue';
      }
    },

    wagerPlayer: ({ id }) => {
      this.need('wager');
      this.s.current.buzzed = this.player(id).id;
    },

    wager: ({ amount }) => this.setWager(amount),

    open: () => {
      this.need('clue');
      this.checkpoint();
      this.s.phase = 'open';
    },

    judge: ({ id, correct }) => {
      if (this.s.phase === 'finalJudge') return this.judgeFinal(id, correct);
      this.need('buzzed');
      const cur = this.s.current;
      // The id guards against a double click judging whoever buzzed next.
      if (cur.buzzed !== id) throw new GameError('Someone else has buzzed since.');
      const p = this.player(id);
      this.checkpoint();
      this.s.deadline = null;
      p.score += correct ? cur.value : -cur.value;
      if (correct) {
        this.s.picker = id;
        this.s.phase = 'reveal';
        return;
      }
      cur.attempted.push(id);
      cur.buzzed = null;
      const anyoneLeft = this.s.players.some((x) => !cur.attempted.includes(x.id));
      this.s.phase = cur.dailyDouble || !anyoneLeft ? 'reveal' : 'open';
    },

    reveal: () => {
      this.need('clue', 'open', 'buzzed');
      this.checkpoint();
      this.s.current.buzzed = null;
      this.s.deadline = null;
      this.s.phase = 'reveal';
    },

    back: () => {
      this.need('reveal');
      this.checkpoint();
      this.s.current = null;
      this.s.phase = 'board';
    },

    nextRound: () => {
      this.need('board');
      if (this.s.round + 1 >= this.s.board.rounds.length) throw new GameError('This is the last round.');
      this.checkpoint();
      this.s.round++;
      // As on TV, whoever is trailing picks first.
      this.s.picker = [...this.s.players].sort((a, b) => a.score - b.score)[0]?.id ?? null;
    },

    startFinal: () => {
      this.need('board');
      if (!this.s.board.final?.clue) throw new GameError('This board has no final question.');
      const finalists = this.s.players.filter((p) => p.score > 0).map((p) => p.id);
      if (!finalists.length) throw new GameError('Nobody has a positive score to wager. You can end the game instead.');
      this.checkpoint();
      this.s.final = { finalists, wagers: {}, answers: {}, results: [] };
      this.s.phase = 'finalWager';
    },

    finalClue: () => {
      this.need('finalWager');
      this.checkpoint();
      this.s.phase = 'finalAnswer';
      this.s.deadline = this.now() + this.s.settings.finalSeconds * 1000;
    },

    finalLock: () => {
      this.need('finalAnswer');
      this.lockFinal();
    },

    end: () => {
      this.need('board');
      this.checkpoint();
      this.s.phase = 'over';
    },

    undo: () => {
      const snap = this.history.pop();
      if (!snap) throw new GameError('Nothing to undo.');
      const { scores, ...rest } = snap;
      // Never throw away what players typed on their phones.
      if (rest.final && this.s.final) {
        rest.final.wagers = this.s.final.wagers;
        rest.final.answers = this.s.final.answers;
      }
      Object.assign(this.s, rest);
      for (const p of this.s.players) if (p.id in scores) p.score = scores[p.id];
      // Don't restore a clock that has already run out.
      if (this.s.phase === 'buzzed') this.startAnswerClock();
      if (this.s.phase === 'finalAnswer') this.s.deadline = this.now() + this.s.settings.finalSeconds * 1000;
      this.dropMissingPlayers();
    },

    score: ({ id, score }) => {
      const p = this.player(id);
      const n = wholeNumber(score);
      this.checkpoint();
      p.score = clamp(n, -1e7, 1e7);
    },

    picker: ({ id }) => {
      this.s.picker = this.player(id).id;
    },

    kick: ({ id }) => {
      this.player(id);
      this.s.players = this.s.players.filter((p) => p.id !== id);
      this.dropMissingPlayers();
    },
  };

  setWager(amount) {
    this.need('wager');
    const cur = this.s.current;
    if (!cur.buzzed) throw new GameError('Choose who found the daily double.');
    const n = wholeNumber(amount);
    const max = this.maxWager(this.player(cur.buzzed));
    if (n < 1 || n > max) throw new GameError(`Wager between 1 and ${max}.`);
    this.checkpoint();
    cur.value = n;
    this.s.phase = 'buzzed';
    this.startAnswerClock();
  }

  lockFinal() {
    this.checkpoint();
    this.s.deadline = null;
    this.s.phase = 'finalJudge';
    // Lowest score first, so the leader is judged last.
    const score = (id) => this.s.players.find((p) => p.id === id)?.score ?? 0;
    this.s.final.finalists.sort((a, b) => score(a) - score(b));
  }

  finalistUp() {
    const f = this.s.final;
    return f.finalists.find((id) => !f.results.some((r) => r.id === id)) ?? null;
  }

  judgeFinal(id, correct) {
    if (this.finalistUp() !== id) throw new GameError('That player has already been judged.');
    this.checkpoint();
    const wager = this.s.final.wagers[id] ?? 0;
    this.player(id).score += correct ? wager : -wager;
    this.s.final.results.push({ id, correct: Boolean(correct), wager });
    if (!this.finalistUp()) this.s.phase = 'over';
  }

  // Keeps the game moving when someone is removed (also after undoing past a removal).
  dropMissingPlayers() {
    const here = new Set(this.s.players.map((p) => p.id));
    if (!here.has(this.s.picker)) this.s.picker = null;
    const cur = this.s.current;
    if (cur?.buzzed && !here.has(cur.buzzed)) {
      cur.buzzed = null;
      if (this.s.phase === 'buzzed') {
        this.s.deadline = null;
        this.s.phase = cur.dailyDouble ? 'reveal' : 'open';
      }
    }
    if (this.s.final) {
      this.s.final.finalists = this.s.final.finalists.filter((id) => here.has(id));
      this.s.final.results = this.s.final.results.filter((r) => here.has(r.id));
      if (this.s.phase === 'finalJudge' && !this.finalistUp()) this.s.phase = 'over';
    }
  }

  // Called when a deadline may have passed. Only the final locks itself;
  // in normal clues the host decides when time is really up.
  tick() {
    if (this.s.phase !== 'finalAnswer' || this.now() < this.s.deadline) return false;
    this.lockFinal();
    return true;
  }

  // ---------- views ----------

  // What a client may see. Answers, daily doubles and other people's wagers go to the host only.
  view(role, playerId = null, isConnected = () => true) {
    const s = this.s;
    const host = role === 'host';
    const v = {
      phase: s.phase,
      title: s.board?.title ?? null,
      picker: s.picker,
      remaining: s.deadline ? Math.max(0, s.deadline - this.now()) : null,
      players: s.players.map((p) => ({ id: p.id, name: p.name, score: p.score, connected: isConnected(p.id) })),
    };

    if (s.board) {
      const round = this.roundData();
      v.round = {
        index: s.round,
        count: s.board.rounds.length,
        name: round.name,
        categories: round.categories.map((c, cat) => ({
          name: c.name,
          clues: c.clues.map((q, row) => ({
            value: q.value,
            open: Boolean(q.clue) && !s.used.includes(`${s.round}:${cat}:${row}`),
            ...(host && { dailyDouble: q.dailyDouble }),
          })),
        })),
      };
      v.hasFinal = Boolean(s.board.final?.clue);
    }

    if (s.current) {
      const q = this.currentClue();
      const cur = s.current;
      v.current = {
        category: this.roundData().categories[cur.cat].name,
        value: cur.value,
        dailyDouble: cur.dailyDouble,
        buzzed: cur.buzzed,
        attempted: cur.attempted,
        clue: s.phase !== 'wager' || host ? q.clue : null,
        answer: s.phase === 'reveal' || host ? q.answer : null,
      };
      if (s.phase === 'wager' && cur.buzzed && (host || cur.buzzed === playerId)) {
        v.current.maxWager = this.maxWager(this.player(cur.buzzed));
      }
    }

    if (s.final) {
      const f = s.final;
      const up = s.phase === 'finalJudge' ? this.finalistUp() : null;
      const shown = (id) => host || id === playerId || id === up || f.results.some((r) => r.id === id);
      v.final = {
        category: s.board.final.category,
        clue: s.phase !== 'finalWager' || host ? s.board.final.clue : null,
        answer: s.phase === 'over' || host ? s.board.final.answer : null,
        up,
        finalists: f.finalists.map((id) => ({
          id,
          wagered: id in f.wagers,
          answered: Boolean(f.answers[id]),
          answer: shown(id) ? f.answers[id] ?? '' : null,
          wager: host || id === playerId || f.results.some((r) => r.id === id) ? f.wagers[id] ?? null : null,
          result: f.results.find((r) => r.id === id)?.correct ?? null,
        })),
      };
    }

    if (role === 'player') v.me = playerId;
    if (host) {
      v.settings = s.settings;
      v.canUndo = this.history.length > 0;
    }
    return v;
  }
}
