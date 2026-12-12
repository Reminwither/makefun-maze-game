/**
 * maze.js — maze construction and graph queries.
 * One job: build a seeded recursive-backtracker maze, braid loops into it, place gates,
 * keys, shards, flasks and tide gates, and answer shortest-path questions about it.
 *
 * Cells are indices y * cols + x. Each cell stores a 4-bit wall mask:
 * bit 0 = north, 1 = east, 2 = south, 3 = west. A set bit is a wall.
 */

export const DIRECTIONS = [
  { dx: 0, dy: -1, bit: 1, opposite: 4, name: 'N' },
  { dx: 1, dy: 0, bit: 2, opposite: 8, name: 'E' },
  { dx: 0, dy: 1, bit: 4, opposite: 1, name: 'S' },
  { dx: -1, dy: 0, bit: 8, opposite: 2, name: 'W' },
];

/** Canonical id for the passage between two neighbouring cells. */
export function passageKey(a, b) {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/** Breadth-first distances from a cell over open passages (optionally refusing some edges/cells). */
function distances(maze, from, { blockedCells = null, blockedEdges = null } = {}) {
  const dist = new Int32Array(maze.cells.length).fill(-1);
  dist[from] = 0;
  const queue = [from];
  for (let head = 0; head < queue.length; head += 1) {
    const here = queue[head];
    for (const link of openNeighbors(maze, here)) {
      if (dist[link.to] !== -1) continue;
      if (blockedCells && blockedCells.has(link.to)) continue;
      if (blockedEdges && blockedEdges.has(passageKey(here, link.to))) continue;
      dist[link.to] = dist[here] + 1;
      queue.push(link.to);
    }
  }
  return dist;
}

/** Neighbours joined to a cell by an open passage. */
export function openNeighbors(maze, cell) {
  const x = cell % maze.cols;
  const y = (cell - x) / maze.cols;
  const found = [];
  for (let dir = 0; dir < 4; dir += 1) {
    const { dx, dy, bit } = DIRECTIONS[dir];
    if (maze.cells[cell] & bit) continue;
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= maze.cols || ny >= maze.rows) continue;
    found.push({ to: ny * maze.cols + nx, dir });
  }
  return found;
}

/** Count of open passages — one means a dead end, which is where mistakes should hurt. */
export function passageCount(maze, cell) {
  let count = 0;
  for (let dir = 0; dir < 4; dir += 1) {
    const { dx, dy, bit } = DIRECTIONS[dir];
    if (maze.cells[cell] & bit) continue;
    const nx = (cell % maze.cols) + dx;
    const ny = Math.floor(cell / maze.cols) + dy;
    if (nx >= 0 && ny >= 0 && nx < maze.cols && ny < maze.rows) count += 1;
  }
  return count;
}

export function isDeadEnd(maze, cell) {
  return passageCount(maze, cell) === 1;
}

/** True when a solid wall separates two cells. */
export function hasWall(maze, from, to) {
  const x = from % maze.cols;
  const y = Math.floor(from / maze.cols);
  const dx = (to % maze.cols) - x;
  const dy = Math.floor(to / maze.cols) - y;
  for (let dir = 0; dir < 4; dir += 1) {
    if (DIRECTIONS[dir].dx === dx && DIRECTIONS[dir].dy === dy) {
      return Boolean(maze.cells[from] & DIRECTIONS[dir].bit);
    }
  }
  return true;
}

/** Direction index from one cell to an adjacent cell, or -1 when they are not neighbours. */
export function directionTo(maze, from, to) {
  const x = from % maze.cols;
  const y = Math.floor(from / maze.cols);
  const dx = (to % maze.cols) - x;
  const dy = Math.floor(to / maze.cols) - y;
  for (let dir = 0; dir < 4; dir += 1) {
    if (DIRECTIONS[dir].dx === dx && DIRECTIONS[dir].dy === dy) return dir;
  }
  return -1;
}

/**
 * Recursive backtracker with an explicit stack, then braided loops.
 * Braiding removes a fraction of dead-end walls so the player has real route choices.
 */
export function generateMaze(cols, rows, rng, braidChance = 0.22) {
  const cells = new Int8Array(cols * rows).fill(15);
  const visited = new Uint8Array(cells.length);
  const index = (x, y) => y * cols + x;
  const start = index(0, 0);
  const stack = [start];
  visited[start] = 1;

  while (stack.length > 0) {
    const here = stack[stack.length - 1];
    const x = here % cols;
    const y = (here - x) / cols;
    const choices = [];
    for (let dir = 0; dir < 4; dir += 1) {
      const { dx, dy } = DIRECTIONS[dir];
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const next = index(nx, ny);
      if (!visited[next]) choices.push({ dir, next });
    }
    if (choices.length === 0) {
      stack.pop();
      continue;
    }
    const { dir, next } = choices[rng.int(choices.length)];
    cells[here] &= ~DIRECTIONS[dir].bit;
    cells[next] &= ~DIRECTIONS[dir].opposite;
    visited[next] = 1;
    stack.push(next);
  }

  const maze = { cols, rows, cells, index, start, exit: -1 };
  carveLoops(maze, rng, braidChance);

  // The exit is the cell farthest from the entrance, biased towards the lower-right.
  const dist = distances(maze, start);
  let best = start;
  for (let i = 0; i < dist.length; i += 1) {
    if (dist[i] > dist[best] || (dist[i] === dist[best] && i > best)) best = i;
  }
  maze.exit = best;
  maze.distances = dist;
  return maze;
}

/** Open extra walls at some dead ends, creating loops so a wrong turn has alternatives. */
export function carveLoops(maze, rng, braidChance) {
  const deadEnds = [];
  for (let i = 0; i < maze.cells.length; i += 1) {
    if (isDeadEnd(maze, i)) deadEnds.push(i);
  }
  for (const cell of rng.shuffle(deadEnds)) {
    if (rng.next() > braidChance) continue;
    const x = cell % maze.cols;
    const y = Math.floor(cell / maze.cols);
    const candidates = [];
    for (let dir = 0; dir < 4; dir += 1) {
      const { dx, dy, bit, opposite } = DIRECTIONS[dir];
      if (!(maze.cells[cell] & bit)) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= maze.cols || ny >= maze.rows) continue;
      candidates.push({ dir, to: ny * maze.cols + nx, opposite });
    }
    if (candidates.length === 0) continue;
    const choice = candidates[rng.int(candidates.length)];
    maze.cells[cell] &= ~DIRECTIONS[choice.dir].bit;
    maze.cells[choice.to] &= ~DIRECTIONS[choice.dir].opposite;
  }
}

/** BFS path from one cell to another. Optional blocked cells/edges make routes dynamic. */
export function shortestPath(maze, from, to, { blockedCells = null, blockedEdges = null } = {}) {
  if (from === to) return [from];
  const previous = new Int32Array(maze.cells.length).fill(-1);
  previous[from] = from;
  const queue = [from];
  for (let head = 0; head < queue.length; head += 1) {
    const here = queue[head];
    for (const link of openNeighbors(maze, here)) {
      if (previous[link.to] !== -1) continue;
      if (blockedCells && blockedCells.has(link.to)) continue;
      if (blockedEdges && blockedEdges.has(passageKey(here, link.to))) continue;
      previous[link.to] = here;
      if (link.to === to) {
        const path = [to];
        let cursor = to;
        while (cursor !== from) {
          cursor = previous[cursor];
          path.push(cursor);
        }
        return path.reverse();
      }
      queue.push(link.to);
    }
  }
  return null;
}

/**
 * Populate the level with obstacles and rewards.
 * Gates sit on the solution path; keys are deliberately placed off it, in pockets reachable
 * before the first gate, so the detour is fair. Shards and flasks hide in dead ends.
 */
export function placeGatesKeysAndPickups(maze, rng, level, tuning) {
  const solution = shortestPath(maze, maze.start, maze.exit);
  const onPath = new Set(solution);
  const gateCount = Math.min(tuning.gateCountForLevel(level), Math.max(0, Math.floor(solution.length / 8)));
  const gates = new Map();
  const items = new Map();

  // Spread gates along the route rather than clustering them.
  const gateCells = [];
  for (let i = 0; i < gateCount; i += 1) {
    const fraction = (i + 1) / (gateCount + 1);
    const centre = Math.floor(solution.length * fraction);
    let chosen = centre;
    for (let offset = 0; offset < 6; offset += 1) {
      const candidate = centre + (offset % 2 === 0 ? offset / 2 : -Math.ceil(offset / 2));
      if (candidate > 2 && candidate < solution.length - 2 && !gateCells.includes(solution[candidate])) {
        chosen = candidate;
        break;
      }
    }
    const cell = solution[chosen];
    if (cell !== maze.start && cell !== maze.exit && !gateCells.includes(cell)) gateCells.push(cell);
  }
  for (const cell of gateCells) gates.set(cell, { cell, unlocked: false });

  // Everything reachable from the start while all locked gates refuse passage.
  const safeDist = distances(maze, maze.start, { blockedCells: new Set(gateCells) });
  const reachable = [];
  for (let i = 0; i < safeDist.length; i += 1) {
    if (safeDist[i] > 2 && !onPath.has(i) && !gates.has(i)) reachable.push(i);
  }
  const deadEnds = reachable.filter((cell) => isDeadEnd(maze, cell));
  const otherRooms = reachable.filter((cell) => !isDeadEnd(maze, cell));

  // Dead ends first, so rewards hide where a wrong turn naturally leads. Each cell is
  // claimed exactly once: overwriting a key with a flask would make a locked gate unwinnable.
  const pool = [...rng.shuffle(deadEnds), ...rng.shuffle(otherRooms)];
  const claimed = new Set();
  function nextCell() {
    while (pool.length > 0) {
      const cell = pool.shift();
      if (claimed.has(cell)) continue;
      claimed.add(cell);
      return cell;
    }
    for (let i = 0; i < safeDist.length; i += 1) {
      if (safeDist[i] < 0 || claimed.has(i) || gates.has(i) || i === maze.exit || i === maze.start) continue;
      claimed.add(i);
      return i;
    }
    return null;
  }
  const put = (item) => {
    const cell = nextCell();
    if (cell !== null) items.set(cell, { cell, taken: false, ...item });
  };
  // One key per gate, all hidden off the direct route.
  for (let i = 0; i < gateCount; i += 1) put({ type: 'key' });
  // Compass shards reveal the exit direction and the minimap beacon.
  for (let i = 0; i < tuning.shardCountForLevel(level); i += 1) put({ type: 'shard' });
  // Oil flasks make exploration sustainable but are never on the critical path.
  for (let i = 0; i < tuning.flaskCount; i += 1) put({ type: 'flask' });

  // Tide gates: timed passages off the solution route that rewrite the player's options.
  const tideGates = [];
  if (level >= tuning.tideStartLevel) {
    const reserved = new Set([...onPath, ...items.keys()]);
    const candidates = [];
    for (let cell = 0; cell < maze.cells.length; cell += 1) {
      if (reserved.has(cell)) continue;
      for (const link of openNeighbors(maze, cell)) {
        if (link.to <= cell || reserved.has(link.to)) continue;
        if (onPath.has(cell) && onPath.has(link.to)) continue;
        candidates.push({ a: cell, b: link.to });
      }
    }
    const wanted = level >= 6 ? 3 : level >= 4 ? 2 : 1;
    const shuffled = rng.shuffle(candidates);
    for (let i = 0; i < Math.min(wanted, shuffled.length); i += 1) {
      const edge = shuffled[i];
      tideGates.push({
        a: edge.a,
        b: edge.b,
        key: passageKey(edge.a, edge.b),
        phase: i * tuning.tidePeriodMs * 0.45,
        open: true,
      });
    }
  }

  return { gates, items, tideGates, solution };
}

/** Is a passage currently shut by a tide gate? */
export function isTideClosed(tideGates, from, to) {
  const key = passageKey(from, to);
  for (const gate of tideGates) {
    if (gate.key === key) return !gate.open;
  }
  return false;
}
