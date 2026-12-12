/**
 * render.js — all canvas drawing for Lantern Below.
 * One job per exported draw function: backdrop, maze, lantern fog, minimap, HUD,
 * sidebar and overlay panels. Nothing here changes game state.
 */

import { LAYOUT, PALETTE, PLAY, MAX_LEVEL } from './config.js';
import { formatTime, playerInDeadEnd } from './state.js';
import { DIRECTIONS, shortestPath } from './maze.js';

// ---- small drawing helpers -------------------------------------------------------

function roundedPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function panel(ctx, x, y, w, h, fill = PALETTE.panel, stroke = PALETTE.panelEdge, radius = 12) {
  roundedPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

function label(ctx, value, x, y, font, color = PALETTE.textDim, align = 'left') {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(value, x, y);
  ctx.textAlign = 'left';
}

function glow(ctx, x, y, radius, inner, outer = 'rgba(0,0,0,0)') {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(1, outer);
  return gradient;
}

function statHash(i) {
  const n = Math.sin(i * 12.9898) * 43758.5453;
  return n - Math.floor(n);
}

// ---- geometry -------------------------------------------------------------------

/** All pixel rectangles the game needs, derived from the maze size and the fixed canvas. */
export function computeGeometry(state) {
  const { mazeRegion, sidebar } = LAYOUT;
  const { cols, rows } = state.maze;
  const cell = Math.max(8, Math.floor(Math.min(mazeRegion.w / cols, mazeRegion.h / rows)));
  const mazeW = cell * cols;
  const mazeH = cell * rows;
  const mazeX = Math.round(mazeRegion.x + (mazeRegion.w - mazeW) / 2);
  const mazeY = Math.round(mazeRegion.y + (mazeRegion.h - mazeH) / 2);
  return {
    width: LAYOUT.width,
    height: LAYOUT.height,
    cols,
    rows,
    cell,
    mazeX,
    mazeY,
    mazeW,
    mazeH,
    mazeRegion,
    sidebar,
    minimap: { x: sidebar.x + 18, y: sidebar.y + 52, w: sidebar.w - 36, h: 246 },
    buttons: {},
  };
}

/** Centre of a cell in canvas pixels. */
export function cellCenter(geo, cell, cols) {
  return {
    x: geo.mazeX + ((cell % cols) + 0.5) * geo.cell,
    y: geo.mazeY + (Math.floor(cell / cols) + 0.5) * geo.cell,
  };
}

/** Cell under a canvas pixel, or -1 when the click missed the maze. */
export function screenToCell(geo, px, py) {
  const x = Math.floor((px - geo.mazeX) / geo.cell);
  const y = Math.floor((py - geo.mazeY) / geo.cell);
  if (x < 0 || y < 0 || x >= geo.cols || y >= geo.rows) return -1;
  return y * geo.cols + x;
}

// ---- backdrop -------------------------------------------------------------------

/** Deep-teal stone void behind the playfield, with a faint grid and corner vignette. */
export function drawBackdrop(ctx, geo) {
  const background = ctx.createLinearGradient(0, 0, geo.width, geo.height);
  background.addColorStop(0, '#071c24');
  background.addColorStop(0.55, PALETTE.backdrop);
  background.addColorStop(1, '#031016');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, geo.width, geo.height);

  ctx.strokeStyle = 'rgba(80, 160, 165, 0.045)';
  ctx.lineWidth = 1;
  for (let x = 0; x < geo.width; x += 32) {
    ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, geo.height); ctx.stroke();
  }
  for (let y = 0; y < geo.height; y += 32) {
    ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(geo.width, y + 0.5); ctx.stroke();
  }
  const vignette = ctx.createRadialGradient(geo.width / 2, geo.height / 2, 180, geo.width / 2, geo.height / 2, 820);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, geo.width, geo.height);
}

// ---- maze -----------------------------------------------------------------------

/** Floor, wall masonry, gates, pickups, chalk, exit gate and the lantern-bearer. */
export function drawMaze(ctx, state, geo) {
  const maze = state.maze;
  const cell = geo.cell;
  const thickness = Math.max(3, Math.round(cell * 0.1));

  // Stone floor: surveyed cells get a brighter pair of shades so the explored
  // maze reads at a glance even when the whole board is shrunk down.
  for (let i = 0; i < maze.cells.length; i += 1) {
    const x = i % maze.cols;
    const y = Math.floor(i / maze.cols);
    const px = geo.mazeX + x * cell;
    const py = geo.mazeY + y * cell;
    const light = statHash(i) > 0.55;
    const seen = state.explored.has(i);
    ctx.fillStyle = seen
      ? (light ? '#1e4b56' : '#16404b')
      : (light ? PALETTE.stone : PALETTE.stoneDeep);
    ctx.fillRect(px + 1, py + 1, cell - 2, cell - 2);
    ctx.strokeStyle = seen ? 'rgba(150, 220, 212, 0.18)' : 'rgba(120, 190, 190, 0.07)';
    ctx.lineWidth = 1;
    ctx.strokeRect(px + thickness / 2, py + thickness / 2, cell - thickness, cell - thickness);
  }

  // Wall segments: dark mortar pass then a cool lit edge, for instant readability.
  // Segments touching a surveyed cell are tracked so their edge can be brightened.
  const segments = [];
  const seenSegments = [];
  const addSegment = (x1, y1, x2, y2, a, b) => {
    segments.push([x1, y1, x2, y2]);
    if (state.explored.has(a) || (b !== undefined && state.explored.has(b))) {
      seenSegments.push([x1, y1, x2, y2]);
    }
  };
  for (let i = 0; i < maze.cells.length; i += 1) {
    const x = i % maze.cols;
    const y = Math.floor(i / maze.cols);
    const px = geo.mazeX + x * cell;
    const py = geo.mazeY + y * cell;
    const walls = maze.cells[i];
    if (walls & 1) addSegment(px, py, px + cell, py, i, i - maze.cols);
    if (walls & 8) addSegment(px, py, px, py + cell, i, i - 1);
    if (x === maze.cols - 1 && (walls & 2)) addSegment(px + cell, py, px + cell, py + cell, i, i + 1);
    if (y === maze.rows - 1 && (walls & 4)) addSegment(px, py + cell, px + cell, py + cell, i, i + maze.cols);
  }
  ctx.lineCap = 'square';
  ctx.lineJoin = 'miter';
  for (const [width, colour] of [
    [thickness + 4, PALETTE.mortar],
    [thickness, PALETTE.stoneEdge],
  ]) {
    ctx.lineWidth = width;
    ctx.strokeStyle = colour;
    ctx.beginPath();
    for (const [x1, y1, x2, y2] of segments) {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
    }
    ctx.stroke();
  }
  // A thin top highlight sells the carved-stone depth.
  ctx.strokeStyle = 'rgba(150, 225, 220, 0.22)';
  ctx.lineWidth = 1;
  for (const [x1, y1, x2, y2] of segments) {
    ctx.beginPath();
    ctx.moveTo(x1, y1 - 1.5);
    ctx.lineTo(x2, y2 - 1.5);
    ctx.stroke();
  }
  // Surveyed walls get a second, brighter highlight for contrast against unexplored black.
  ctx.strokeStyle = 'rgba(180, 245, 232, 0.42)';
  ctx.lineWidth = 1.2;
  for (const [x1, y1, x2, y2] of seenSegments) {
    ctx.beginPath();
    ctx.moveTo(x1, y1 - 1.5);
    ctx.lineTo(x2, y2 - 1.5);
    ctx.stroke();
  }

  drawChalkMarks(ctx, state, geo);
  drawTideGates(ctx, state, geo);
  for (const gate of state.gates.values()) drawBrassGate(ctx, gate, geo);
  for (const item of state.items.values()) {
    if (!item.taken) drawPickup(ctx, item, geo);
  }
  drawExitGate(ctx, state, geo);
  drawPlayer(ctx, state, geo);
}

/** Chalk arrows left by the player: a breadcrumb that costs a key press, not oil. */
function drawChalkMarks(ctx, state, geo) {
  ctx.save();
  ctx.strokeStyle = 'rgba(214, 239, 233, 0.78)';
  ctx.lineWidth = Math.max(1.5, geo.cell * 0.05);
  ctx.lineCap = 'round';
  for (const cell of state.chalkMarks) {
    const { x, y } = cellCenter(geo, cell, state.maze.cols);
    const r = geo.cell * 0.2;
    ctx.beginPath();
    ctx.moveTo(x - r, y + r * 0.6);
    ctx.lineTo(x + r * 0.6, y - r * 0.5);
    ctx.lineTo(x + r, y + r * 0.1);
    ctx.stroke();
  }
  ctx.restore();
}

/** Brass gates are cell-sized barriers; a locked one costs a key to open. */
function drawBrassGate(ctx, gate, geo) {
  const cols = geo.cols;
  const x = gate.cell % cols;
  const y = Math.floor(gate.cell / cols);
  const px = geo.mazeX + x * geo.cell;
  const py = geo.mazeY + y * geo.cell;
  const c = geo.cell;
  ctx.save();
  if (gate.unlocked) {
    ctx.fillStyle = 'rgba(224, 173, 72, 0.1)';
    ctx.fillRect(px + 2, py + 2, c - 4, c - 4);
    ctx.strokeStyle = 'rgba(224, 173, 72, 0.45)';
    ctx.lineWidth = 2;
    ctx.strokeRect(px + 3, py + 3, c - 6, c - 6);
  } else {
    ctx.shadowColor = PALETTE.brass;
    ctx.shadowBlur = c * 0.45;
    ctx.fillStyle = PALETTE.brassDark;
    ctx.fillRect(px + c * 0.12, py + 2, c * 0.14, c - 4);
    ctx.fillRect(px + c * 0.44, py + 2, c * 0.14, c - 4);
    ctx.fillRect(px + c * 0.76, py + 2, c * 0.12, c - 4);
    ctx.shadowBlur = 0;
    ctx.fillStyle = PALETTE.brass;
    ctx.fillRect(px + c * 0.12, py + 2, c * 0.05, c - 4);
    ctx.fillRect(px + c * 0.44, py + 2, c * 0.05, c - 4);
    ctx.fillRect(px + c * 0.76, py + 2, c * 0.05, c - 4);
    ctx.beginPath();
    ctx.arc(px + c / 2, py + c / 2, c * 0.1, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.key;
    ctx.fill();
  }
  ctx.restore();
}

/** Tide gates shimmer cyan across a passage, and visibly slam shut on their timer. */
function drawTideGates(ctx, state, geo) {
  const maze = state.maze;
  for (const gate of state.tideGates) {
    const ax = gate.a % maze.cols;
    const ay = Math.floor(gate.a / maze.cols);
    const bx = gate.b % maze.cols;
    const by = Math.floor(gate.b / maze.cols);
    const cx = geo.mazeX + ((ax + bx + 1) / 2) * geo.cell;
    const cy = geo.mazeY + ((ay + by + 1) / 2) * geo.cell;
    const vertical = ay === by;
    const length = geo.cell * 0.82;
    const gap = geo.cell * 0.17;
    ctx.save();
    ctx.shadowColor = PALETTE.tide;
    ctx.shadowBlur = gate.open ? 10 : 18;
    ctx.strokeStyle = gate.open ? 'rgba(95, 208, 255, 0.9)' : 'rgba(120, 230, 255, 0.95)';
    ctx.lineWidth = Math.max(2, geo.cell * 0.075);
    for (let k = -1; k <= 1; k += 1) {
      ctx.beginPath();
      if (vertical) {
        ctx.moveTo(cx + k * gap, cy - length / 2);
        ctx.lineTo(cx + k * gap, cy + length / 2);
      } else {
        ctx.moveTo(cx - length / 2, cy + k * gap);
        ctx.lineTo(cx + length / 2, cy + k * gap);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

/** Oil flask, brass key and cyan compass shard — each a distinct silhouette. */
function drawPickup(ctx, item, geo) {
  const cols = geo.cols;
  const { x: cx, y: cy } = cellCenter(geo, item.cell, cols);
  const c = geo.cell;
  ctx.save();
  if (item.type === 'key') {
    ctx.shadowColor = PALETTE.key;
    ctx.shadowBlur = c * 0.5;
    ctx.strokeStyle = PALETTE.key;
    ctx.lineWidth = Math.max(2, c * 0.09);
    ctx.beginPath();
    ctx.arc(cx - c * 0.1, cy - c * 0.07, c * 0.12, 0, Math.PI * 2);
    ctx.moveTo(cx - c * 0.02, cy + c * 0.02);
    ctx.lineTo(cx + c * 0.22, cy + c * 0.24);
    ctx.moveTo(cx + c * 0.1, cy + c * 0.12);
    ctx.lineTo(cx + c * 0.2, cy + c * 0.04);
    ctx.stroke();
  } else if (item.type === 'flask') {
    ctx.shadowColor = PALETTE.flask;
    ctx.shadowBlur = c * 0.45;
    ctx.fillStyle = '#d8e9df';
    roundedPath(ctx, cx - c * 0.14, cy - c * 0.06, c * 0.28, c * 0.34, c * 0.08);
    ctx.fill();
    ctx.fillStyle = PALETTE.flask;
    roundedPath(ctx, cx - c * 0.12, cy + c * 0.06, c * 0.24, c * 0.2, c * 0.06);
    ctx.fill();
    ctx.fillStyle = PALETTE.brassDark;
    ctx.fillRect(cx - c * 0.07, cy - c * 0.15, c * 0.14, c * 0.12);
  } else if (item.type === 'shard') {
    ctx.shadowColor = PALETTE.shard;
    ctx.shadowBlur = c * 0.6;
    ctx.fillStyle = PALETTE.shard;
    ctx.beginPath();
    ctx.moveTo(cx, cy - c * 0.23);
    ctx.lineTo(cx + c * 0.16, cy);
    ctx.lineTo(cx, cy + c * 0.23);
    ctx.lineTo(cx - c * 0.16, cy);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#e6ffff';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.restore();
}

/** The exit: a stepped stone arch with a light shaft, the thing every route is for. */
function drawExitGate(ctx, state, geo) {
  const c = geo.cell;
  const { x, y } = cellCenter(geo, state.maze.exit, state.maze.cols);
  ctx.save();
  const shaft = ctx.createLinearGradient(0, geo.mazeY, 0, y + c / 2);
  shaft.addColorStop(0, 'rgba(154, 246, 207, 0)');
  shaft.addColorStop(1, 'rgba(154, 246, 207, 0.16)');
  ctx.fillStyle = shaft;
  ctx.beginPath();
  ctx.moveTo(x - c * 0.42, geo.mazeY);
  ctx.lineTo(x + c * 0.42, geo.mazeY);
  ctx.lineTo(x + c * 0.3, y + c * 0.1);
  ctx.lineTo(x - c * 0.3, y + c * 0.1);
  ctx.closePath();
  ctx.fill();

  ctx.shadowColor = PALETTE.exit;
  ctx.shadowBlur = c * 0.7;
  const doorway = ctx.createLinearGradient(0, y - c * 0.36, 0, y + c * 0.34);
  doorway.addColorStop(0, '#d9fff0');
  doorway.addColorStop(0.45, PALETTE.exit);
  doorway.addColorStop(1, '#1c6d62');
  roundedPath(ctx, x - c * 0.26, y - c * 0.36, c * 0.52, c * 0.7, c * 0.22);
  ctx.fillStyle = doorway;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#e8ffd9';
  ctx.lineWidth = Math.max(2, c * 0.07);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(8, 48, 44, 0.55)';
  ctx.lineWidth = 1.5;
  for (let step = 0; step < 3; step += 1) {
    const sy = y + c * (0.08 + step * 0.09);
    ctx.beginPath();
    ctx.moveTo(x - c * (0.2 - step * 0.03), sy);
    ctx.lineTo(x + c * (0.2 - step * 0.03), sy);
    ctx.stroke();
  }
  ctx.restore();
}

/** The lantern-bearer: interpolated position, warm halo, cloak and a bright hand-lamp. */
function drawPlayer(ctx, state, geo) {
  const c = geo.cell;
  const px = geo.mazeX + (state.player.px + 0.5) * c;
  const py = geo.mazeY + (state.player.py + 0.5) * c;
  ctx.save();
  ctx.fillStyle = glow(ctx, px, py, c * 1.5, 'rgba(255, 199, 105, 0.42)');
  ctx.beginPath(); ctx.arc(px, py, c * 1.5, 0, Math.PI * 2); ctx.fill();

  ctx.fillStyle = '#0b1f27';
  ctx.beginPath();
  ctx.moveTo(px, py - c * 0.34);
  ctx.lineTo(px + c * 0.26, py + c * 0.3);
  ctx.lineTo(px - c * 0.26, py + c * 0.3);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 220, 150, 0.75)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(px, py - c * 0.16, c * 0.13, 0, Math.PI * 2);
  ctx.fillStyle = '#f0d9ac';
  ctx.fill();

  const lampX = px + c * 0.3;
  const lampY = py + c * 0.14;
  ctx.shadowColor = PALETTE.lantern;
  ctx.shadowBlur = c * 0.9;
  ctx.fillStyle = PALETTE.lanternHot;
  ctx.beginPath();
  ctx.arc(lampX, lampY, c * 0.13, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ---- lantern light and fog -------------------------------------------------------

let fogCanvas = null;
let fogKey = '';

/**
 * Fog of war on its own offscreen layer: fully punched out for lit cells, half for
 * remembered cells. Doing this offscreen keeps the punched holes from erasing the maze.
 */
export function drawLanternLight(ctx, state, geo) {
  const key = `${geo.mazeX}:${geo.mazeY}:${geo.cell}:${state.maze.cols}:${state.maze.rows}`;
  if (!fogCanvas || fogKey !== key) {
    fogCanvas = document.createElement('canvas');
    fogCanvas.width = geo.mazeW;
    fogCanvas.height = geo.mazeH;
    fogKey = key;
  }
  const fog = fogCanvas.getContext('2d');
  fog.clearRect(0, 0, fogCanvas.width, fogCanvas.height);
  fog.fillStyle = 'rgba(2, 10, 14, 0.955)';
  fog.fillRect(0, 0, fogCanvas.width, fogCanvas.height);
  fog.globalCompositeOperation = 'destination-out';
  const c = geo.cell;
  for (const cell of state.explored) {
    const x = (cell % state.maze.cols) * c;
    const y = Math.floor(cell / state.maze.cols) * c;
    // Remembered cells keep some gloom for the lantern mood, but stay legible.
    fog.fillStyle = 'rgba(0, 0, 0, 0.72)';
    fog.fillRect(x, y, c, c);
  }
  fog.fillStyle = 'rgba(0, 0, 0, 1)';
  for (const cell of state.visible) {
    const x = (cell % state.maze.cols) * c;
    const y = Math.floor(cell / state.maze.cols) * c;
    fog.fillRect(x, y, c, c);
  }
  fog.globalCompositeOperation = 'source-over';
  ctx.drawImage(fogCanvas, geo.mazeX, geo.mazeY);

  // Warm lantern pool over the lit area.
  const player = cellCenter(geo, state.player.cell, state.maze.cols);
  const radius = c * (PLAY.lanternSteps + 1.2);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = glow(ctx, player.x, player.y, radius, 'rgba(255, 178, 72, 0.2)');
  ctx.fillRect(geo.mazeX, geo.mazeY, geo.mazeW, geo.mazeH);
  ctx.restore();

  drawExitBeacon(ctx, state, geo);

  // Dead ends gutter and warning flicker when oil is scarce.
  const inDeadEnd = playerInDeadEnd(state);
  const lowOil = state.oil < 26;
  if (inDeadEnd || lowOil) {
    const strength = lowOil ? 0.32 : 0.16;
    const pulse = 0.65 + 0.35 * Math.sin(state.timeMs / 110);
    const edge = ctx.createLinearGradient(geo.mazeX, 0, geo.mazeX + geo.mazeW, 0);
    edge.addColorStop(0, `rgba(255, 80, 50, ${strength * pulse})`);
    edge.addColorStop(0.18, 'rgba(255, 80, 50, 0)');
    edge.addColorStop(0.82, 'rgba(255, 80, 50, 0)');
    edge.addColorStop(1, `rgba(255, 80, 50, ${strength * pulse})`);
    ctx.fillStyle = edge;
    ctx.fillRect(geo.mazeX, geo.mazeY, geo.mazeW, geo.mazeH);
  }
}

/**
 * A bright gold-green stair gate pinned to the exit cell, with an EXIT tag above it.
 * Drawn after the fog so the exit reads at a glance wherever it has been marked or seen.
 */
function drawExitMarker(ctx, x, y, c, pulse) {
  ctx.save();
  const w = c * 0.6;
  const h = c * 0.62;
  const top = y - h * 0.45;

  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = glow(ctx, x, top + h / 2, c * 0.9, `rgba(154, 246, 207, ${0.22 * pulse})`);
  ctx.fillRect(x - c, top - c, c * 2, c * 2);
  ctx.globalCompositeOperation = 'source-over';

  // Gate frame: gold at the lintel fading to green at the threshold.
  ctx.shadowColor = PALETTE.exit;
  ctx.shadowBlur = c * (0.5 + 0.25 * pulse);
  const frame = ctx.createLinearGradient(x, top, x, top + h);
  frame.addColorStop(0, PALETTE.lantern);
  frame.addColorStop(1, PALETTE.exit);
  ctx.fillStyle = frame;
  roundedPath(ctx, x - w / 2, top, w, h, c * 0.14);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = PALETTE.lanternHot;
  ctx.lineWidth = Math.max(1.5, c * 0.05);
  ctx.stroke();

  // Dark doorway inset with ascending steps makes the "stair gate" unmistakable.
  ctx.fillStyle = '#0c3a35';
  roundedPath(ctx, x - w * 0.34, top + h * 0.13, w * 0.68, h * 0.79, c * 0.09);
  ctx.fill();
  ctx.strokeStyle = PALETTE.exit;
  ctx.lineWidth = Math.max(1.5, c * 0.055);
  for (let step = 0; step < 3; step += 1) {
    const sy = top + h * (0.76 - step * 0.2);
    const half = w * (0.28 - step * 0.04);
    ctx.beginPath();
    ctx.moveTo(x - half, sy);
    ctx.lineTo(x + half, sy);
    ctx.stroke();
  }

  ctx.font = `700 ${Math.max(9, Math.round(c * 0.28))}px monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.shadowColor = 'rgba(2, 12, 16, 0.95)';
  ctx.shadowBlur = 5;
  ctx.fillStyle = PALETTE.lanternHot;
  ctx.fillText('EXIT', x, top - c * 0.08);
  ctx.restore();
}

/** The stair gate's beacon cuts through fog, so the exit is always worth finding. */
function drawExitBeacon(ctx, state, geo) {
  const c = geo.cell;
  const { x, y } = cellCenter(geo, state.maze.exit, state.maze.cols);
  const pulse = 0.7 + 0.3 * Math.sin(state.timeMs / 380);
  const reach = c * (state.compassFound ? 2.8 : 1.9);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = glow(ctx, x, y - c * 0.4, reach, `rgba(140, 255, 210, ${0.16 * pulse})`);
  ctx.fillRect(x - reach, y - reach * 2, reach * 2, reach * 2);
  ctx.strokeStyle = `rgba(170, 255, 220, ${0.5 * pulse})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, c * (0.42 + 0.06 * pulse), 0, Math.PI * 2);
  ctx.stroke();
  if (state.compassFound) {
    ctx.strokeStyle = 'rgba(170, 255, 220, 0.24)';
    ctx.beginPath();
    ctx.moveTo(x, geo.mazeY);
    ctx.lineTo(x, y - c * 0.4);
    ctx.stroke();
  }
  ctx.restore();

  // Mark the exit cell itself once it is charted (a shard) or has been seen.
  if (state.compassFound || state.explored.has(state.maze.exit)) {
    drawExitMarker(ctx, x, y, c, pulse);
  }
}

// ---- HUD ------------------------------------------------------------------------

/** Top strip: level, clock, steps, oil gauge, keys and shards, always visible. */
export function drawHud(ctx, state, geo) {
  const h = LAYOUT.hudHeight;
  const band = ctx.createLinearGradient(0, 0, 0, h);
  band.addColorStop(0, '#0b2a33');
  band.addColorStop(1, '#071b22');
  ctx.fillStyle = band;
  ctx.fillRect(0, 0, geo.width, h);
  ctx.strokeStyle = PALETTE.panelEdge;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, h - 1); ctx.lineTo(geo.width, h - 1); ctx.stroke();

  // Lantern emblem and title.
  ctx.save();
  ctx.shadowColor = PALETTE.lantern;
  ctx.shadowBlur = 14;
  ctx.fillStyle = PALETTE.lantern;
  ctx.beginPath(); ctx.arc(34, 32, 9, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  label(ctx, 'LANTERN BELOW', 54, 38, '700 22px "DejaVu Sans", sans-serif', PALETTE.lanternHot);
  label(ctx, 'A MAZE DESCENT', 54, 60, '600 11px monospace', PALETTE.textDim);

  drawStat(ctx, 'LEVEL', `${String(state.level).padStart(2, '0')}/${MAX_LEVEL}`, 280);
  drawStat(ctx, 'TIME', formatTime(state.timeMs), 410);
  drawStat(ctx, 'STEPS', String(state.steps).padStart(4, '0'), 590);
  drawOilGauge(ctx, state, 720, 258);
  drawStat(ctx, 'KEYS', String(state.keys).padStart(2, '0'), 1010);
  drawStat(ctx, 'SHARDS', `${state.shards}/${state.compassFound ? Math.max(1, countShards(state)) : countShards(state)}`, 1110);

  label(ctx, state.phase === 'playing' ? 'EXPLORING' : state.phase.toUpperCase(), 1256, 68, '600 11px monospace', PALETTE.textDim, 'right');

  // A controls strip lives in the HUD itself, so no player has to guess how to move.
  ctx.fillStyle = 'rgba(2, 12, 16, 0.62)';
  ctx.fillRect(0, h - 23, geo.width, 23);
  label(ctx, 'CONTROLS  WASD / ARROWS move   ·   CLICK walk or pathfind   ·   SPACE chalk   ·   R rope recall   ·   P pause   ·   M mute   ·   N new seed   ·   ENTER confirm', 24, h - 7, '600 12px monospace', PALETTE.textDim);
}

function countShards(state) {
  let total = 0;
  for (const item of state.items.values()) if (item.type === 'shard') total += 1;
  return total;
}

function drawStat(ctx, name, value, x) {
  label(ctx, name, x, 36, '700 11px monospace', PALETTE.textDim);
  label(ctx, value, x, 68, '700 23px monospace', PALETTE.text);
}

function drawOilGauge(ctx, state, x, w) {
  label(ctx, 'OIL', x, 36, '700 11px monospace', PALETTE.textDim);
  const barY = 50;
  const barH = 18;
  roundedPath(ctx, x, barY, w, barH, 9);
  ctx.fillStyle = '#041317';
  ctx.fill();
  ctx.strokeStyle = PALETTE.panelEdge;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  const fill = Math.max(0, Math.min(1, state.oil / PLAY.oilMax));
  if (fill > 0.001) {
    roundedPath(ctx, x + 2, barY + 2, Math.max(4, (w - 4) * fill), barH - 4, 7);
    const gradient = ctx.createLinearGradient(x, 0, x + w, 0);
    if (state.oil < 26) {
      gradient.addColorStop(0, PALETTE.danger);
      gradient.addColorStop(1, '#ffb15c');
    } else {
      gradient.addColorStop(0, PALETTE.amber);
      gradient.addColorStop(1, PALETTE.lantern);
    }
    ctx.fillStyle = gradient;
    ctx.fill();
  }
  label(ctx, `${Math.ceil(state.oil)}%`, x + w, 68, '600 11px monospace', state.oil < 26 ? PALETTE.danger : PALETTE.textDim, 'right');
}

// ---- sidebar --------------------------------------------------------------------

/** Survey map, compass, field notes and always-visible controls on the right. */
export function drawSidebar(ctx, state, geo) {
  const s = geo.sidebar;
  panel(ctx, s.x, s.y, s.w, s.h, 'rgba(6, 24, 30, 0.94)');
  label(ctx, "CARTOGRAPHER'S DESK", s.x + 18, s.y + 30, '700 13px monospace', PALETTE.lantern);
  drawMinimap(ctx, state, geo);
  drawCompass(ctx, state, geo);
  drawFieldNotes(ctx, state, geo);

  const controls = ['MOVE  WASD / Arrows  ·  click to walk', 'SPACE chalk   R rope   P pause', 'M mute   N new seed'];
  controls.forEach((line, i) => label(ctx, line, s.x + 18, s.y + s.h - 54 + i * 18, '500 11px monospace', PALETTE.textDim));
}

/** Explored cells fill in as you walk; the exit beacon appears only with a shard. */
export function drawMinimap(ctx, state, geo) {
  const m = geo.minimap;
  panel(ctx, m.x, m.y, m.w, m.h, '#05161c', 'rgba(80, 150, 155, 0.5)', 8);
  const exploredPct = Math.round((state.explored.size / (state.maze.cols * state.maze.rows)) * 100);
  label(ctx, `MAP ${exploredPct}%`, m.x + 12, m.y + 21, '700 16px monospace', PALETTE.lantern);
  const totalShards = countShards(state);
  label(ctx, state.compassFound ? 'EXITS MARKED' : `Lv ${state.level} · ${state.maze.cols}×${state.maze.rows}`, m.x + m.w - 12, m.y + 20, '600 10px monospace', state.compassFound ? PALETTE.exit : PALETTE.textDim, 'right');

  const pad = 12;
  const top = m.y + 30;
  const size = Math.min((m.w - pad * 2) / state.maze.cols, (m.h - top + m.y - pad) / state.maze.rows);
  const ox = m.x + (m.w - size * state.maze.cols) / 2;
  const oy = top + (m.h - (top - m.y) - size * state.maze.rows) / 2;

  for (const cell of state.explored) {
    const x = ox + (cell % state.maze.cols) * size;
    const y = oy + Math.floor(cell / state.maze.cols) * size;
    ctx.fillStyle = state.visible.has(cell) ? 'rgba(120, 210, 205, 0.8)' : 'rgba(72, 140, 145, 0.5)';
    ctx.fillRect(x, y, Math.max(1, size - 1), Math.max(1, size - 1));
  }
  for (const item of state.items.values()) {
    if (item.taken || !state.explored.has(item.cell)) continue;
    const x = ox + (item.cell % state.maze.cols) * size + size / 2;
    const y = oy + Math.floor(item.cell / state.maze.cols) * size + size / 2;
    ctx.fillStyle = item.type === 'key' ? PALETTE.key : item.type === 'flask' ? PALETTE.flask : PALETTE.shard;
    ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
  }
  for (const gate of state.gates.values()) {
    if (!state.explored.has(gate.cell)) continue;
    const x = ox + (gate.cell % state.maze.cols) * size + size / 2;
    const y = oy + Math.floor(gate.cell / state.maze.cols) * size + size / 2;
    ctx.fillStyle = gate.unlocked ? 'rgba(224, 173, 72, 0.6)' : PALETTE.brass;
    ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
  }
  for (const gate of state.tideGates) {
    if (!state.explored.has(gate.a) || !state.explored.has(gate.b)) continue;
    const ax = gate.a % state.maze.cols;
    const ay = Math.floor(gate.a / state.maze.cols);
    const bx = gate.b % state.maze.cols;
    const by = Math.floor(gate.b / state.maze.cols);
    const x = ox + (ax + bx + 1) * size / 2;
    const y = oy + (ay + by + 1) * size / 2;
    ctx.fillStyle = gate.open ? 'rgba(95, 208, 255, 0.85)' : 'rgba(255, 115, 84, 0.95)';
    ctx.fillRect(x - 2, y - 2, 4, 4);
  }
  if (state.compassFound) {
    const x = ox + (state.maze.exit % state.maze.cols) * size + size / 2;
    const y = oy + Math.floor(state.maze.exit / state.maze.cols) * size + size / 2;
    ctx.save();
    ctx.shadowColor = PALETTE.lantern;
    ctx.shadowBlur = 10;
    ctx.fillStyle = PALETTE.brass;
    ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.font = '700 9px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = PALETTE.lanternHot;
    ctx.fillText('EXIT', x, y - 5);
    ctx.restore();
  }
  const px = ox + (state.player.px + 0.5) * size;
  const py = oy + (state.player.py + 0.5) * size;
  ctx.save();
  ctx.shadowColor = PALETTE.lantern;
  ctx.shadowBlur = 8;
  ctx.fillStyle = PALETTE.lanternHot;
  ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  label(ctx, `CHALK ${state.chalkMarks.length}  ·  KEYS ${state.keys}  ·  SHARDS ${state.shards}/${totalShards}`, m.x + 12, m.y + m.h - 8, '600 10px monospace', PALETTE.textDim);
}

/** Compass shard reward: a bearing toward the exit, recomputed from the real maze graph. */
export function drawCompass(ctx, state, geo) {
  const s = geo.sidebar;
  const x = s.x + 18;
  const y = s.y + 320;
  const w = s.w - 36;
  const h = 112;
  panel(ctx, x, y, w, h, '#061b21', 'rgba(80, 150, 155, 0.4)', 8);
  label(ctx, 'COMPASS', x + 12, y + 20, '700 11px monospace', PALETTE.textDim);

  const cx = x + 42;
  const cy = y + 62;
  ctx.save();
  ctx.strokeStyle = state.compassFound ? PALETTE.shard : 'rgba(120, 160, 160, 0.3)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, 28, 0, Math.PI * 2); ctx.stroke();
  for (let i = 0; i < 8; i += 1) {
    const angle = (i * Math.PI) / 4;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * 24, cy + Math.sin(angle) * 24);
    ctx.lineTo(cx + Math.cos(angle) * 28, cy + Math.sin(angle) * 28);
    ctx.stroke();
  }
  if (state.compassFound) {
    const path = shortestPath(state.maze, state.player.cell, state.maze.exit);
    const step = path && path.length > 1 ? path[1] : state.maze.exit;
    const dir = DIRECTIONS.find((d) => {
      const dx = (step % state.maze.cols) - (state.player.cell % state.maze.cols);
      const dy = Math.floor(step / state.maze.cols) - Math.floor(state.player.cell / state.maze.cols);
      return d.dx === dx && d.dy === dy;
    });
    const angle = dir ? [ -Math.PI / 2, 0, Math.PI / 2, Math.PI ][['N', 'E', 'S', 'W'].indexOf(dir.name)] : 0;
    ctx.shadowColor = PALETTE.shard;
    ctx.shadowBlur = 12;
    ctx.fillStyle = PALETTE.shard;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * 22, cy + Math.sin(angle) * 22);
    ctx.lineTo(cx + Math.cos(angle + 2.5) * 9, cy + Math.sin(angle + 2.5) * 9);
    ctx.lineTo(cx + Math.cos(angle - 2.5) * 9, cy + Math.sin(angle - 2.5) * 9);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  label(ctx, state.compassFound ? 'BEARING ACQUIRED' : 'BEARING SEALED', x + 84, y + 48, '700 12px monospace', state.compassFound ? PALETTE.shard : PALETTE.textDim);
  label(ctx, state.compassFound ? 'Light shaft · follow the glow' : 'Find a compass shard to reveal the exit', x + 84, y + 70, '500 10px monospace', PALETTE.textDim);
  label(ctx, state.compassFound ? `Steps to gate ~${Math.max(1, shortestPath(state.maze, state.player.cell, state.maze.exit)?.length ?? 1)}` : '', x + 84, y + 88, '600 10px monospace', PALETTE.exit);
}

/** Field notes: the resources and hazards that turn a maze into a puzzle. */
function drawFieldNotes(ctx, state, geo) {
  const s = geo.sidebar;
  const x = s.x + 18;
  const y = s.y + 448;
  label(ctx, 'FIELD NOTES', x, y, '700 11px monospace', PALETTE.textDim);
  const deadEnd = playerInDeadEnd(state);
  const tideOpen = state.tideGates.filter((gate) => gate.open).length;
  const lines = [
    `Chalk marks      ${state.chalkMarks.length}`,
    `Rope recall       ${PLAY.ropeOilCost} oil`,
    `Tide gates        ${state.tideGates.length ? `${tideOpen}/${state.tideGates.length} open` : 'none'}`,
    deadEnd ? 'DEAD END — oil guttering!' : 'Passages hold steady',
  ];
  lines.forEach((line, i) => label(ctx, line, x, y + 22 + i * 19, '500 12px monospace', i === 3 && deadEnd ? PALETTE.danger : PALETTE.text));

  // The tide timer is always on screen: a wrong route can be waited out, but only briefly.
  if (state.tideGates.length > 0) {
    const period = PLAY.tidePeriodMs;
    const phase = state.tideGates[0].phase;
    const remaining = period - ((state.timeMs + phase) % period);
    const barY = y + 100;
    const barW = s.w - 36;
    label(ctx, `TIDE FLIP IN ${(remaining / 1000).toFixed(1)}s`, x, barY, '600 11px monospace', PALETTE.tide);
    roundedPath(ctx, x, barY + 7, barW, 7, 4);
    ctx.fillStyle = '#041317';
    ctx.fill();
    roundedPath(ctx, x + 1, barY + 8, Math.max(2, (barW - 2) * (1 - remaining / period)), 5, 3);
    ctx.fillStyle = state.tideGates[0].open ? PALETTE.tide : PALETTE.danger;
    ctx.fill();
  }
}

// ---- overlay panels -------------------------------------------------------------

/** Title, pause, game-over, level-clear and victory overlays, with clickable buttons. */
export function drawPanels(ctx, state, geo) {
  geo.buttons = {};
  if (state.phase === 'playing') return;
  ctx.fillStyle = 'rgba(2, 9, 13, 0.74)';
  ctx.fillRect(0, 0, geo.width, geo.height);

  const w = 660;
  const h = state.phase === 'levelclear' || state.phase === 'victory' ? 430 : 400;
  const x = (geo.width - w) / 2;
  const y = (geo.height - h) / 2;
  panel(ctx, x, y, w, h, '#08212a', PALETTE.brass, 16);
  ctx.save();
  ctx.strokeStyle = 'rgba(224, 173, 72, 0.35)';
  ctx.lineWidth = 1;
  roundedPath(ctx, x + 8, y + 8, w - 16, h - 16, 12);
  ctx.stroke();
  ctx.restore();

  const cx = x + w / 2;
  const heading = {
    title: 'LANTERN BELOW',
    paused: 'PAUSED',
    gameover: 'THE LIGHT WENT OUT',
    levelclear: 'STAIRWAY FOUND',
    victory: 'THE DESCENT IS COMPLETE',
  }[state.phase] ?? '';

  ctx.save();
  ctx.shadowColor = PALETTE.brass;
  ctx.shadowBlur = 22;
  label(ctx, heading, cx, y + 74, '700 38px "DejaVu Sans", sans-serif', PALETTE.lanternHot, 'center');
  ctx.restore();

  if (state.phase === 'title') {
    label(ctx, 'A lantern, a map that fills, and oil that will not wait.', cx, y + 116, '500 15px "DejaVu Sans", sans-serif', PALETTE.text, 'center');
    [
      'WASD / ARROWS  move      CLICK  walk or pathfind',
      'SPACE  chalk a junction      R  rope back (costs oil)',
      'Brass gates need keys · shards reveal the exit',
      'Dead ends gutter your oil · tide gates change the route',
    ].forEach((line, i) => label(ctx, line, cx, y + 166 + i * 28, '500 13px monospace', PALETTE.textDim, 'center'));
  } else if (state.phase === 'paused') {
    label(ctx, 'The maze waits. Your oil does not.', cx, y + 124, '500 15px "DejaVu Sans", sans-serif', PALETTE.text, 'center');
    label(ctx, `LEVEL ${state.level}   ${formatTime(state.timeMs)}   ${state.steps} steps`, cx, y + 168, '600 16px monospace', PALETTE.textDim, 'center');
  } else if (state.phase === 'gameover') {
    label(ctx, 'A wrong turn cost too much. The dark closes in.', cx, y + 130, '500 16px "DejaVu Sans", sans-serif', PALETTE.text, 'center');
    label(ctx, `LEVEL ${state.level}   ${formatTime(state.timeMs)}   ${state.steps} steps`, cx, y + 180, '600 16px monospace', PALETTE.textDim, 'center');
  } else {
    const grade = state.grade ?? 'A';
    ctx.save();
    ctx.shadowColor = PALETTE.lantern;
    ctx.shadowBlur = 30;
    label(ctx, grade, cx, y + 200, '700 92px "DejaVu Sans", sans-serif', PALETTE.lantern, 'center');
    ctx.restore();
    label(ctx, state.phase === 'victory' ? 'You found every stairway.' : 'The stair glows behind you.', cx, y + 112, '500 15px "DejaVu Sans", sans-serif', PALETTE.text, 'center');
    label(ctx, `TIME ${formatTime(state.timeMs)}     STEPS ${state.steps}     OIL ${Math.ceil(state.oil)}%`, cx, y + 254, '600 15px monospace', PALETTE.text, 'center');
  }

  const primary = {
    title: 'DESCEND',
    paused: 'RESUME',
    gameover: 'RETRY LEVEL',
    levelclear: 'NEXT LEVEL',
    victory: 'NEW DESCENT',
  }[state.phase];
  const secondary = state.phase === 'levelclear' ? 'REPLAY LEVEL' : 'NEW SEED';
  geo.buttons.primary = drawButton(ctx, primary, cx - 232, y + h - 86, 224, 52, true);
  geo.buttons.secondary = drawButton(ctx, secondary, cx + 8, y + h - 86, 224, 52, false);
  label(ctx, 'ENTER  primary     ·     CLICK  a button', cx, y + h - 16, '500 11px monospace', PALETTE.textDim, 'center');
}

function drawButton(ctx, text, x, y, w, h, primary) {
  panel(ctx, x, y, w, h, primary ? '#17453f' : '#0b2830', primary ? PALETTE.lantern : PALETTE.panelEdge, 10);
  label(ctx, text, x + w / 2, y + h / 2 + 6, '700 16px monospace', primary ? PALETTE.lanternHot : PALETTE.text, 'center');
  return { x, y, w, h };
}

// ---- top-level scene ------------------------------------------------------------

/** Draw the entire frame in layer order. Called once per animation frame. */
export function drawScene(ctx, state, geo) {
  ctx.clearRect(0, 0, geo.width, geo.height);
  drawBackdrop(ctx, geo);
  ctx.save();
  if (state.bumpMs > 0) {
    const strength = (state.bumpMs / 200) * 4;
    ctx.translate(Math.sin(state.bumpMs * 0.09) * strength, Math.cos(state.bumpMs * 0.13) * strength * 0.6);
  }
  drawMaze(ctx, state, geo);
  drawLanternLight(ctx, state, geo);
  ctx.restore();
  drawHud(ctx, state, geo);
  drawSidebar(ctx, state, geo);
  drawPanels(ctx, state, geo);
}
