/**
 * main.js — the game loop and the glue between state, input, audio and drawing.
 * One job: run Lantern Below. Movement is interpolated; every other rule lives elsewhere.
 */

import { bindInput } from './input.js';
import { createAudio } from './audio.js';
import {
  newRun,
  startLevel,
  canEnter,
  collectAtPlayer,
  tickOil,
  useChalkMark,
  ropeRecall,
} from './state.js';
import { applyShotScene } from './shots.js';
import { computeGeometry, drawScene, screenToCell } from './render.js';
import { shortestPath, passageKey } from './maze.js';
import { DEFAULT_SEED, MAX_LEVEL, PLAY } from './config.js';
import { freshSeed } from './random.js';

const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');
const params = new URLSearchParams(globalThis.location?.search ?? '');
const seed = params.get('seed') || DEFAULT_SEED;
const shot = params.get('shot');

let state = newRun(seed);
// Shot URLs are real positions in a real run, held still so every capture is identical.
const shotMode = shot ? applyShotScene(state, shot) : false;
let geo = computeGeometry(state);
let bufferedDirection = null;
let lastBumpAt = 0;
let muted = false;

const audio = createAudio();
const unlockAudio = () => audio.unlock();
window.addEventListener('pointerdown', unlockAudio, { once: true });
window.addEventListener('keydown', unlockAudio, { once: true });

function ease(t) {
  return t * t * (3 - 2 * t);
}

function neighbourCell(cell, dx, dy) {
  const x = (cell % state.maze.cols) + dx;
  const y = Math.floor(cell / state.maze.cols) + dy;
  if (x < 0 || y < 0 || x >= state.maze.cols || y >= state.maze.rows) return -1;
  return y * state.maze.cols + x;
}

/** Begin a step, paying a key for a locked brass gate or bumping a wall. */
function stepTo(cell) {
  const player = state.player;
  if (cell < 0 || player.moving || cell === player.cell) return false;
  const verdict = canEnter(state, player.cell, cell);
  if (!verdict.ok) {
    const now = performance.now();
    if (now - lastBumpAt > PLAY.bumpCooldownMs) {
      lastBumpAt = now;
      state.bumpMs = 200;
      audio.play(verdict.reason === 'gate' ? 'gate' : 'thud');
    }
    return false;
  }
  if (verdict.unlockGate) {
    verdict.unlockGate.unlocked = true;
    state.keys -= 1;
    audio.play('gate');
  }
  player.from = player.cell;
  player.to = cell;
  player.progress = 0;
  player.moving = true;
  state.bumpMs = 0;
  audio.play('step');
  return true;
}

/** Keyboard movement: one cell at a time, with the last press buffered for fluid turns. */
function requestMove(dx, dy) {
  if (shotMode || state.phase !== 'playing') return;
  if (state.player.moving) {
    bufferedDirection = { dx, dy };
    return;
  }
  const cell = neighbourCell(state.player.cell, dx, dy);
  if (!stepTo(cell)) state.pathQueue.length = 0;
}

/** Click-to-walk: adjacent cells step directly, distant explored cells pathfind. */
function clickToWalk(cell) {
  const from = state.player.cell;
  // Clicking your own tile drops a chalk mark — the mouse equivalent of Space.
  if (cell === from) {
    if (state.phase === 'playing') useChalkMark(state);
    return;
  }
  state.pathQueue.length = 0;
  if (Math.abs((cell % state.maze.cols) - (from % state.maze.cols)) +
      Math.abs(Math.floor(cell / state.maze.cols) - Math.floor(from / state.maze.cols)) === 1) {
    stepTo(cell);
    return;
  }
  if (!state.explored.has(cell)) return;

  const blockedCells = new Set();
  for (let i = 0; i < state.maze.cells.length; i += 1) {
    if (!state.explored.has(i)) blockedCells.add(i);
  }
  const blockedEdges = new Set(state.tideGates.filter((gate) => !gate.open).map((gate) => gate.key));
  const path = shortestPath(state.maze, from, cell, { blockedCells, blockedEdges });
  if (!path || path.length < 2) return;
  state.pathQueue = path.slice(1);
  stepTo(state.pathQueue.shift());
}

function advanceLevel() {
  if (state.level >= MAX_LEVEL) {
    state = newRun(freshSeed());
    state.phase = 'title';
  } else {
    startLevel(state, state.level + 1);
    state.phase = 'playing';
  }
  geo = computeGeometry(state);
  bufferedDirection = null;
}

function restartLevel() {
  startLevel(state, state.level);
  state.phase = 'playing';
  geo = computeGeometry(state);
  bufferedDirection = null;
}

function newSeed() {
  if (shotMode) return;
  state = newRun(freshSeed());
  state.phase = 'playing';
  geo = computeGeometry(state);
  bufferedDirection = null;
  audio.play('start');
}

/** The primary button / Enter: context-sensitive confirm. */
function confirm() {
  unlockAudio();
  switch (state.phase) {
    case 'title':
      state.phase = 'playing';
      audio.play('start');
      break;
    case 'paused':
      state.phase = 'playing';
      break;
    case 'gameover':
      restartLevel();
      break;
    case 'levelclear':
      advanceLevel();
      break;
    case 'victory':
      newSeed();
      break;
    default:
      break;
  }
}

/** The second button: replay a cleared level, otherwise roll a fresh maze. */
function secondary() {
  unlockAudio();
  if (state.phase === 'levelclear') restartLevel();
  else newSeed();
}

bindInput(canvas, {
  onMove: requestMove,
  onChalk() {
    if (!shotMode && state.phase === 'playing') useChalkMark(state);
  },
  onRope() {
    if (!shotMode && state.phase === 'playing') ropeRecall(state);
  },
  onPause() {
    if (shotMode) return;
    if (state.phase === 'playing') state.phase = 'paused';
    else if (state.phase === 'paused') state.phase = 'playing';
  },
  onMute() {
    muted = !muted;
    audio.setMuted(muted);
  },
  onNewSeed: newSeed,
  onConfirm: confirm,
  onCanvasClick(x, y) {
    if (shotMode) return;
    unlockAudio();
    if (state.phase !== 'playing') {
      const buttons = geo.buttons;
      if (buttons.primary && hit(buttons.primary, x, y)) confirm();
      else if (buttons.secondary && hit(buttons.secondary, x, y)) secondary();
      return;
    }
    const cell = screenToCell(geo, x, y);
    if (cell >= 0) clickToWalk(cell);
  },
});

function hit(button, x, y) {
  return x >= button.x && x <= button.x + button.w && y >= button.y && y <= button.y + button.h;
}

/** Per-frame simulation: sound queue, oil, tide, movement, arrival and pickups. */
function update(deltaMs) {
  if (shotMode) {
    state.events.length = 0;
    return;
  }
  for (const cue of state.events) audio.play(cue);
  state.events.length = 0;

  if (state.phase !== 'playing') return;
  tickOil(state, deltaMs);
  if (state.phase !== 'playing') return;

  state.bumpMs = Math.max(0, state.bumpMs - deltaMs);
  state.arrivalFlashMs = Math.max(0, state.arrivalFlashMs - deltaMs);

  const player = state.player;
  const cols = state.maze.cols;
  if (player.moving) {
    player.progress = Math.min(1, player.progress + deltaMs / PLAY.moveMs);
    if (player.progress >= 1) {
      player.cell = player.to;
      player.x = player.to % cols;
      player.y = Math.floor(player.to / cols);
      player.from = player.to;
      player.moving = false;
      state.steps += 1;
      collectAtPlayer(state, player.cell);
      if (state.phase === 'levelclear' && state.level >= MAX_LEVEL) state.phase = 'victory';
      if (state.phase === 'playing' && state.pathQueue.length > 0) {
        stepTo(state.pathQueue.shift());
      } else if (state.phase === 'playing' && bufferedDirection) {
        const next = neighbourCell(player.cell, bufferedDirection.dx, bufferedDirection.dy);
        stepTo(next);
        bufferedDirection = null;
      }
    }
  } else if (bufferedDirection) {
    const next = neighbourCell(player.cell, bufferedDirection.dx, bufferedDirection.dy);
    stepTo(next);
    bufferedDirection = null;
  }

  const t = ease(player.progress);
  const fromX = player.from % cols;
  const fromY = Math.floor(player.from / cols);
  const toX = player.to % cols;
  const toY = Math.floor(player.to / cols);
  player.px = fromX + (toX - fromX) * t;
  player.py = fromY + (toY - fromY) * t;
}

let lastFrame = performance.now();
function frame(now) {
  const deltaMs = Math.min(50, Math.max(0, now - lastFrame));
  lastFrame = now;
  update(deltaMs);
  drawScene(ctx, state, geo);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/** Exposed only so the verification harness can assert a real load and real state changes. */
globalThis.__lanternBelow = {
  getState: () => state,
  getGeometry: () => geo,
  requestMove,
  confirm,
  passageKey,
};
