// Wizard Chess AI vs AI: static file server + optional Gemini move proxy.
// No npm dependencies: runs on any Node.js >= 18 (uses the built-in fetch).
//
// Environment:
//   PORT            port to listen on (default 8080)
//   GEMINI_API_KEY  enables the "Gemini" player; without it only Stockfish is offered
//   GEMINI_MODEL    Gemini model id (default "gemini-flash-latest")

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT) || 8080;
const ROOT = __dirname;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-latest';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

// Only these top-level paths are served; server code and deploy scripts stay private.
const PUBLIC = new Set(['index.html', 'style.css', 'app.js', 'engines.js', 'pieces.js', 'favicon.svg']);

// Simple per-IP limit so a public VM cannot be used to burn the Gemini quota.
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 40;
const hits = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || now - entry.start > RATE_WINDOW_MS) {
    hits.set(ip, { start: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_MAX;
}

setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of hits) if (now - entry.start > RATE_WINDOW_MS) hits.delete(ip);
}, RATE_WINDOW_MS).unref();

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req, limit = 16_384) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function buildPrompt({ fen, side, legal, history }) {
  const colour = side === 'w' ? 'White' : 'Black';
  return [
    `You are a strong chess grandmaster playing ${colour}.`,
    `Current position (FEN): ${fen}`,
    history.length ? `Moves so far (SAN): ${history.join(' ')}` : 'This is the first move of the game.',
    `Legal moves (SAN): ${legal.join(', ')}`,
    'Choose the best move from the legal moves list.',
    'Answer with exactly one move in SAN, copied from the list, and nothing else.',
  ].join('\n');
}

// Pull the first legal move out of the model's answer, tolerating extra words or punctuation.
function pickMove(text, legal) {
  const tokens = text.replace(/[`*"'.,;:!?()[\]]/g, ' ').split(/\s+/).filter(Boolean);
  const bare = (m) => m.replace(/[+#]/g, '');
  for (const token of tokens) {
    const hit = legal.find((m) => m === token || bare(m) === bare(token));
    if (hit) return hit;
  }
  return null;
}

async function askGemini(payload) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: buildPrompt(payload) }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 512 },
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Gemini HTTP ${response.status}: ${detail.slice(0, 300)}`);
  }
  const data = await response.json();
  const parts = data.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => p.text || '').join(' ').trim();
}

async function handleGeminiMove(req, res) {
  if (!GEMINI_API_KEY) return sendJson(res, 503, { error: 'Gemini is not configured on this server' });
  // Behind the local nginx every request comes from loopback; use the client address nginx passes on.
  const peer = req.socket.remoteAddress || 'unknown';
  const forwarded = /^(127\.|::1$|::ffff:127\.)/.test(peer) ? req.headers['x-forwarded-for'] : '';
  const ip = (forwarded && String(forwarded).split(',')[0].trim()) || peer;
  if (rateLimited(ip)) return sendJson(res, 429, { error: 'Too many requests, slow down' });

  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch {
    return sendJson(res, 400, { error: 'Invalid JSON body' });
  }
  const { fen, side, legal, history } = payload || {};
  const validList = (list, max) => Array.isArray(list) && list.length <= max && list.every((m) => typeof m === 'string' && m.length <= 10);
  if (typeof fen !== 'string' || fen.length > 100 || !['w', 'b'].includes(side) || !validList(legal, 300) || legal.length === 0 || !validList(history, 1000)) {
    return sendJson(res, 400, { error: 'Bad move request' });
  }

  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const text = await askGemini({ fen, side, legal, history });
      const move = pickMove(text, legal);
      if (move) return sendJson(res, 200, { move, raw: text.slice(0, 200) });
    }
    return sendJson(res, 502, { error: 'Gemini did not return a legal move' });
  } catch (err) {
    console.error(err.message);
    return sendJson(res, 502, { error: 'Gemini request failed' });
  }
}

function serveStatic(req, res, pathname) {
  const rel = pathname.replace(/^\/+/, '') || 'index.html';
  const allowed = PUBLIC.has(rel) || (rel.startsWith('vendor/') && !rel.includes('..'));
  const file = path.join(ROOT, rel);
  if (!allowed || !file.startsWith(ROOT + path.sep)) {
    res.writeHead(404).end('Not found');
    return;
  }
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404).end('Not found');
      return;
    }
    const ext = path.extname(file);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': rel.startsWith('vendor/') ? 'public, max-age=604800' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  let pathname;
  try {
    // Parse only the path part: a raw URL such as "//" is not valid on its own.
    pathname = decodeURIComponent(new URL(req.url.replace(/^\/+/, '/'), 'http://localhost').pathname);
  } catch {
    return res.writeHead(400).end('Bad request');
  }
  if (pathname === '/api/config' && req.method === 'GET') {
    return sendJson(res, 200, { gemini: Boolean(GEMINI_API_KEY), model: GEMINI_API_KEY ? GEMINI_MODEL : null });
  }
  if (pathname === '/api/gemini-move' && req.method === 'POST') return handleGeminiMove(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end('Method not allowed');
  return serveStatic(req, res, pathname);
});

server.listen(PORT, () => {
  console.log(`Wizard Chess running on http://localhost:${PORT}`);
  console.log(GEMINI_API_KEY ? `Gemini player enabled (model: ${GEMINI_MODEL})` : 'Gemini player disabled (set GEMINI_API_KEY to enable)');
});
