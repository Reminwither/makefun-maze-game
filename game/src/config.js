/**
 * config.js — the shared vocabulary of numbers and colours for Lantern Below.
 * One job: let every other module agree on palette, level sizes and tuning without magic values.
 */

/**
 * Warm lantern light over cold teal stone, tuned for high contrast at thumbnail size.
 * Explored corridors are bright warm ochre; walls are a deep, dark teal core with a
 * warm lit edge. Unexplored cells keep a cool tone so the fog can dim them to a
 * silhouette instead of a black void. Every colour is a plain CSS colour string.
 */
export const PALETTE = {
  void: '#07171c',
  backdrop: '#0b232b',
  stoneDeep: '#15333b',
  stone: '#1b3e47',
  stoneTop: '#dfb673',
  stoneEdge: '#f4d493',
  mortar: '#041318',
  lantern: '#ffd37c',
  lanternHot: '#fff7e2',
  amber: '#f2a838',
  brass: '#f3c256',
  brassDark: '#7c561b',
  key: '#ffd75e',
  shard: '#8ff0ff',
  flask: '#ff9b5a',
  exit: '#79ffc0',
  tide: '#6fdcff',
  chalk: '#ffe7b0',
  danger: '#ff7354',
  text: '#fff4df',
  textDim: '#accbc6',
  panel: '#0d262d',
  panelEdge: '#5a948e',
  // Explicit corridor / wall tones used by the maze renderer.
  floorWarm: '#cf9a50',
  floorWarmAlt: '#e0b56e',
  floorCold: '#17343c',
  floorColdAlt: '#1d3e47',
  wallCore: '#061a20',
  wallLineLit: 'rgba(255, 226, 163, 0.72)',
  wallLineDim: 'rgba(150, 205, 200, 0.42)',
};

/** Maze dimensions for each level. The first is gentle; the last is a full 31x21 descent. */
export const LEVEL_SIZES = [
  [15, 11],
  [19, 13],
  [21, 15],
  [25, 17],
  [27, 19],
  [31, 21],
];

export const MAX_LEVEL = LEVEL_SIZES.length;

/** The default seed: deterministic unless ?seed= is supplied by the player. */
export const DEFAULT_SEED = 'LANTERN-BELOW';

/** Gameplay tuning: movement, oil economy, lantern reach, gates and tide. */
export const PLAY = {
  moveMs: 108,               // time to slide between two neighbouring cells
  lanternSteps: 6,           // graph distance fully lit around the lantern
  oilMax: 100,
  oilDrainPerSecond: 1.35,   // steady drain, even while standing still
  deadEndDrainMultiplier: 3.1,
  oilFlaskRefill: 36,
  ropeOilCost: 14,
  tideStartLevel: 3,         // timed gates begin on level 3 and rewrite routes from there
  tidePeriodMs: 9000,
  gateCountForLevel: (level) => Math.max(1, Math.min(3, 1 + Math.floor(level / 2))),
  shardCountForLevel: (level) => (level >= 3 ? 2 : 1),
  flaskCount: 3,
  bumpCooldownMs: 180,
};

/** Canvas geometry, in CSS pixels of the 1280x800 stage. The playfield keeps ~71% of the width. */
export const LAYOUT = {
  width: 1280,
  height: 800,
  hudHeight: 122,
  margin: 16,
  mazeRegion: { x: 16, y: 136, w: 902, h: 648 },
  sidebar: { x: 934, y: 136, w: 330, h: 648 },
};
