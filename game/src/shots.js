/**
 * shots.js — stage the four screenshot scenes using the real game systems.
 * One job: put a genuine run into a rich mid-game position for ?shot=... URLs.
 * Nothing here paints a fake image; the normal renderer draws every staged state.
 */

import { MAX_LEVEL } from './config.js';
import { startLevel, refreshVisionAt, refreshVision, gradeRun } from './state.js';
import { openNeighbors } from './maze.js';

/** Walk the lantern along a route so the explored map genuinely fills in. */
function revealRoute(state, route) {
  for (const cell of route) refreshVisionAt(state, cell);
  refreshVision(state);
}

/** Reveal a few side pockets off a route, the way an exploring player would. */
function revealPockets(state, cells, depth = 3) {
  for (const origin of cells) {
    const seen = new Set([origin]);
    const queue = [{ cell: origin, depth: 0 }];
    for (let head = 0; head < queue.length; head += 1) {
      const { cell, depth: d } = queue[head];
      refreshVisionAt(state, cell);
      if (d >= depth) continue;
      for (const link of openNeighbors(state.maze, cell)) {
        if (seen.has(link.to)) continue;
        seen.add(link.to);
        queue.push({ cell: link.to, depth: d + 1 });
      }
    }
  }
  refreshVision(state);
}

/** Put the player on a cell with fully interpolated coordinates, as after a real move. */
function standOn(state, cell) {
  state.player.cell = cell;
  state.player.x = cell % state.maze.cols;
  state.player.y = Math.floor(cell / state.maze.cols);
  state.player.px = state.player.x;
  state.player.py = state.player.y;
  state.player.from = cell;
  state.player.to = cell;
  state.player.progress = 1;
  state.player.moving = false;
  refreshVision(state);
}

/** Mark a pick-up as collected without granting a misleading HUD count by accident. */
function take(state, type, count = 1) {
  let taken = 0;
  for (const item of state.items.values()) {
    if (item.type !== type || item.taken || taken >= count) continue;
    item.taken = true;
    taken += 1;
  }
  return taken;
}

/** Rebuild a level and set plausible mid-run counters; main.js then freezes the clock. */
function common(state, { level, oil, timeMs, steps, keys, shards, compass }) {
  startLevel(state, Math.min(level, MAX_LEVEL));
  state.phase = 'playing';
  state.oil = oil;
  state.timeMs = timeMs;
  state.steps = steps;
  state.keys = keys;
  state.shards = shards;
  state.compassFound = compass;
  state.chalkMarks.length = 0;
  state.lastChalk = null;
  state.trail = [state.maze.start];
  state.pathQueue.length = 0;
  state.bumpMs = 0;
  state.arrivalFlashMs = 0;
  state.grade = null;
  state.events.length = 0;
}

/** Cover: level 2, a partly surveyed maze, lit lantern, chalk, a gate and the exit beacon. */
function stageCover(state) {
  common(state, { level: 2, oil: 72, timeMs: 84200, steps: 118, keys: 1, shards: 1, compass: true });
  const route = state.solution;
  const walked = route.slice(0, Math.floor(route.length * 0.78));
  revealRoute(state, walked);
  revealPockets(state, walked.filter((_, i) => i % 4 === 0), 6);
  standOn(state, walked.at(-1));
  state.trail = walked.slice();

  const firstGate = route.find((cell) => state.gates.has(cell));
  if (firstGate !== undefined) state.gates.get(firstGate).unlocked = true;
  take(state, 'shard', 1);
  // Keep one brass key visible in frame, the way an exploring player would spot it.
  const keyItem = [...state.items.values()].find((item) => item.type === 'key' && !item.taken);
  if (keyItem) refreshVisionAt(state, keyItem.cell);
  refreshVision(state);
  const junction = walked.at(-1);
  state.chalkMarks.push(junction);
  state.lastChalk = junction;
}

/** Gates: stand two cells before a brass gate with all three reward types in range. */
function stageGates(state) {
  common(state, { level: 4, oil: 48, timeMs: 131400, steps: 184, keys: 1, shards: 1, compass: true });
  const route = state.solution;
  const gateIndex = route.reduce((last, cell, i) => (state.gates.has(cell) ? i : last), -1);
  const stop = gateIndex > 4 ? gateIndex - 2 : Math.floor(route.length * 0.35);
  const walked = route.slice(0, stop + 1);
  revealRoute(state, walked);
  revealPockets(state, walked.filter((_, i) => i % 4 === 0), 6);
  standOn(state, walked.at(-1));
  state.trail = walked.slice();

  // Lantern range on each reward type: the key / shard / flask choice reads in one frame.
  for (const type of ['key', 'shard', 'flask']) {
    const item = [...state.items.values()].find((it) => it.type === type && !it.taken);
    if (item) refreshVisionAt(state, item.cell);
  }
  if (state.tideGates.length > 0) {
    refreshVisionAt(state, state.tideGates[0].a);
    refreshVisionAt(state, state.tideGates[0].b);
  }
  refreshVision(state);
  state.chalkMarks.push(walked.at(-1));
  state.lastChalk = walked.at(-1);
}

/** Map: the largest level, much of it surveyed, so the MAP panel is dense and worth reading. */
function stageMap(state) {
  common(state, { level: 6, oil: 34, timeMs: 232800, steps: 301, keys: 2, shards: 2, compass: true });
  const route = state.solution;
  const walked = route.slice(0, Math.floor(route.length * 0.88));
  revealRoute(state, route);
  revealPockets(state, route.filter((_, i) => i % 5 === 0), 9);
  standOn(state, walked.at(-1));
  state.trail = walked.slice();
  take(state, 'shard', 2);
  state.chalkMarks.push(walked[Math.floor(walked.length * 0.4)], walked[Math.floor(walked.length * 0.75)]);
  state.lastChalk = state.chalkMarks.at(-1);
  for (const gate of state.tideGates) gate.open = gate.a % 2 === 0;
  state.tideWasOpen = state.tideGates.map((gate) => gate.open);
}

/** Finish: a graded level-clear panel laid over the fully surveyed stairway. */
function stageFinish(state) {
  common(state, { level: 3, oil: 68, timeMs: 112400, steps: 124, keys: 1, shards: 2, compass: true });
  const route = state.solution;
  revealRoute(state, route);
  revealPockets(state, route.filter((_, i) => i % 9 === 0), 3);
  take(state, 'shard', 2);
  standOn(state, state.maze.exit);
  state.trail = route.slice();
  state.phase = 'levelclear';
  state.grade = gradeRun(state);
  state.events.length = 0;
}

/** Turn ?shot=cover|gates|map|finish into a staged, deterministic real run. */
export function applyShotScene(state, shot) {
  switch (shot) {
    case 'cover': stageCover(state); return true;
    case 'gates': stageGates(state); return true;
    case 'map': stageMap(state); return true;
    case 'finish': stageFinish(state); return true;
    default: return false;
  }
}
