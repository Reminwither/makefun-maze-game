/**
 * random.js — small deterministic pseudo-random generator, seeded by text or number.
 * One job: make every maze, placement and screenshot reproducible from ?seed=.
 */

/** FNV-1a string hash: turns any seed text into a 32-bit unsigned starting state. */
export function hashSeed(value) {
  const text = String(value);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Create a mulberry32 generator with convenience methods.
 * The same seed always yields the same sequence, so a run can be replayed exactly.
 */
export function createRng(seed) {
  let state = hashSeed(seed);
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    next,
    /** Float in [min, max). */
    float(min, max) {
      return min + next() * (max - min);
    },
    /** Integer in [0, max). */
    int(max) {
      return Math.floor(next() * max);
    },
    /** Integer in [min, max]. */
    range(min, max) {
      return min + Math.floor(next() * (max - min + 1));
    },
    pick(items) {
      return items[Math.floor(next() * items.length)];
    },
    /** Fisher-Yates; returns a new array, never mutates the caller's. */
    shuffle(items) {
      const out = items.slice();
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        const swap = out[i];
        out[i] = out[j];
        out[j] = swap;
      }
      return out;
    },
    /** A reproducible child stream so adding a feature cannot shift other streams. */
    fork(salt) {
      return createRng(`${seed}|${salt}`);
    },
  };
}

/** A short human-shareable random seed for the N (new seed) control. */
export function freshSeed() {
  return Math.floor(Math.random() * 0xffffffff).toString(36).toUpperCase().padStart(6, '0');
}
