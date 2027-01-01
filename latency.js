// The arithmetic behind the latency check. No browser code, so it can be
// tested.
import { middle } from './timing.js';

const BLOCK = 48;                // Samples: 1 ms at 48 kHz.

// How long ago a pluck began, in seconds, given the newest sound with the pluck
// somewhere in its last 50 ms. It looks for the first burst of treble, as the
// pluck finder does, but to the millisecond.
export function pluckAge(samples, sampleRate) {
  const count = Math.floor(samples.length / BLOCK);
  const offset = samples.length - count * BLOCK;
  const blocks = Array.from({ length: count }, (_, block) => {
    let sum = 0;
    for (let i = Math.max(1, offset + block * BLOCK); i < offset + (block + 1) * BLOCK; i++) sum += (samples[i] - samples[i - 1]) ** 2;
    return Math.sqrt(sum);
  });
  const from = Math.max(1, count - Math.round((0.05 * sampleRate) / BLOCK));
  const before = middle(blocks.slice(0, from));
  const recent = blocks.slice(from);
  const first = recent.findIndex((b) => b > before + (Math.max(...recent) - before) * 0.25);
  return first < 0 ? 0 : ((recent.length - first) * BLOCK) / sampleRate;
}

// Follows a steady run of plucks, to say when the next one will come.
export class Pulse {
  static MOST = 6;               // Plucks remembered.
  static FEWEST = 4;
  static LONGEST = 2;            // Seconds between plucks. A longer gap starts again.
  static UNEVEN = 0.2;           // How far a gap may be from the usual one, as a share of it.
  #plucks = [];

  add(at) {
    if (at - this.#plucks.at(-1) > Pulse.LONGEST) this.#plucks = [];
    this.#plucks = [...this.#plucks, at].slice(-Pulse.MOST);
  }

  // The time of the next pluck, or null when there is no steady beat to go by.
  next() {
    const n = this.#plucks.length;
    if (n < Pulse.FEWEST) return null;
    // The straight line closest to all of them, so one loose pluck moves it little.
    const center = (n - 1) / 2;
    const mean = this.#plucks.reduce((a, b) => a + b, 0) / n;
    let up = 0;
    let across = 0;
    this.#plucks.forEach((at, i) => {
      up += (i - center) * (at - mean);
      across += (i - center) ** 2;
    });
    const gap = up / across;
    const even = this.#plucks.slice(1).every((at, i) => Math.abs(at - this.#plucks[i] - gap) <= gap * Pulse.UNEVEN);
    return even ? mean + (n - center) * gap : null;
  }
}

// How long clicks took to come back. samples: what was recorded. sent: when
// each click was sent, in seconds from the start of it. longest: how long to
// wait for each. Returns { delay, spread, heard }, in seconds, or { problem }.
export function roundTrip(samples, sampleRate, sent, longest) {
  const peak = (from, to) => {
    let most = 0;
    for (let i = Math.max(0, from); i < Math.min(samples.length, to); i++) most = Math.max(most, Math.abs(samples[i]));
    return most;
  };
  const delays = [];
  for (const at of sent) {
    const start = Math.round(at * sampleRate);
    const end = Math.min(samples.length, start + Math.round(longest * sampleRate));
    const noise = peak(start - Math.round(0.05 * sampleRate), start);
    const loudest = peak(start, end);
    if (loudest < 0.002 || loudest < noise * 4) continue;
    const enough = Math.max(loudest * 0.3, noise * 2);
    for (let i = start; i < end; i++) {
      if (Math.abs(samples[i]) < enough) continue;
      delays.push((i - start) / sampleRate);
      break;
    }
  }
  if (delays.length < sent.length * 0.6) return { problem: `Only ${delays.length} of ${sent.length} clicks came back.` };
  const delay = middle(delays);
  const spread = middle(delays.map((d) => Math.abs(d - delay)));
  return spread > 0.01 ? { problem: 'The clicks came back at different times, so something else was making a sound.' } : { delay, spread, heard: delays.length };
}
