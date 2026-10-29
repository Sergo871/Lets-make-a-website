// Players that pick moves for one side. Each exposes getMove(game) -> Promise<{ from, to, promotion }>
// where `game` is a chess.js instance. Stockfish runs in the browser; Gemini goes through server.js.

const STOCKFISH_URL = 'vendor/stockfish-19-lite-single.js';

export class StockfishPlayer {
  constructor(level) {
    this.level = level; // 0..20, Stockfish "Skill Level"
    this.worker = null;
    this.ready = null;
    this.listeners = new Set();
  }

  start() {
    if (this.ready) return this.ready;
    this.worker = new Worker(STOCKFISH_URL);
    this.worker.onmessage = (e) => {
      const line = typeof e.data === 'string' ? e.data : '';
      for (const fn of this.listeners) fn(line);
    };
    this.ready = (async () => {
      await this.command('uci', (l) => l === 'uciok');
      this.send(`setoption name Skill Level value ${this.level}`);
      this.send('ucinewgame');
      await this.command('isready', (l) => l === 'readyok');
    })();
    return this.ready;
  }

  send(cmd) {
    this.worker.postMessage(cmd);
  }

  command(cmd, isDone) {
    return new Promise((resolve) => {
      const fn = (line) => {
        if (isDone(line)) {
          this.listeners.delete(fn);
          resolve(line);
        }
      };
      this.listeners.add(fn);
      this.send(cmd);
    });
  }

  setLevel(level) {
    this.level = level;
    if (this.worker) this.send(`setoption name Skill Level value ${level}`);
  }

  async getMove(game) {
    await this.start();
    // A search abandoned by pause/new game must finish first, or its stale bestmove would answer this one.
    await this.searching;
    this.send(`position fen ${game.fen()}`);
    // Lower levels think for less time so weak players also feel quick.
    const movetime = 150 + this.level * 60;
    this.searching = this.command(`go movetime ${movetime}`, (l) => l.startsWith('bestmove'));
    const line = await this.searching;
    const uci = line.split(' ')[1];
    if (!uci || uci === '(none)') throw new Error('Stockfish found no move');
    return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
  }

  // Ends the current search early; its bestmove is then ignored by the caller.
  halt() {
    if (this.worker) this.send('stop');
  }

  stop() {
    if (this.worker) this.worker.terminate();
    this.worker = null;
    this.ready = null;
    this.searching = null;
    this.listeners.clear();
  }
}

export class GeminiPlayer {
  constructor() {
    this.lastComment = '';
  }

  async getMove(game) {
    const legal = game.moves();
    const response = await fetch('api/gemini-move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fen: game.fen(), side: game.turn(), legal, history: game.history() }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.move) throw new Error(data.error || `Gemini error ${response.status}`);
    const move = game.moves({ verbose: true }).find((m) => m.san === data.move);
    if (!move) throw new Error('Gemini returned an illegal move');
    return { from: move.from, to: move.to, promotion: move.promotion };
  }

  halt() {}

  stop() {}
}

export async function fetchServerConfig() {
  try {
    const response = await fetch('api/config');
    if (!response.ok) return { gemini: false };
    return await response.json();
  } catch {
    return { gemini: false };
  }
}
