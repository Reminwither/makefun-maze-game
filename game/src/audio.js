/**
 * audio.js — synthesised sound effects through the Web Audio API.
 * One job: turn named cues into short tones and noise bursts. No files, no network.
 */

export function createAudio() {
  let context = null;
  let master = null;
  let noiseBuffer = null;
  let muted = false;

  /** Audio contexts must be woken by a real gesture; do this lazily and never throw. */
  function unlock() {
    try {
      if (!context) {
        const AudioCtor = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!AudioCtor) return;
        context = new AudioCtor();
        master = context.createGain();
        master.gain.value = 0.42;
        master.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      context = null;
    }
  }

  function tone(frequency, duration, options = {}) {
    if (!context || muted) return;
    const { type = 'sine', volume = 0.2, delay = 0, endFrequency = null } = options;
    const start = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    if (endFrequency !== null) oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, endFrequency), start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + Math.min(0.012, duration / 3));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain);
    gain.connect(master);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
  }

  function noise(duration, volume = 0.12, delay = 0, cutoff = 900) {
    if (!context || muted) return;
    if (!noiseBuffer) {
      noiseBuffer = context.createBuffer(1, Math.floor(context.sampleRate * 0.5), context.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    }
    const start = context.currentTime + delay;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = noiseBuffer;
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    source.start(start);
    source.stop(start + duration + 0.02);
  }

  /** Play a named cue. Unknown names are silent, so callers can push freely. */
  function play(name) {
    if (!context || muted) return;
    switch (name) {
      case 'step':
        tone(190, 0.055, { type: 'triangle', volume: 0.08, endFrequency: 130 });
        break;
      case 'thud':
        tone(96, 0.18, { type: 'sine', volume: 0.3, endFrequency: 42 });
        noise(0.12, 0.16, 0, 420);
        break;
      case 'key':
        tone(660, 0.1, { type: 'sine', volume: 0.16 });
        tone(990, 0.16, { type: 'sine', volume: 0.12, delay: 0.07 });
        break;
      case 'shard':
        tone(880, 0.18, { type: 'sine', volume: 0.13, endFrequency: 1320 });
        tone(1760, 0.22, { type: 'sine', volume: 0.07, delay: 0.08 });
        break;
      case 'flask':
        tone(420, 0.14, { type: 'triangle', volume: 0.14, endFrequency: 700 });
        break;
      case 'gate':
        tone(230, 0.22, { type: 'square', volume: 0.1, endFrequency: 190 });
        noise(0.18, 0.13, 0, 1400);
        break;
      case 'chalkOn':
        tone(1200, 0.035, { type: 'triangle', volume: 0.1 });
        break;
      case 'chalkOff':
        tone(760, 0.045, { type: 'triangle', volume: 0.08 });
        break;
      case 'rope':
        tone(520, 0.26, { type: 'sawtooth', volume: 0.1, endFrequency: 170 });
        break;
      case 'tideOpen':
        tone(320, 0.2, { type: 'sine', volume: 0.09, endFrequency: 560 });
        break;
      case 'tideClose':
        tone(540, 0.2, { type: 'sine', volume: 0.09, endFrequency: 280 });
        break;
      case 'finish':
        [523, 659, 784, 1047].forEach((freq, i) => {
          tone(freq, 0.42, { type: 'sine', volume: 0.16, delay: i * 0.11 });
          tone(freq * 2, 0.3, { type: 'triangle', volume: 0.05, delay: i * 0.11 + 0.02 });
        });
        break;
      case 'gameover':
        [392, 330, 262, 196].forEach((freq, i) => {
          tone(freq, 0.36, { type: 'triangle', volume: 0.14, delay: i * 0.16 });
        });
        break;
      case 'start':
        tone(392, 0.18, { type: 'sine', volume: 0.12 });
        tone(587, 0.26, { type: 'sine', volume: 0.11, delay: 0.12 });
        break;
      default:
        break;
    }
  }

  return {
    unlock,
    play,
    setMuted(value) {
      muted = Boolean(value);
      if (master) master.gain.value = muted ? 0 : 0.42;
    },
    isMuted() {
      return muted;
    },
  };
}
