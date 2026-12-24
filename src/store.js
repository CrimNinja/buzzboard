// Everything on disk lives in data/: boards/*.json, session.json and host-key.txt.

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { boardFromFile, boardProblems, normalizeBoard, playableClues } from '../public/board.js';

// Write then rename, so a crash can't leave a half-written file behind.
function writeFile(file, content) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

export class Store {
  constructor(dir, samplesDir) {
    this.dir = dir;
    this.boards = path.join(dir, 'boards');
    const firstRun = !fs.existsSync(this.boards);
    fs.mkdirSync(this.boards, { recursive: true });
    if (firstRun && samplesDir && fs.existsSync(samplesDir)) {
      for (const f of fs.readdirSync(samplesDir)) this.saveBoard(null, boardFromFile(f, fs.readFileSync(path.join(samplesDir, f))));
    }
  }

  hostKey() {
    const file = path.join(this.dir, 'host-key.txt');
    if (fs.existsSync(file)) {
      const key = fs.readFileSync(file, 'utf8').trim();
      if (key.length >= 16) return key;
    }
    const key = randomBytes(12).toString('base64url');
    writeFile(file, key);
    return key;
  }

  boardFile(id) {
    if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(id)) return null;
    return path.join(this.boards, `${id}.json`);
  }

  listBoards() {
    const out = [];
    for (const f of fs.readdirSync(this.boards)) {
      const id = f.replace(/\.json$/, '');
      if (!f.endsWith('.json') || !this.boardFile(id)) continue;
      try {
        const board = this.readBoard(id);
        out.push({
          id,
          title: board.title,
          rounds: board.rounds.length,
          clues: playableClues(board),
          problems: boardProblems(board),
          modified: fs.statSync(path.join(this.boards, f)).mtimeMs,
        });
      } catch (e) {
        console.warn(`Skipping unreadable board ${f}: ${e.message}`);
      }
    }
    return out.sort((a, b) => b.modified - a.modified);
  }

  readBoard(id) {
    const file = this.boardFile(id);
    if (!file || !fs.existsSync(file)) return null;
    return normalizeBoard(JSON.parse(fs.readFileSync(file, 'utf8')));
  }

  // Pass id = null to create a new board; its id comes from the title.
  saveBoard(id, raw) {
    const board = normalizeBoard(raw);
    if (!id) {
      const slug = board.title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'board';
      id = slug;
      for (let n = 2; fs.existsSync(this.boardFile(id)); n++) id = `${slug}-${n}`;
    }
    const file = this.boardFile(id);
    if (!file) return null;
    writeFile(file, JSON.stringify(board, null, 2));
    return id;
  }

  deleteBoard(id) {
    const file = this.boardFile(id);
    if (file) fs.rmSync(file, { force: true });
  }

  loadSession() {
    const file = path.join(this.dir, 'session.json');
    if (!fs.existsSync(file)) return null;
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      console.warn('The saved game could not be read, starting fresh.');
      return null;
    }
  }

  saveSession(state) {
    writeFile(path.join(this.dir, 'session.json'), JSON.stringify(state));
  }
}
