/**
 * state.js — the run's mutable game state and the rules that change it.
 * One job: create runs/levels, refresh lantern vision, spend oil, collect pickups,
 * unlock gates, advance the tide, and grade a finished level. No drawing, no DOM.
 */

import { DEFAULT_SEED, LEVEL_SIZES, MAX_LEVEL, PLAY } from './config.js';
import { createRng } from './random.js';
import {
  generateMaze,
  placeGatesKeysAndPickups,
  openNeighbors,
  isDeadEnd,
  hasWall,
  isTideClosed,
} from './maze.js';

/** Create a brand-new run. The phase starts at the title overlay, maze already generated. */
export function newRun(seed = DEFAULT_SEED) {
  const state = {
    seed: String(seed),
    level: 1,
    phase: 'title',
    events: [],
  };
  startLevel(state, 1);
  return state;
}

/** (Re)build a level in place, keeping the run seed but resetting every per-level counter. */
export function startLevel(state, level) {
  const [cols, rows] = LEVEL_SIZES[Math.min(level, MAX_LEVEL) - 1];
  const rng = createRng(`${state.seed}|level:${level}`);
  const maze = generateMaze(cols, rows, rng, 0.24);
  const placed = placeGatesKeysAndPickups(maze, rng, level, PLAY);
  const startX = maze.start % cols;
  const startY = Math.floor(maze.start / cols);

  state.level = level;
  state.maze = maze;
  state.gates = placed.gates;
  state.items = placed.items;
  state.tideGates = placed.tideGates;
  state.solution = placed.solution;
  state.player = {
    cell: maze.start,
    x: startX,
    y: startY,
    px: startX,
    py: startY,
    from: maze.start,
    to: maze.start,
    progress: 1,
    moving: false,
  };
  state.explored = new Set([maze.start]);
  state.visible = new Set();
  // Breadcrumb of cells actually walked, for the dotted amber trail on the map.
  state.trail = [maze.start];
  state.timeMs = 0;
  state.steps = 0;
  state.oil = PLAY.oilMax;
  state.keys = 0;
  state.shards = 0;
  state.compassFound = false;
  state.chalkMarks = [];
  state.lastChalk = null;
  state.pathQueue = [];
  state.bumpMs = 0;
  state.arrivalFlashMs = 0;
  state.grade = null;
  state.tideWasOpen = state.tideGates.map((gate) => gate.open);
  state.events.length = 0;
  refreshVision(state);
  return state;
}

/**
 * Flood the lantern's light through open passages up to a graph-distance limit.
 * Using passages rather than a circle means walls genuinely hide what is behind them.
 */
export function refreshVision(state) {
  const maze = state.maze;
  const origin = state.player.cell;
  const distance = new Map([[origin, 0]]);
  const queue = [origin];
  for (let head = 0; head < queue.length; head += 1) {
    const here = queue[head];
    if (distance.get(here) >= PLAY.lanternSteps) continue;
    for (const link of openNeighbors(maze, here)) {
      if (distance.has(link.to)) continue;
      distance.set(link.to, distance.get(here) + 1);
      queue.push(link.to);
    }
  }
  state.visible = new Set(distance.keys());
  for (const cell of state.visible) state.explored.add(cell);
  return state.visible;
}

/** Vision for an arbitrary cell, used when staging screenshot states. */
export function refreshVisionAt(state, cell) {
  const saved = state.player.cell;
  state.player.cell = cell;
  refreshVision(state);
  state.player.cell = saved;
}

/** Is travel from one cell to its neighbour legal right now, and does it consume a key? */
export function canEnter(state, from, to) {
  if (hasWall(state.maze, from, to)) return { ok: false, reason: 'wall' };
  if (isTideClosed(state.tideGates, from, to)) return { ok: false, reason: 'tide' };
  const gate = state.gates.get(to);
  if (gate && !gate.unlocked) {
    if (state.keys > 0) return { ok: true, unlockGate: gate };
    return { ok: false, reason: 'gate' };
  }
  return { ok: true };
}

/**
 * Handle arrival at a cell: reveal light, pick up items, unlock gates already paid for,
 * and recognise the exit. Returns nothing; sound cues are queued on state.events.
 */
export function collectAtPlayer(state, cell) {
  // Record the route for the breadcrumb trail; retracing still shows where we went.
  if (state.trail && state.trail.at(-1) !== cell) state.trail.push(cell);
  refreshVision(state);
  const item = state.items.get(cell);
  if (item && !item.taken) {
    item.taken = true;
    if (item.type === 'key') {
      state.keys += 1;
      state.events.push('key');
    } else if (item.type === 'shard') {
      state.shards += 1;
      state.compassFound = true;
      state.events.push('shard');
    } else if (item.type === 'flask') {
      state.oil = Math.min(PLAY.oilMax, state.oil + PLAY.oilFlaskRefill);
      state.events.push('flask');
    }
  }
  if (cell === state.maze.exit && state.phase === 'playing') {
    state.phase = 'levelclear';
    state.grade = gradeRun(state);
    state.events.push('finish');
  }
}

/** True when the player is in a passage with only one way out — and oil drains faster. */
export function playerInDeadEnd(state) {
  return isDeadEnd(state.maze, state.player.cell);
}

/** Advance the clock, drain oil (harder in dead ends), and flip tide gates on their timers. */
export function tickOil(state, deltaMs) {
  if (state.phase !== 'playing') return;
  const multiplier = playerInDeadEnd(state) ? PLAY.deadEndDrainMultiplier : 1;
  state.timeMs += deltaMs;
  state.oil = Math.max(0, state.oil - (PLAY.oilDrainPerSecond * multiplier * deltaMs) / 1000);

  for (let i = 0; i < state.tideGates.length; i += 1) {
    const gate = state.tideGates[i];
    const cycle = (state.timeMs + gate.phase) % PLAY.tidePeriodMs;
    gate.open = cycle < PLAY.tidePeriodMs * 0.55;
    if (gate.open !== state.tideWasOpen[i]) {
      state.tideWasOpen[i] = gate.open;
      state.events.push(gate.open ? 'tideOpen' : 'tideClose');
    }
  }

  if (state.oil <= 0) {
    state.phase = 'gameover';
    state.events.push('gameover');
  }
}

/** Letter grade from oil remaining and how close the route was to par. */
export function gradeRun(state) {
  const par = Math.max(12, state.solution.length * 1.45);
  const efficiency = par / Math.max(1, state.steps);
  const score = state.oil * 0.62 + efficiency * 42;
  if (score >= 78) return 'S';
  if (score >= 58) return 'A';
  if (score >= 38) return 'B';
  return 'C';
}

/** mm:ss.t — the HUD clock, always in the same shape. */
export function formatTime(ms) {
  const totalTenths = Math.max(0, Math.floor(ms / 100));
  const minutes = Math.floor(totalTenths / 600);
  const seconds = Math.floor((totalTenths % 600) / 10);
  const tenths = totalTenths % 10;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${tenths}`;
}

/** Place or remove a chalk mark on the current cell; rope recall returns to the last one. */
export function useChalkMark(state) {
  const cell = state.player.cell;
  const existing = state.chalkMarks.findIndex((mark) => mark === cell);
  if (existing >= 0) {
    state.chalkMarks.splice(existing, 1);
    if (state.lastChalk === cell) state.lastChalk = state.chalkMarks.at(-1) ?? null;
    state.events.push('chalkOff');
  } else {
    state.chalkMarks.push(cell);
    state.lastChalk = cell;
    state.events.push('chalkOn');
  }
}

/** Rope recall: spend oil to snap back to the most recent chalk mark. */
export function ropeRecall(state) {
  if (state.lastChalk === null || state.oil <= PLAY.ropeOilCost) return false;
  const target = state.lastChalk;
  state.oil -= PLAY.ropeOilCost;
  state.player.cell = target;
  state.player.x = target % state.maze.cols;
  state.player.y = Math.floor(target / state.maze.cols);
  state.player.px = state.player.x;
  state.player.py = state.player.y;
  state.player.from = target;
  state.player.to = target;
  state.player.progress = 1;
  state.player.moving = false;
  state.pathQueue.length = 0;
  refreshVision(state);
  state.events.push('rope');
  return true;
}
