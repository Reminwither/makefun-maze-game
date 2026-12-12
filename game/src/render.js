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
    minimap: { x: sidebar.x + 14, y: sidebar.y + 40, w: sidebar.w - 28, h: 362 },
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

/** Warm-lit teal stone behind the playfield: brighter overall, gentle vignette. */
export function drawBackdrop(ctx, geo) {
  const background = ctx.createLinearGradient(0, 0, geo.width, geo.height);
  background.addColorStop(0, '#12343c');
  background.addColorStop(0.55, PALETTE.backdrop);
  background.addColorStop(1, '#0a1e25');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, geo.width, geo.height);

  ctx.strokeStyle = 'rgba(180, 220, 205, 0.06)';
  ctx.lineWidth = 1;
  for (let x = 0; x < geo.width; x += 32) {
    ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, geo.height); ctx.stroke();
  }
  for (let y = 0; y < geo.height; y += 32) {
    ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(geo.width, y + 0.5); ctx.stroke();
  }
  const vignette = ctx.createRadialGradient(geo.width / 2, geo.height / 2, 220, geo.width / 2, geo.height / 2, 860);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.34)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, geo.width, geo.height);
}

// ---- maze -----------------------------------------------------------------------

/** Floor, wall masonry, gates, pickups, chalk, exit gate and the lantern-bearer. */
export function drawMaze(ctx, state, geo) {
  const maze = state.maze;
  const cell = geo.cell;
  const thickness = Math.max(4, Math.round(cell * 0.15));

  // Corridor floors: surveyed cells are bright warm ochre, unexplored cells a cool
  // dark teal. The fog layer only dims the latter to a silhouette, never to black.
  for (let i = 0; i < maze.cells.length; i += 1) {
    const x = i % maze.cols;
    const y = Math.floor(i / maze.cols);
    const px = geo.mazeX + x * cell;
    const py = geo.mazeY + y * cell;
    const light = statHash(i) > 0.55;
    const seen = state.explored.has(i);
    ctx.fillStyle = seen
      ? (light ? PALETTE.floorWarmAlt : PALETTE.floorWarm)
      : (light ? PALETTE.floorColdAlt : PALETTE.floorCold);
    ctx.fillRect(px + 1, py + 1, cell - 2, cell - 2);
  }

  // Wall segments: a thick dark core divided by warm lit edges. The core is drawn
  // on every wall so the whole maze shape reads even under fog.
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

  ctx.lineWidth = thickness + 4;
  ctx.strokeStyle = PALETTE.wallCore;
  ctx.beginPath();
  for (const [x1, y1, x2, y2] of segments) {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  }
  ctx.stroke();

  // Dim edge on every wall keeps the silhouette of the whole maze visible.
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = PALETTE.wallLineDim;
  ctx.beginPath();
  for (const [x1, y1, x2, y2] of segments) {
    ctx.moveTo(x1, y1 - thickness * 0.3);
    ctx.lineTo(x2, y2 - thickness * 0.3);
  }
  ctx.stroke();

  // Surveyed walls get a bright warm highlight for instant read at thumbnail size.
  ctx.lineWidth = Math.max(2, thickness * 0.42);
  ctx.strokeStyle = PALETTE.wallLineLit;
  ctx.beginPath();
  for (const [x1, y1, x2, y2] of seenSegments) {
    ctx.moveTo(x1, y1 - thickness * 0.3);
    ctx.lineTo(x2, y2 - thickness * 0.3);
  }
  ctx.stroke();

  drawTrail(ctx, state, geo);
  drawChalkMarks(ctx, state, geo);
  drawTideGates(ctx, state, geo);
  for (const gate of state.gates.values()) drawBrassGate(ctx, gate, geo);
  for (const item of state.items.values()) {
    if (!item.taken) drawPickup(ctx, item, geo);
  }
  drawExitGate(ctx, state, geo);
  drawPlayer(ctx, state, geo);
}

/**
 * Breadcrumb of the route already walked: a dotted amber thread with small nodes,
 * so progress and map-filling read at a glance. Retraced steps simply overlay.
 */
function drawTrail(ctx, state, geo) {
  const trail = state.trail;
  if (!trail || trail.length < 2) return;
  const c = geo.cell;
  ctx.save();
  ctx.shadowColor = PALETTE.amber;
  ctx.shadowBlur = c * 0.35;
  ctx.strokeStyle = 'rgba(255, 196, 92, 0.85)';
  ctx.lineWidth = Math.max(2, c * 0.09);
  ctx.lineCap = 'round';
  ctx.setLineDash([Math.max(2, c * 0.12), Math.max(3, c * 0.18)]);
  ctx.beginPath();
  for (let i = 0; i < trail.length; i += 1) {
    const { x, y } = cellCenter(geo, trail[i], state.maze.cols);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(255, 224, 150, 0.95)';
  const step = trail.length > 60 ? Math.ceil(trail.length / 60) : 1;
  for (let i = 0; i < trail.length; i += step) {
    const { x, y } = cellCenter(geo, trail[i], state.maze.cols);
    ctx.beginPath();
    ctx.arc(x, y, Math.max(1.4, c * 0.07), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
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

/** The lantern-bearer: a big glowing figure with a soft light pool and a hot hand-lamp. */
function drawPlayer(ctx, state, geo) {
  const c = geo.cell;
  const px = geo.mazeX + (state.player.px + 0.5) * c;
  const py = geo.mazeY + (state.player.py + 0.5) * c;
  const pulse = 0.85 + 0.15 * Math.sin(state.timeMs / 240);
  ctx.save();

  // Soft warm light radius around the player.
  const reach = c * 2.2;
  ctx.fillStyle = glow(ctx, px, py, reach, `rgba(255, 186, 86, ${0.36 * pulse})`);
  ctx.beginPath(); ctx.arc(px, py, reach, 0, Math.PI * 2); ctx.fill();

  // Pulsing ring makes the bearer obvious even at thumbnail size.
  ctx.strokeStyle = `rgba(255, 226, 160, ${0.55 * pulse})`;
  ctx.lineWidth = Math.max(2, c * 0.07);
  ctx.beginPath(); ctx.arc(px, py, c * 0.62, 0, Math.PI * 2); ctx.stroke();

  // Dark hooded silhouette with a bright amber rim (about twice the old size).
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = c * 0.45;
  ctx.shadowOffsetY = c * 0.12;
  ctx.fillStyle = '#0f2830';
  ctx.beginPath();
  ctx.moveTo(px, py - c * 0.5);
  ctx.lineTo(px + c * 0.42, py + c * 0.42);
  ctx.lineTo(px - c * 0.42, py + c * 0.42);
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = 'rgba(255, 220, 150, 0.95)';
  ctx.lineWidth = Math.max(2, c * 0.075);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(px, py - c * 0.2, c * 0.19, 0, Math.PI * 2);
  ctx.fillStyle = '#ffe6ae';
  ctx.fill();

  // Over-sized hand lantern with a white-hot core and a long amber halo.
  const lampX = px + c * 0.52;
  const lampY = py + c * 0.2;
  ctx.shadowColor = PALETTE.lantern;
  ctx.shadowBlur = c * 1.2;
  ctx.fillStyle = glow(ctx, lampX, lampY, c * 0.56, 'rgba(255, 246, 210, 0.95)', 'rgba(255, 170, 60, 0)');
  ctx.beginPath(); ctx.arc(lampX, lampY, c * 0.56, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fffdf2';
  ctx.beginPath(); ctx.arc(lampX, lampY, c * 0.22, 0, Math.PI * 2); ctx.fill();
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
  // Unexplored cells keep a dim silhouette of the maze (~38% brightness), never black.
  fog.fillStyle = 'rgba(3, 13, 18, 0.62)';
  fog.fillRect(0, 0, fogCanvas.width, fogCanvas.height);
  fog.globalCompositeOperation = 'destination-out';
  const c = geo.cell;
  for (const cell of state.explored) {
    const x = (cell % state.maze.cols) * c;
    const y = Math.floor(cell / state.maze.cols) * c;
    // Explored cells stay essentially full bright so the map reads at a glance.
    fog.fillStyle = 'rgba(0, 0, 0, 0.92)';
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
 * A big gold-green stairway pinned to the exit cell, with an EXIT tag in a dark pill.
 * Drawn after the fog so the stairway reads at a glance and never floats in a void.
 */
function drawExitMarker(ctx, x, y, c, pulse) {
  ctx.save();
  const w = c * 0.8;
  const h = c * 0.82;
  const top = y - h * 0.5;

  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = glow(ctx, x, top + h / 2, c * 1.15, `rgba(154, 246, 207, ${0.3 * pulse})`);
  ctx.fillRect(x - c * 1.2, top - c, c * 2.4, c * 2.4);
  ctx.globalCompositeOperation = 'source-over';

  // Gate frame: gold at the lintel fading to green at the threshold.
  ctx.shadowColor = PALETTE.exit;
  ctx.shadowBlur = c * (0.6 + 0.3 * pulse);
  const frame = ctx.createLinearGradient(x, top, x, top + h);
  frame.addColorStop(0, PALETTE.lanternHot);
  frame.addColorStop(0.5, PALETTE.lantern);
  frame.addColorStop(1, PALETTE.exit);
  ctx.fillStyle = frame;
  roundedPath(ctx, x - w / 2, top, w, h, c * 0.16);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#f4fff2';
  ctx.lineWidth = Math.max(2, c * 0.07);
  ctx.stroke();

  // Dark doorway inset with ascending steps makes the "stair gate" unmistakable.
  ctx.fillStyle = '#0a3630';
  roundedPath(ctx, x - w * 0.33, top + h * 0.12, w * 0.66, h * 0.8, c * 0.09);
  ctx.fill();
  ctx.strokeStyle = PALETTE.exit;
  ctx.lineWidth = Math.max(2, c * 0.07);
  for (let step = 0; step < 4; step += 1) {
    const sy = top + h * (0.78 - step * 0.17);
    const half = w * (0.27 - step * 0.035);
    ctx.beginPath();
    ctx.moveTo(x - half, sy);
    ctx.lineTo(x + half, sy);
    ctx.stroke();
  }

  // EXIT label on a dark pill so it stays readable over any floor colour.
  const fontSize = Math.max(12, Math.round(c * 0.4));
  ctx.font = `700 ${fontSize}px monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const textW = ctx.measureText('EXIT').width;
  const pillW = textW + fontSize * 0.7;
  const pillH = fontSize * 1.25;
  const pillY = top - pillH * 0.75;
  roundedPath(ctx, x - pillW / 2, pillY - pillH / 2, pillW, pillH, pillH / 2);
  ctx.fillStyle = 'rgba(4, 26, 24, 0.92)';
  ctx.fill();
  ctx.strokeStyle = PALETTE.exit;
  ctx.lineWidth = Math.max(1.5, c * 0.045);
  ctx.stroke();
  ctx.fillStyle = PALETTE.lanternHot;
  ctx.fillText('EXIT', x, pillY + 0.5);
  ctx.restore();
}

/** The stair gate's beacon cuts through fog, so the exit is always worth finding. */
function drawExitBeacon(ctx, state, geo) {
  const c = geo.cell;
  const { x, y } = cellCenter(geo, state.maze.exit, state.maze.cols);
  const pulse = 0.7 + 0.3 * Math.sin(state.timeMs / 380);
  const reach = c * (state.compassFound ? 2.8 : 2.1);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = glow(ctx, x, y - c * 0.4, reach, `rgba(140, 255, 210, ${0.2 * pulse})`);
  ctx.fillRect(x - reach, y - reach * 2, reach * 2, reach * 2);

  // A vertical light beacon rises from the stairway to the top of the maze.
  const beamW = c * (state.compassFound ? 0.72 : 0.5);
  const beam = ctx.createLinearGradient(0, geo.mazeY, 0, y);
  beam.addColorStop(0, `rgba(150, 255, 214, 0)`);
  beam.addColorStop(1, `rgba(160, 255, 216, ${(state.compassFound ? 0.34 : 0.2) * pulse})`);
  ctx.fillStyle = beam;
  ctx.beginPath();
  ctx.moveTo(x - beamW * 0.35, geo.mazeY);
  ctx.lineTo(x + beamW * 0.35, geo.mazeY);
  ctx.lineTo(x + beamW * 0.6, y - c * 0.1);
  ctx.lineTo(x - beamW * 0.6, y - c * 0.1);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = `rgba(180, 255, 224, ${0.6 * pulse})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, c * (0.46 + 0.08 * pulse), 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Always draw the stairway in its cell: the exit is never floating in the void.
  drawExitMarker(ctx, x, y, c, pulse);
}

// ---- HUD ------------------------------------------------------------------------

/** Top strip: level, clock, steps, oil gauge, keys and shards, plus an objective banner. */
export function drawHud(ctx, state, geo) {
  const h = LAYOUT.hudHeight;
  const band = ctx.createLinearGradient(0, 0, 0, h);
  band.addColorStop(0, '#143b44');
  band.addColorStop(1, '#0a242c');
  ctx.fillStyle = band;
  ctx.fillRect(0, 0, geo.width, h);
  ctx.strokeStyle = PALETTE.panelEdge;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, h - 1); ctx.lineTo(geo.width, h - 1); ctx.stroke();

  // Lantern emblem and title.
  ctx.save();
  ctx.shadowColor = PALETTE.lantern;
  ctx.shadowBlur = 16;
  ctx.fillStyle = PALETTE.lantern;
  ctx.beginPath(); ctx.arc(30, 34, 10, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  label(ctx, 'LANTERN BELOW', 50, 42, '700 23px "DejaVu Sans", sans-serif', PALETTE.lanternHot);
  label(ctx, 'A MAZE DESCENT', 50, 64, '600 11px monospace', PALETTE.textDim);

  drawStat(ctx, 'LEVEL', `${String(state.level).padStart(2, '0')}/${MAX_LEVEL}`, 300);
  drawStat(ctx, 'TIME', formatTime(state.timeMs), 420);
  drawStat(ctx, 'STEPS', String(state.steps).padStart(4, '0'), 565);
  drawOilGauge(ctx, state, 690, 200);
  drawStat(ctx, 'KEYS', String(state.keys).padStart(2, '0'), 930);
  drawStat(ctx, 'SHARDS', `${state.shards}/${state.compassFound ? Math.max(1, countShards(state)) : countShards(state)}`, 1030);

  label(ctx, state.phase === 'playing' ? 'EXPLORING' : state.phase.toUpperCase(), 1262, 64, '700 12px monospace', PALETTE.textDim, 'right');

  // One-line objective banner; the controls are trimmed to a single short line.
  const stripY = h - 38;
  ctx.fillStyle = 'rgba(242, 168, 56, 0.14)';
  ctx.fillRect(0, stripY, geo.width, 38);
  ctx.fillStyle = PALETTE.amber;
  ctx.fillRect(0, stripY, geo.width, 2);
  label(ctx, 'OBJECTIVE', 18, stripY + 24, '700 12px monospace', PALETTE.amber);
  label(ctx, objectiveText(state), 116, stripY + 26, '700 18px "DejaVu Sans", sans-serif', PALETTE.lanternHot);
  label(ctx, 'WASD move · CLICK pathfind · SPACE chalk · R recall · ENTER confirm', 1262, stripY + 24, '600 11px monospace', PALETTE.textDim, 'right');
}

/** A large one-line goal that reflects the real state of the run. */
function objectiveText(state) {
  const locked = [...state.gates.values()].filter((gate) => !gate.unlocked).length;
  if (state.phase === 'levelclear' || state.phase === 'victory') return 'Stairway reached — descend to the next level';
  if (state.oil < 26) return 'Oil is low — find a flask before the dark wins';
  if (!state.compassFound) return 'Find a cyan shard to reveal the stairway';
  if (locked > 0) {
    return state.keys > 0
      ? 'Brass gate ahead — spend a key, then climb the stairway'
      : 'Find the brass key — then reach the stairway';
  }
  if (state.tideGates.length > 0) return 'Mind the tide gates — reach the stairway';
  return 'Follow the light shaft to the stairway';
}

function countShards(state) {
  let total = 0;
  for (const item of state.items.values()) if (item.type === 'shard') total += 1;
  return total;
}

function drawStat(ctx, name, value, x) {
  label(ctx, name, x, 36, '700 12px monospace', PALETTE.textDim);
  label(ctx, value, x, 74, '700 28px monospace', PALETTE.text);
}

function drawOilGauge(ctx, state, x, w) {
  label(ctx, 'OIL', x, 36, '700 12px monospace', PALETTE.textDim);
  const barY = 54;
  const barH = 20;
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
  label(ctx, `${Math.ceil(state.oil)}%`, x + w, 74, '700 13px monospace', state.oil < 26 ? PALETTE.danger : PALETTE.textDim, 'right');
}

// ---- sidebar --------------------------------------------------------------------

/** Survey map, a compact bearing and the few live stats that matter on the right. */
export function drawSidebar(ctx, state, geo) {
  const s = geo.sidebar;
  panel(ctx, s.x, s.y, s.w, s.h, 'rgba(8, 30, 36, 0.96)');
  label(ctx, "CARTOGRAPHER'S DESK", s.x + 14, s.y + 24, '700 13px monospace', PALETTE.lantern);
  drawMinimap(ctx, state, geo);
  drawCompass(ctx, state, geo);
  drawFieldNotes(ctx, state, geo);
  label(ctx, 'SPACE chalk · R recall · P pause · M mute · N seed', s.x + 14, s.y + s.h - 14, '600 10px monospace', PALETTE.textDim);
}

/** A bigger, brighter survey map: faint full shape, bright filled cells, dotted trail, pulsing bearer. */
export function drawMinimap(ctx, state, geo) {
  const m = geo.minimap;
  panel(ctx, m.x, m.y, m.w, m.h, '#0a2027', 'rgba(130, 200, 190, 0.6)', 8);
  const exploredPct = Math.round((state.explored.size / (state.maze.cols * state.maze.rows)) * 100);
  label(ctx, `MAP ${exploredPct}%`, m.x + 12, m.y + 24, '700 18px monospace', PALETTE.lantern);
  const totalShards = countShards(state);
  label(ctx, state.compassFound ? 'EXITS MARKED' : `Lv ${state.level} · ${state.maze.cols}×${state.maze.rows}`, m.x + m.w - 12, m.y + 23, '700 11px monospace', state.compassFound ? PALETTE.exit : PALETTE.textDim, 'right');

  const pad = 10;
  const gridTop = m.y + 34;
  const gridH = m.h - 48;
  const cols = state.maze.cols;
  const rows = state.maze.rows;
  const size = Math.min((m.w - pad * 2) / cols, gridH / rows);
  const ox = m.x + (m.w - size * cols) / 2;
  const oy = gridTop + (gridH - size * rows) / 2;

  // Faint silhouette of the whole map so its shape is always readable.
  ctx.fillStyle = 'rgba(130, 170, 165, 0.16)';
  for (let i = 0; i < state.maze.cells.length; i += 1) {
    ctx.fillRect(ox + (i % cols) * size, oy + Math.floor(i / cols) * size, Math.max(1, size - 1), Math.max(1, size - 1));
  }
  // Explored cells fill in: amber where remembered, bright teal where currently lit.
  for (const cell of state.explored) {
    const x = ox + (cell % cols) * size;
    const y = oy + Math.floor(cell / cols) * size;
    ctx.fillStyle = state.visible.has(cell) ? 'rgba(255, 207, 122, 0.96)' : 'rgba(110, 201, 189, 0.82)';
    ctx.fillRect(x, y, Math.max(1, size - 1), Math.max(1, size - 1));
  }
  // Dotted breadcrumb on the map as well as in the maze.
  if (state.trail && state.trail.length > 1) {
    ctx.fillStyle = 'rgba(255, 182, 74, 0.92)';
    const step = Math.max(1, Math.ceil(state.trail.length / 80));
    for (let i = 0; i < state.trail.length; i += step) {
      const cell = state.trail[i];
      ctx.fillRect(ox + (cell % cols) * size + size * 0.34, oy + Math.floor(cell / cols) * size + size * 0.34, Math.max(1.5, size * 0.32), Math.max(1.5, size * 0.32));
    }
  }
  for (const item of state.items.values()) {
    if (item.taken || !state.explored.has(item.cell)) continue;
    const x = ox + (item.cell % cols) * size + size / 2;
    const y = oy + Math.floor(item.cell / cols) * size + size / 2;
    ctx.fillStyle = item.type === 'key' ? PALETTE.key : item.type === 'flask' ? PALETTE.flask : PALETTE.shard;
    ctx.fillRect(x - 2, y - 2, 4, 4);
  }
  for (const gate of state.gates.values()) {
    if (!state.explored.has(gate.cell)) continue;
    const x = ox + (gate.cell % cols) * size + size / 2;
    const y = oy + Math.floor(gate.cell / cols) * size + size / 2;
    ctx.fillStyle = gate.unlocked ? 'rgba(224, 173, 72, 0.6)' : PALETTE.brass;
    ctx.fillRect(x - 3, y - 3, 6, 6);
  }
  for (const gate of state.tideGates) {
    if (!state.explored.has(gate.a) || !state.explored.has(gate.b)) continue;
    const ax = gate.a % cols;
    const ay = Math.floor(gate.a / cols);
    const bx = gate.b % cols;
    const by = Math.floor(gate.b / cols);
    const x = ox + (ax + bx + 1) * size / 2;
    const y = oy + (ay + by + 1) * size / 2;
    ctx.fillStyle = gate.open ? 'rgba(95, 208, 255, 0.9)' : 'rgba(255, 115, 84, 0.95)';
    ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
  }
  if (state.compassFound) {
    const x = ox + (state.maze.exit % cols) * size + size / 2;
    const y = oy + Math.floor(state.maze.exit / cols) * size + size / 2;
    ctx.save();
    ctx.shadowColor = PALETTE.exit;
    ctx.shadowBlur = 12;
    ctx.fillStyle = PALETTE.brass;
    ctx.beginPath(); ctx.arc(x, y, Math.max(3.5, size * 0.7), 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.font = '700 10px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#05231d';
    ctx.fillRect(x - 14, y - 26, 28, 13);
    ctx.fillStyle = PALETTE.lanternHot;
    ctx.fillText('EXIT', x, y - 19);
    ctx.restore();
  }
  // Pulsing player dot, unmistakable on the map.
  const px = ox + (state.player.px + 0.5) * size;
  const py = oy + (state.player.py + 0.5) * size;
  const pulse = 1 + 0.22 * Math.sin(state.timeMs / 180);
  ctx.save();
  ctx.shadowColor = PALETTE.lantern;
  ctx.shadowBlur = 12;
  ctx.fillStyle = PALETTE.lanternHot;
  ctx.beginPath(); ctx.arc(px, py, 3.2 * pulse, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255, 214, 140, 0.75)';
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(px, py, 6.5 * pulse, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
  label(ctx, `CHALK ${state.chalkMarks.length}  ·  KEYS ${state.keys}  ·  SHARDS ${state.shards}/${totalShards}`, m.x + 12, m.y + m.h - 10, '600 11px monospace', PALETTE.textDim);
}

/** Compass shard reward: one compact bearing line toward the exit, recomputed from the real maze. */
export function drawCompass(ctx, state, geo) {
  const s = geo.sidebar;
  const x = s.x + 14;
  const y = s.y + 414;
  const w = s.w - 28;
  const h = 62;
  panel(ctx, x, y, w, h, '#0a2329', 'rgba(130, 200, 190, 0.45)', 8);
  label(ctx, 'BEARING', x + 12, y + 20, '700 11px monospace', PALETTE.textDim);

  if (!state.compassFound) {
    label(ctx, 'Sealed — find a cyan shard', x + 12, y + 44, '600 12px monospace', PALETTE.text);
    return;
  }
  const path = shortestPath(state.maze, state.player.cell, state.maze.exit);
  const step = path && path.length > 1 ? path[1] : state.maze.exit;
  const dir = DIRECTIONS.find((d) => {
    const dx = (step % state.maze.cols) - (state.player.cell % state.maze.cols);
    const dy = Math.floor(step / state.maze.cols) - Math.floor(state.player.cell / state.maze.cols);
    return d.dx === dx && d.dy === dy;
  });
  const angle = dir ? [-Math.PI / 2, 0, Math.PI / 2, Math.PI][['N', 'E', 'S', 'W'].indexOf(dir.name)] : 0;
  const ax = x + 26;
  const ay = y + 44;
  ctx.save();
  ctx.shadowColor = PALETTE.shard;
  ctx.shadowBlur = 12;
  ctx.fillStyle = PALETTE.shard;
  ctx.beginPath();
  ctx.moveTo(ax + Math.cos(angle) * 15, ay + Math.sin(angle) * 15);
  ctx.lineTo(ax + Math.cos(angle + 2.5) * 8, ay + Math.sin(angle + 2.5) * 8);
  ctx.lineTo(ax + Math.cos(angle - 2.5) * 8, ay + Math.sin(angle - 2.5) * 8);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  label(ctx, 'ACQUIRED', x + 50, y + 36, '700 13px monospace', PALETTE.shard);
  label(ctx, `~${Math.max(1, path?.length ?? 1)} steps to stairway`, x + 50, y + 53, '600 11px monospace', PALETTE.text);
}

/** Two compact live-stat lines plus the tide timer, in place of the old field-notes block. */
function drawFieldNotes(ctx, state, geo) {
  const s = geo.sidebar;
  const x = s.x + 14;
  const y = s.y + 492;
  const deadEnd = playerInDeadEnd(state);
  const tideOpen = state.tideGates.filter((gate) => gate.open).length;
  const headline = deadEnd
    ? 'DEAD END — oil guttering!'
    : state.tideGates.length
      ? `TIDE GATES  ${tideOpen}/${state.tideGates.length} open`
      : `ROPE RECALL  ${PLAY.ropeOilCost} oil`;
  label(ctx, headline, x, y, '700 12px monospace', deadEnd ? PALETTE.danger : (state.tideGates.length ? PALETTE.tide : PALETTE.text));
  label(ctx, `FLASK +${PLAY.oilFlaskRefill} oil · ROPE -${PLAY.ropeOilCost} oil`, x, y + 20, '600 11px monospace', PALETTE.textDim);

  // The tide timer stays on screen: a wrong route can be waited out, but only briefly.
  if (state.tideGates.length > 0) {
    const period = PLAY.tidePeriodMs;
    const remaining = period - ((state.timeMs + state.tideGates[0].phase) % period);
    const barY = y + 32;
    const barW = s.w - 28;
    label(ctx, `TIDE FLIP IN ${(remaining / 1000).toFixed(1)}s`, x, barY + 8, '600 11px monospace', PALETTE.tide);
    roundedPath(ctx, x, barY + 13, barW, 7, 4);
    ctx.fillStyle = '#041317';
    ctx.fill();
    roundedPath(ctx, x + 1, barY + 14, Math.max(2, (barW - 2) * (1 - remaining / period)), 5, 3);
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
