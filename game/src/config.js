/**
 * config.js — the shared vocabulary of numbers and colours for Lantern Below.
 * One job: let every other module agree on palette, level sizes and tuning without magic values.
 */

/** Warm lantern light over cold teal stone. Every colour is a plain CSS colour string. */
export const PALETTE = {
  void: '#041016',
  backdrop: '#071820',
  stoneDeep: '#0b222b',
  stone: '#123540',
  stoneTop: '#1b4b56',
  stoneEdge: '#2f7180',
  mortar: '#061419',
  lantern: '#ffd37c',
  lanternHot: '#fff4d4',
  amber: '#e8a63f',
  brass: '#e0ad48',
  brassDark: '#7c561b',
  key: '#f6cc5c',
  shard: '#84eaff',
  flask: '#ff9b5a',
  exit: '#9af6cf',
  tide: '#5fd0ff',
  chalk: '#d6efe9',
  danger: '#ff7354',
  text: '#dcefe9',
  textDim: '#82a8a6',
  panel: '#092028',
  panelEdge: '#31707a',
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

/** Canvas geometry, in CSS pixels of the 1280x800 stage. */
export const LAYOUT = {
  width: 1280,
  height: 800,
  hudHeight: 104,
  margin: 20,
  mazeRegion: { x: 20, y: 118, w: 868, h: 664 },
  sidebar: { x: 908, y: 118, w: 352, h: 664 },
};
