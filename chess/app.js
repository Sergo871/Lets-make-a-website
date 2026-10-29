import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { Chess } from './vendor/chess.js';
import { pieceGeometry } from './pieces.js';
import { StockfishPlayer, GeminiPlayer, fetchServerConfig } from './engines.js';

const FILES = 'abcdefgh';
const PIECE_SCALE = 0.82;
const SIDE_NAME = { w: 'Albele', b: 'Negrele' };
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- DOM ----------
const $ = (sel, root = document) => root.querySelector(sel);
const statusEl = $('#status');
const toggleBtn = $('#toggle');
const resetBtn = $('#reset');
const speedInput = $('#speed');
const speedOut = $('#speed-out');
const autoplayInput = $('#autoplay');
const movesEl = $('#moves');
const panelEl = $('.panel');
const playerEls = { w: $('.player[data-side="w"]'), b: $('.player[data-side="b"]') };
const score = { w: 0, b: 0, d: 0 };

// ---------- Renderer, scene, camera ----------
const canvas = $('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07051a);
scene.fog = new THREE.FogExp2(0x07051a, 0.028);

const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
camera.position.set(0, 10.5, 10.5);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.enablePan = false;
controls.minDistance = 7;
controls.maxDistance = 22;
controls.maxPolarAngle = Math.PI * 0.46;
controls.autoRotate = !reducedMotion;
controls.autoRotateSpeed = 0.35;
controls.target.set(0, 0, 0);

// ---------- Lights ----------
scene.add(new THREE.HemisphereLight(0xb9a8ff, 0x140a2e, 0.9));
const moon = new THREE.DirectionalLight(0xdcd6ff, 2.2);
moon.position.set(6, 14, 8);
moon.castShadow = true;
moon.shadow.mapSize.set(2048, 2048);
moon.shadow.camera.left = -7;
moon.shadow.camera.right = 7;
moon.shadow.camera.top = 7;
moon.shadow.camera.bottom = -7;
moon.shadow.bias = -0.0008;
scene.add(moon);
const violetGlow = new THREE.PointLight(0x8b5cf6, 30, 18, 2);
violetGlow.position.set(-5, 3, -5);
scene.add(violetGlow);
const goldGlow = new THREE.PointLight(0xfcd34d, 14, 16, 2);
goldGlow.position.set(5, 2.5, 5);
scene.add(goldGlow);

// ---------- Board ----------
const board = new THREE.Group();
scene.add(board);

function squareToPosition(square) {
  const file = FILES.indexOf(square[0]);
  const rank = Number(square[1]) - 1;
  return new THREE.Vector3(file - 3.5, 0, 3.5 - rank);
}

const lightSquare = new THREE.MeshStandardMaterial({ color: 0xcfc8ef, roughness: 0.35, metalness: 0.1 });
const darkSquare = new THREE.MeshStandardMaterial({ color: 0x2b1f63, roughness: 0.4, metalness: 0.2 });
const squareGeo = new THREE.BoxGeometry(1, 0.14, 1);
for (let f = 0; f < 8; f += 1) {
  for (let r = 0; r < 8; r += 1) {
    const sq = new THREE.Mesh(squareGeo, (f + r) % 2 === 0 ? darkSquare : lightSquare);
    const p = squareToPosition(FILES[f] + (r + 1));
    sq.position.set(p.x, -0.07, p.z);
    sq.receiveShadow = true;
    board.add(sq);
  }
}

const frame = new THREE.Mesh(
  new THREE.BoxGeometry(9.4, 0.36, 9.4),
  new THREE.MeshStandardMaterial({ color: 0x120a2c, roughness: 0.5, metalness: 0.6 }),
);
frame.position.y = -0.25;
frame.receiveShadow = true;
board.add(frame);

const runeEdge = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(9.42, 0.37, 9.42)),
  new THREE.LineBasicMaterial({ color: 0xa78bfa, transparent: true, opacity: 0.8 }),
);
runeEdge.position.y = -0.25;
board.add(runeEdge);

// Floating magic circle under the board.
const circle = new THREE.Mesh(
  new THREE.RingGeometry(7.2, 7.35, 96),
  new THREE.MeshBasicMaterial({ color: 0x8b5cf6, transparent: true, opacity: 0.5, side: THREE.DoubleSide }),
);
circle.rotation.x = -Math.PI / 2;
circle.position.y = -0.6;
scene.add(circle);
const innerCircle = circle.clone();
innerCircle.geometry = new THREE.RingGeometry(6.6, 6.65, 96);
innerCircle.material = circle.material.clone();
innerCircle.material.opacity = 0.35;
scene.add(innerCircle);

function labelTexture(text) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#c4b5fd';
  ctx.font = 'bold 40px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 32, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const labelGeo = new THREE.PlaneGeometry(0.34, 0.34);
for (let i = 0; i < 8; i += 1) {
  const fileLabel = new THREE.Mesh(labelGeo, new THREE.MeshBasicMaterial({ map: labelTexture(FILES[i]), transparent: true }));
  fileLabel.rotation.x = -Math.PI / 2;
  fileLabel.position.set(i - 3.5, -0.06, 4.45);
  board.add(fileLabel);
  const rankLabel = new THREE.Mesh(labelGeo, new THREE.MeshBasicMaterial({ map: labelTexture(String(i + 1)), transparent: true }));
  rankLabel.rotation.x = -Math.PI / 2;
  rankLabel.position.set(-4.45, -0.06, 3.5 - i);
  board.add(rankLabel);
}

// Square highlights for the last move and for check.
function makeHighlight(color) {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.96, 0.96),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.006;
  board.add(mesh);
  return mesh;
}
const fromHighlight = makeHighlight(0xfcd34d);
const toHighlight = makeHighlight(0xfcd34d);
const checkHighlight = makeHighlight(0xef4444);

function placeHighlight(mesh, square, opacity) {
  if (!square) {
    mesh.material.opacity = 0;
    return;
  }
  const p = squareToPosition(square);
  mesh.position.x = p.x;
  mesh.position.z = p.z;
  mesh.material.opacity = opacity;
}

// ---------- Sky: stars and rising sparks ----------
function makeStars() {
  const count = 1800;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    const r = 40 + Math.random() * 40;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(Math.random() * 1.6 - 0.6);
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xe0dbff, size: 0.18, sizeAttenuation: true, fog: false }));
}
const stars = makeStars();
scene.add(stars);

const SPARK_COUNT = 260;
const sparkPositions = new Float32Array(SPARK_COUNT * 3);
const sparkSpeeds = new Float32Array(SPARK_COUNT);
function resetSpark(i, randomHeight) {
  const a = Math.random() * Math.PI * 2;
  const r = 4.8 + Math.random() * 3;
  sparkPositions[i * 3] = Math.cos(a) * r;
  sparkPositions[i * 3 + 1] = randomHeight ? Math.random() * 6 - 0.5 : -0.5;
  sparkPositions[i * 3 + 2] = Math.sin(a) * r;
  sparkSpeeds[i] = 0.004 + Math.random() * 0.012;
}
for (let i = 0; i < SPARK_COUNT; i += 1) resetSpark(i, true);
const sparkGeo = new THREE.BufferGeometry();
sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3));
const sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({
  color: 0xc4b5fd, size: 0.07, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false,
}));
scene.add(sparks);

// Short-lived burst of particles, used when a piece is captured.
const bursts = [];
function spawnBurst(position, color) {
  const n = 60;
  const pos = new Float32Array(n * 3);
  const vel = [];
  for (let i = 0; i < n; i += 1) {
    pos[i * 3] = position.x;
    pos[i * 3 + 1] = 0.5;
    pos[i * 3 + 2] = position.z;
    vel.push(new THREE.Vector3((Math.random() - 0.5) * 0.08, Math.random() * 0.09 + 0.02, (Math.random() - 0.5) * 0.08));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const points = new THREE.Points(geo, new THREE.PointsMaterial({
    color, size: 0.09, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  scene.add(points);
  bursts.push({ points, vel, life: 1 });
}

// ---------- Pieces ----------
const materials = {
  w: new THREE.MeshPhysicalMaterial({
    color: 0xeef0ff, roughness: 0.18, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.1,
    emissive: 0x6d7cff, emissiveIntensity: 0.08,
  }),
  b: new THREE.MeshPhysicalMaterial({
    color: 0x24104f, roughness: 0.2, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.15,
    emissive: 0x7c3aed, emissiveIntensity: 0.22,
  }),
};

const pieces = new Map(); // square -> mesh

function createPiece(type, color, square) {
  const mesh = new THREE.Mesh(pieceGeometry(type), materials[color]);
  mesh.scale.setScalar(PIECE_SCALE);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (type === 'n') mesh.rotation.y = color === 'w' ? Math.PI / 2 : -Math.PI / 2;
  mesh.userData = { type, color };
  mesh.position.copy(squareToPosition(square));
  scene.add(mesh);
  pieces.set(square, mesh);
  return mesh;
}

function disposePiece(mesh) {
  scene.remove(mesh);
  if (mesh.material !== materials.w && mesh.material !== materials.b) mesh.material.dispose();
}

// Rebuild every mesh from the game state; used on new games and as a safety net after moves.
function syncPieces(game) {
  for (const mesh of pieces.values()) disposePiece(mesh);
  pieces.clear();
  for (const row of game.board()) {
    for (const cell of row) if (cell) createPiece(cell.type, cell.color, cell.square);
  }
}

function boardMatches(game) {
  for (const row of game.board()) {
    for (const cell of row) {
      const mesh = cell && pieces.get(cell.square);
      if (cell && (!mesh || mesh.userData.type !== cell.type || mesh.userData.color !== cell.color)) return false;
    }
  }
  return pieces.size === game.board().flat().filter(Boolean).length;
}

// ---------- Animation helpers ----------
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

function tween(duration, onUpdate) {
  if (reducedMotion) duration = Math.min(duration, 120);
  return new Promise((resolve) => {
    const start = performance.now();
    function step(now) {
      const t = Math.min(1, (now - start) / duration);
      onUpdate(t);
      if (t < 1) requestAnimationFrame(step);
      else resolve();
    }
    requestAnimationFrame(step);
  });
}

function slide(mesh, toSquare, height, duration) {
  const from = mesh.position.clone();
  const to = squareToPosition(toSquare);
  return tween(duration, (t) => {
    const e = easeInOut(t);
    mesh.position.lerpVectors(from, to, e);
    mesh.position.y = Math.sin(Math.PI * e) * height;
  });
}

function vanish(mesh) {
  mesh.material = mesh.material.clone();
  mesh.material.transparent = true;
  spawnBurst(mesh.position, mesh.userData.color === 'w' ? 0xc7d2fe : 0xa78bfa);
  const startY = mesh.position.y;
  return tween(500, (t) => {
    mesh.material.opacity = 1 - t;
    mesh.position.y = startY - t * 0.6;
    mesh.scale.setScalar(PIECE_SCALE * (1 - t * 0.4));
  }).then(() => disposePiece(mesh));
}

async function animateMove(move, game) {
  const mesh = pieces.get(move.from);
  if (!mesh) return syncPieces(game);
  pieces.delete(move.from);

  const captureSquare = move.flags.includes('e') ? move.to[0] + move.from[1] : move.to;
  const captured = move.captured ? pieces.get(captureSquare) : null;
  if (captured) pieces.delete(captureSquare);

  const jobs = [slide(mesh, move.to, move.piece === 'n' ? 1.1 : 0.55, 620)];
  if (captured) jobs.push(new Promise((r) => setTimeout(r, 300)).then(() => vanish(captured)));

  // Castling also moves the rook.
  if (move.flags.includes('k') || move.flags.includes('q')) {
    const rank = move.from[1];
    const rookFrom = (move.flags.includes('k') ? 'h' : 'a') + rank;
    const rookTo = (move.flags.includes('k') ? 'f' : 'd') + rank;
    const rook = pieces.get(rookFrom);
    if (rook) {
      pieces.delete(rookFrom);
      pieces.set(rookTo, rook);
      jobs.push(slide(rook, rookTo, 0.4, 620));
    }
  }

  pieces.set(move.to, mesh);
  await Promise.all(jobs);

  if (move.promotion) {
    disposePiece(mesh);
    pieces.delete(move.to);
    const promoted = createPiece(move.promotion, move.color, move.to);
    spawnBurst(promoted.position, 0xfcd34d);
  }
  if (!boardMatches(game)) syncPieces(game);
}

// ---------- Layout: keep the board centred in the space the panel leaves free ----------
function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  const rect = panelEl.getBoundingClientRect();
  const sidePanel = w > 760;
  const offsetX = sidePanel ? (rect.width + 16) / 2 : 0;
  const offsetY = sidePanel ? 0 : (rect.height + 16) / 2;
  camera.setViewOffset(w, h, offsetX, offsetY, w, h);
  // On portrait screens widen the vertical field of view until the board fits horizontally.
  const minHorizontalFov = THREE.MathUtils.degToRad(46);
  const fitFov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(minHorizontalFov / 2) / camera.aspect));
  camera.fov = Math.min(90, Math.max(42, fitFov));
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
new ResizeObserver(resize).observe(panelEl);

// ---------- Render loop ----------
const timer = new THREE.Timer();
function render(now) {
  timer.update(now);
  const dt = Math.min(timer.getDelta(), 0.05);
  const t = timer.getElapsed();
  controls.update();

  if (!reducedMotion) {
    stars.rotation.y += dt * 0.01;
    circle.rotation.z += dt * 0.15;
    innerCircle.rotation.z -= dt * 0.1;
    for (let i = 0; i < SPARK_COUNT; i += 1) {
      sparkPositions[i * 3 + 1] += sparkSpeeds[i];
      if (sparkPositions[i * 3 + 1] > 6) resetSpark(i, false);
    }
    sparkGeo.attributes.position.needsUpdate = true;
    violetGlow.intensity = 26 + Math.sin(t * 1.3) * 6;
  }
  runeEdge.material.opacity = 0.55 + Math.sin(t * 2) * 0.25;
  if (checkHighlight.material.opacity > 0) checkHighlight.material.opacity = 0.45 + Math.sin(t * 6) * 0.2;

  for (let i = bursts.length - 1; i >= 0; i -= 1) {
    const b = bursts[i];
    const pos = b.points.geometry.attributes.position.array;
    b.vel.forEach((v, j) => {
      pos[j * 3] += v.x;
      pos[j * 3 + 1] += v.y;
      pos[j * 3 + 2] += v.z;
      v.y -= 0.003;
    });
    b.points.geometry.attributes.position.needsUpdate = true;
    b.life -= dt * 1.2;
    b.points.material.opacity = Math.max(0, b.life);
    if (b.life <= 0) {
      scene.remove(b.points);
      b.points.geometry.dispose();
      b.points.material.dispose();
      bursts.splice(i, 1);
    }
  }

  renderer.render(scene, camera);
  requestAnimationFrame(render);
}

// ---------- Players ----------
let serverConfig = { gemini: false };
const players = { w: null, b: null };

function sideConfig(side) {
  const el = playerEls[side];
  return { engine: $('.engine', el).value, level: Number($('.level', el).value) };
}

function getPlayer(side) {
  const cfg = sideConfig(side);
  const current = players[side];
  if (cfg.engine === 'stockfish') {
    if (current instanceof StockfishPlayer) {
      if (current.level !== cfg.level) current.setLevel(cfg.level);
      return current;
    }
    current?.stop();
    players[side] = new StockfishPlayer(cfg.level);
  } else {
    if (current instanceof GeminiPlayer) return current;
    current?.stop();
    players[side] = new GeminiPlayer();
  }
  return players[side];
}

// Used when Gemini fails or answers badly, so the game never gets stuck.
let backupEngine = null;
function backup() {
  backupEngine ??= new StockfishPlayer(10);
  return backupEngine;
}

for (const side of ['w', 'b']) {
  const el = playerEls[side];
  const level = $('.level', el);
  const out = $('.level-out', el);
  const levelField = $('.level-field', el);
  level.addEventListener('input', () => { out.value = level.value; });
  $('.engine', el).addEventListener('change', (e) => {
    levelField.hidden = e.target.value !== 'stockfish';
  });
}
speedInput.addEventListener('input', () => { speedOut.value = Number(speedInput.value).toFixed(1); });

// ---------- Game flow ----------
let game = new Chess();
let running = false;
let generation = 0; // bumps on every new game so stale loops stop

function setStatus(text, over = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('over', over);
}

function setActive(side, thinking) {
  for (const s of ['w', 'b']) {
    playerEls[s].classList.toggle('active', s === side);
    $('.thinking', playerEls[s]).hidden = !(thinking && s === side);
  }
}

function renderMoves() {
  const history = game.history();
  movesEl.innerHTML = '';
  for (let i = 0; i < history.length; i += 2) {
    const li = document.createElement('li');
    for (const san of history.slice(i, i + 2)) {
      const span = document.createElement('span');
      span.className = 'san';
      span.textContent = san;
      li.append(span);
    }
    movesEl.append(li);
  }
  const last = movesEl.querySelectorAll('.san');
  if (last.length) last[last.length - 1].classList.add('last');
  movesEl.scrollTop = movesEl.scrollHeight;
}

function kingSquare(color) {
  for (const row of game.board()) for (const c of row) if (c && c.type === 'k' && c.color === color) return c.square;
  return null;
}

function resultText() {
  if (game.isCheckmate()) {
    const winner = game.turn() === 'w' ? 'b' : 'w';
    return { text: `Șah mat! Câștigă ${SIDE_NAME[winner]}.`, winner };
  }
  if (game.isStalemate()) return { text: 'Remiză: pat.', winner: 'd' };
  if (game.isThreefoldRepetition()) return { text: 'Remiză: poziție repetată de trei ori.', winner: 'd' };
  if (game.isInsufficientMaterial()) return { text: 'Remiză: material insuficient pentru mat.', winner: 'd' };
  if (game.isDrawByFiftyMoves()) return { text: 'Remiză: regula celor 50 de mutări.', winner: 'd' };
  return { text: 'Remiză.', winner: 'd' };
}

function updateScore(winner) {
  score[winner] += 1;
  $('#score-w').textContent = score.w;
  $('#score-b').textContent = score.b;
  $('#score-d').textContent = score.d;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function playLoop(gen) {
  while (running && gen === generation && !game.isGameOver()) {
    const side = game.turn();
    setActive(side, true);
    const who = sideConfig(side).engine === 'gemini' ? `Gemini${serverConfig.model ? ` (${serverConfig.model})` : ''}` : `Stockfish nivel ${sideConfig(side).level}`;
    setStatus(`Mută ${SIDE_NAME[side]} · ${who}`);

    let choice;
    try {
      choice = await getPlayer(side).getMove(game);
    } catch (err) {
      console.warn(err);
      if (gen !== generation) return;
      setStatus(`${who} nu a răspuns (${err.message}). Mută Stockfish în locul lui.`);
      choice = await backup().getMove(game);
    }
    if (gen !== generation || !running) return;

    let move;
    try {
      move = game.move(choice);
    } catch {
      move = game.move((await backup().getMove(game)));
    }
    setActive(side, false);
    await animateMove(move, game);
    if (gen !== generation) return;

    placeHighlight(fromHighlight, move.from, 0.35);
    placeHighlight(toHighlight, move.to, 0.5);
    placeHighlight(checkHighlight, game.inCheck() ? kingSquare(game.turn()) : null, 0.5);
    renderMoves();

    await wait(Number(speedInput.value) * 1000);
  }

  if (gen === generation && game.isGameOver()) {
    const { text, winner } = resultText();
    setActive(null, false);
    updateScore(winner);
    running = false;
    toggleBtn.textContent = 'Start';
    if (autoplayInput.checked) {
      setStatus(`${text} Partidă nouă în 5 secunde…`, true);
      await wait(5000);
      if (gen === generation && autoplayInput.checked) {
        newGame();
        start();
      }
    } else {
      setStatus(text, true);
    }
  }
}

function start() {
  if (running) return;
  running = true;
  toggleBtn.textContent = 'Pauză';
  playLoop(generation);
}

function haltEngines() {
  players.w?.halt();
  players.b?.halt();
  backupEngine?.halt();
}

function pause() {
  running = false;
  generation += 1; // drop the in-flight move; the next start re-asks from this position
  haltEngines();
  toggleBtn.textContent = 'Continuă';
  setActive(null, false);
  setStatus('Pauză. Apasă „Continuă” ca să reiei partida.');
}

function newGame() {
  generation += 1;
  running = false;
  haltEngines();
  game = new Chess();
  syncPieces(game);
  for (const h of [fromHighlight, toHighlight, checkHighlight]) placeHighlight(h, null);
  renderMoves();
  setActive(null, false);
  toggleBtn.textContent = 'Start';
  setStatus('Apasă „Start” ca să înceapă partida.');
  for (const side of ['w', 'b']) if (players[side] instanceof StockfishPlayer) players[side].send('ucinewgame');
}

toggleBtn.addEventListener('click', () => (running ? pause() : start()));
resetBtn.addEventListener('click', newGame);

// ---------- Boot ----------
(async function boot() {
  syncPieces(game);
  resize();
  render();
  serverConfig = await fetchServerConfig();
  if (serverConfig.gemini) {
    document.querySelectorAll('option[value="gemini"]').forEach((opt) => {
      opt.disabled = false;
      opt.textContent = `Gemini (${serverConfig.model})`;
    });
  }
  // Warm both engines up so the first move is instant.
  await Promise.all([getPlayer('w'), getPlayer('b')].map((p) => (p instanceof StockfishPlayer ? p.start() : null)))
    .catch((err) => setStatus(`Motorul de șah nu a pornit: ${err.message}`));
  $('#loader').classList.add('done');
})();
