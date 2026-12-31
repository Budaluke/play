// Plays a kit: pads by hand, the pattern in a loop, the takes over it, and
// all of it to a file.
import { RATE } from './chop.js';
import { BAR, loopLength, songBars, stepTime } from './kit.js';

const AHEAD = 0.15;                    // Seconds queued in advance.
const CUT = 0.006;                     // A choked sound fades this fast, so it does not click.

// Starts pads on any audio context, and cuts off others in the same group.
class Voices {
  #groups = new Map();
  #buffers = new WeakMap();
  #live = new Set();

  constructor(context) {
    this.context = context;
    this.out = new GainNode(context, { gain: 0.8 });
    this.out.connect(new DynamicsCompressorNode(context, { threshold: -6, ratio: 8 })).connect(context.destination);
  }

  start(pad, at, offset = 0) {
    if (!pad.samples) return;
    let buffer = this.#buffers.get(pad.samples);
    if (!buffer) {
      buffer = this.context.createBuffer(1, pad.samples.length, RATE);
      buffer.copyToChannel(pad.samples, 0);
      this.#buffers.set(pad.samples, buffer);
    }
    const source = new AudioBufferSourceNode(this.context, { buffer });
    const gain = new GainNode(this.context, { gain: pad.volume });
    source.connect(gain).connect(this.out);
    source.start(at, offset);
    const voice = { source, gain, at };
    this.#live.add(voice);
    source.onended = () => this.#live.delete(voice);
    if (!pad.choke) return;
    const before = this.#groups.get(pad.choke);
    if (before) this.#end(before, Math.max(at, before.at));
    this.#groups.set(pad.choke, voice);
  }

  #end({ source, gain }, at) {
    gain.gain.setTargetAtTime(0, at, CUT / 3);
    source.stop(at + CUT * 2);
  }

  // A take starts at bar 1, moved by its nudge.
  take(take, startsAt) {
    if (take.on) this.start(take, startsAt + Math.max(0, take.shift), Math.max(0, -take.shift));
  }

  click(at, high) {
    const osc = new OscillatorNode(this.context, { type: 'square', frequency: high ? 1600 : 1100 });
    const gain = new GainNode(this.context, { gain: 0.25 });
    gain.gain.setValueAtTime(0.25, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
    osc.connect(gain).connect(this.out);
    osc.start(at);
    osc.stop(at + 0.05);
  }

  silence() {
    for (const voice of this.#live) this.#end(voice, this.context.currentTime);
    this.#groups.clear();
  }
}

export class Player {
  #timer = null;
  #next = 0;                           // The next step to queue, counting on through every loop.
  #startsAt = 0;
  #skip = new Set();                   // Steps just played by hand, not to be doubled.

  constructor(context, kit) {
    this.context = context;
    this.kit = kit;
    this.voices = new Voices(context);
  }

  get playing() { return this.#timer !== null; }
  get steps() { return this.kit.bars * BAR; }
  #timeOf(step) { return this.#startsAt + stepTime(step, this.kit); }

  // Returns when bar 1 starts, on the audio clock.
  play({ countIn = false } = {}) {
    this.#next = 0;
    this.#startsAt = this.context.currentTime + 0.1;
    if (countIn) {
      for (let beat = 0; beat < 4; beat++) this.voices.click(this.#startsAt + (beat * 60) / this.kit.bpm, beat === 0);
      this.#startsAt += 240 / this.kit.bpm;
    }
    for (const take of this.kit.takes) this.voices.take(take, this.#startsAt);
    this.#timer = setInterval(() => this.#queue(), 25);
    this.#queue();
    return this.#startsAt;
  }

  stop() {
    clearInterval(this.#timer);
    this.#timer = null;
    this.#skip.clear();
    this.voices.silence();
  }

  #queue() {
    // After the page has been asleep, pick up from now and not from then.
    while (this.#timeOf(this.#next + 1) < this.context.currentTime) this.#next++;
    for (; this.#timeOf(this.#next) < this.context.currentTime + AHEAD; this.#next++) {
      this.kit.pads.forEach((pad, i) => {
        if (pad.steps[this.#next % this.steps] && !this.#skip.delete(`${i}/${this.#next}`)) {
          this.voices.start(pad, Math.max(this.context.currentTime, this.#timeOf(this.#next)));
        }
      });
    }
  }

  // Changes the tempo or swing without losing the place.
  retime(changes) {
    const at = this.#timeOf(this.#next);
    Object.assign(this.kit, changes);
    this.#startsAt += at - this.#timeOf(this.#next);
  }

  // Which bar is being heard, counting on through the loops. 0 before bar 1.
  get bar() {
    const now = this.context.currentTime - (this.context.outputLatency || 0) - this.#startsAt;
    return this.playing && now >= 0 ? Math.floor(now / (240 / this.kit.bpm)) + 1 : 0;
  }

  // The step being heard now, or -1.
  get step() {
    if (!this.playing) return -1;
    const now = this.context.currentTime - (this.context.outputLatency || 0) - this.#startsAt;
    return now < 0 ? -1 : Math.floor(now / (60 / this.kit.bpm / 4)) % this.steps;
  }

  // A pad played by hand. Writes it into the pattern when recording.
  hit(index, record) {
    const pad = this.kit.pads[index];
    this.voices.start(pad, this.context.currentTime);
    if (!record || !this.playing || !pad.samples) return;
    const now = this.context.currentTime - (this.context.outputLatency || 0) - this.#startsAt;
    const step = Math.max(0, Math.round(now / (60 / this.kit.bpm / 4)));
    pad.steps[step % this.steps] = true;
    if (step >= this.#next) this.#skip.add(`${index}/${step}`);
  }
}

// Turns a mix down if it would go over full scale, which would distort.
function tame(samples) {
  const peak = samples.reduce((top, s) => Math.max(top, Math.abs(s)), 0);
  return peak > 0.97 ? samples.map((s) => (s * 0.97) / peak) : samples;
}

// The loop as samples, cut so it repeats with no seam: it plays twice, and the
// second time through is kept, with the first one's tails still ringing in it.
export async function renderLoop(kit) {
  const length = Math.round(loopLength(kit) * RATE);
  const context = new OfflineAudioContext(1, length * 2, RATE);
  const voices = new Voices(context);
  const steps = kit.bars * BAR;
  for (let step = 0; step < steps * 2; step++) {
    for (const pad of kit.pads) if (pad.steps[step % steps]) voices.start(pad, stepTime(step, kit));
  }
  return tame((await context.startRendering()).getChannelData(0).slice(length));
}

// Everything once through: the loop for as long as the takes need, plus a
// second for the last sounds to die away.
export async function renderSong(kit) {
  const steps = songBars(kit) * BAR;
  const seconds = (steps * 60) / kit.bpm / 4 + 1;
  const context = new OfflineAudioContext(1, Math.round(seconds * RATE), RATE);
  const voices = new Voices(context);
  for (let step = 0; step < steps; step++) {
    for (const pad of kit.pads) if (pad.steps[step % (kit.bars * BAR)]) voices.start(pad, stepTime(step, kit));
  }
  for (const take of kit.takes) voices.take(take, 0);
  return tame((await context.startRendering()).getChannelData(0));
}
