// The band: drums and a soft chord pad, made in the browser with no samples.
// The bass is left out, because that is the player's job.
import { RATE } from './chop.js';
import { BEATS_PER_BAR, CHORDS, midiAt } from './level.js';
import { midiToHz } from './pitch.js';

const AHEAD = 0.25;        // Seconds of music queued in advance.
const COUNT_IN = BEATS_PER_BAR;

export class Backing {
  #next;                   // The next half beat to queue.

  // timeOf(beat): when a beat happens, on the audio clock.
  constructor(context, level, timeOf, { volume, withBass }) {
    Object.assign(this, { context, level, timeOf, withBass });
    this.#next = -COUNT_IN * 2;
    this.out = new GainNode(context, { gain: volume });
    this.out.connect(new DynamicsCompressorNode(context)).connect(context.destination);
    this.hiss = context.createBuffer(1, context.sampleRate / 2, context.sampleRate);
    const data = this.hiss.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }

  set volume(value) { this.out.gain.setTargetAtTime(value, this.context.currentTime, 0.02); }

  // Called every frame. Queues whatever starts soon.
  update() {
    for (; this.timeOf(this.#next / 2) < this.context.currentTime + AHEAD; this.#next++) this.#queue(this.#next);
  }

  stop() { this.out.disconnect(); }

  #queue(half) {
    const beat = half / 2;
    const at = this.timeOf(beat);
    if (at < this.context.currentTime || beat >= this.level.beats) return;
    if (beat < 0) {
      if (half % 2 === 0) this.#tone(beat === -COUNT_IN ? 1600 : 1100, at, 0.05, 0.3, 'square');
      return;
    }
    const inBar = beat % BEATS_PER_BAR;
    const last = beat >= this.level.beats - BEATS_PER_BAR;
    if (inBar === 0) this.#pad(this.level.bars[beat / BEATS_PER_BAR].chord, at, this.timeOf(beat + BEATS_PER_BAR) - at);
    if (inBar === 0 || (!last && (inBar === 2 || inBar === 2.5))) this.#kick(at);
    if (!last) {
      if (inBar === 1 || inBar === 3) this.#noise(at, 0.16, 0.35, 1500);
      this.#noise(at, 0.04, half % 2 ? 0.07 : 0.13, 7000);
    }
    if (!this.withBass) return;
    for (const note of this.level.notes.filter((n) => n.beat === beat)) {
      this.#tone(midiToHz(note.midi), at, this.timeOf(beat + note.length) - at, 0.5, 'triangle');
    }
  }

  #envelope(at, length, volume, attack = 0.004) {
    const gain = new GainNode(this.context, { gain: 0 });
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(volume, at + attack);
    gain.gain.exponentialRampToValueAtTime(0.001, at + length);
    gain.connect(this.out);
    return gain;
  }

  #tone(hz, at, length, volume, type) {
    const osc = new OscillatorNode(this.context, { type, frequency: hz });
    osc.connect(this.#envelope(at, length, volume));
    osc.start(at);
    osc.stop(at + length);
  }

  #kick(at) {
    const osc = new OscillatorNode(this.context, { frequency: 140 });
    osc.frequency.setValueAtTime(140, at);
    osc.frequency.exponentialRampToValueAtTime(45, at + 0.12);
    osc.connect(this.#envelope(at, 0.3, 0.9));
    osc.start(at);
    osc.stop(at + 0.3);
  }

  #noise(at, length, volume, above) {
    const source = new AudioBufferSourceNode(this.context, { buffer: this.hiss });
    source.connect(new BiquadFilterNode(this.context, { type: 'highpass', frequency: above }))
      .connect(this.#envelope(at, length, volume));
    source.start(at, 0, length);
  }

  // The chord, two octaves up, so it stays out of the bass's way.
  #pad(chord, at, length) {
    const filter = new BiquadFilterNode(this.context, { type: 'lowpass', frequency: 1100 });
    filter.connect(this.#envelope(at, length, 0.10, 0.08));
    for (const role of Object.keys(CHORDS[chord].tones)) {
      const osc = new OscillatorNode(this.context, {
        type: 'sawtooth',
        frequency: midiToHz(midiAt(...CHORDS[chord].tones[role]) + 24),
        detune: role === 'R' ? 0 : 6,
      });
      osc.connect(filter);
      osc.start(at);
      osc.stop(at + length);
    }
  }
}

// Plays recordings along with a level made from one, after a count-in.
export class Tracks {
  // tracks: [{ samples, volume }], already at the right speed.
  constructor(context, tracks, timeOf, { volume }) {
    this.context = context;
    this.out = new GainNode(context, { gain: volume });
    this.out.connect(new DynamicsCompressorNode(context)).connect(context.destination);
    for (let beat = -COUNT_IN; beat < 0; beat++) {
      const at = timeOf(beat);
      const osc = new OscillatorNode(context, { type: 'square', frequency: beat === -COUNT_IN ? 1600 : 1100 });
      const gain = new GainNode(context, { gain: 0.25 });
      gain.gain.setValueAtTime(0.25, at);
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
      osc.connect(gain).connect(this.out);
      osc.start(at);
      osc.stop(at + 0.05);
    }
    for (const { samples, volume: own } of tracks) {
      const buffer = context.createBuffer(1, samples.length, RATE);
      buffer.copyToChannel(samples, 0);
      const source = new AudioBufferSourceNode(context, { buffer });
      source.connect(new GainNode(context, { gain: own })).connect(this.out);
      source.start(timeOf(0));
    }
  }

  set volume(value) { this.out.gain.setTargetAtTime(value, this.context.currentTime, 0.02); }
  update() {}                          // Everything is queued from the start.
  stop() { this.out.disconnect(); }
}
