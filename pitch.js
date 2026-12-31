// Pitch detection for a bass, with no browser code in it, so Node can test it.
//
// The method is YIN: slide the sound along itself and find the shift where it
// lines up with itself again. That shift is the length of one cycle. It copes
// with low bass notes, where the second harmonic is often louder than the
// note itself, which fools a detector that just picks the loudest frequency.

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

// Samples needed from the browser per reading: 85 ms at 48 kHz.
export const FRAME_SIZE = 4096;

const MIN_HZ = 34;          // A little below drop D (36.7 Hz).
const MAX_HZ = 420;         // A little above the 24th fret of the G string.
const TARGET_RATE = 11025;  // Plenty for bass, and far less arithmetic.
const GOOD_MATCH = 0.15;    // 0 is a perfect repeat. The first dip below this wins.
const POOR_MATCH = 0.30;    // Above this it is noise, not a note.
const QUIET = 0.003;        // About -50 dBFS. Below this, nobody is playing.

export const midiToHz = (midi) => 440 * 2 ** ((midi - 69) / 12);
export const hzToMidi = (hz) => 69 + 12 * Math.log2(hz / 440);
export const noteName = (midi, flat = false) => (flat ? FLAT_NAMES : NOTE_NAMES)[midi % 12] + (Math.floor(midi / 12) - 1);

export function loudness(samples) {
  let sum = 0;
  for (const s of samples) sum += s * s;
  return Math.sqrt(sum / samples.length);
}

// Averages each group of samples into one.
function shrink(samples, factor) {
  const out = new Float32Array(Math.floor(samples.length / factor));
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    for (let j = 0; j < factor; j++) sum += samples[i * factor + j];
    out[i] = sum / factor;
  }
  return out;
}

// Finds the shift that best lines the sound up with itself, and returns
// { hz, midi, cents }, or null when there is no clear note. Compares `width`
// samples at every shift up to maxLag.
function findRepeat(x, rate, maxLag, width, worstMatch) {
  const minLag = Math.floor(rate / MAX_HZ);
  // score[lag]: how badly the sound matches itself at that shift, relative to
  // the average of the shorter shifts.
  const score = new Float32Array(maxLag + 2).fill(1);
  let running = 0;
  for (let lag = 1; lag <= maxLag + 1; lag++) {
    let diff = 0;
    for (let i = 0; i < width; i++) {
      const d = x[i] - x[i + lag];
      diff += d * d;
    }
    running += diff;
    score[lag] = running > 0 ? (diff * lag) / running : 1;
  }

  let best = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (score[lag] < GOOD_MATCH) {
      while (lag < maxLag && score[lag + 1] < score[lag]) lag++;
      best = lag;
      break;
    }
    if (best < 0 || score[lag] < score[best]) best = lag;
  }
  // A dip at the very end may still be going down, so it proves nothing.
  if (score[best] > worstMatch || best >= maxLag) return null;

  // Fit a curve through the dip and its neighbours for a finer answer than
  // whole samples can give.
  const [a, b, c] = [score[best - 1], score[best], score[best + 1]];
  const bend = a - 2 * b + c;
  const hz = rate / (best + (bend > 0 ? (a - c) / (2 * bend) : 0));
  const exact = hzToMidi(hz);
  const midi = Math.round(exact);
  return { hz, midi, cents: Math.round((exact - midi) * 100) };
}

// The share of a pitch's sound that is in its odd harmonics (1, 3, and 5)
// and not its even ones. Anything that repeats at one pitch also repeats an
// octave below it, so a note can be read an octave low, above all in the first
// moments after a pluck. Then there is almost nothing in the odd harmonics,
// because the note making the sound does not have them.
export function oddShare(x, rate, hz) {
  const power = [0, 0];                // Even, odd.
  for (let harmonic = 1; harmonic <= 6; harmonic++) {
    const turn = (2 * Math.PI * hz * harmonic) / rate;
    let re = 0;
    let im = 0;
    for (let i = 0; i < x.length; i++) {
      const faded = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (x.length - 1)));
      re += faded * Math.cos(turn * i);
      im += faded * Math.sin(turn * i);
    }
    power[harmonic % 2] += re * re + im * im;
  }
  return power[1] / (power[0] + power[1] || 1);
}

// Measured on a 41 second recording: octave mistakes had a share of 0.03 to
// 0.09, and 95 of 100 right readings had over 0.40.
const OCTAVE_LOW = 0.15;
const MAYBE_LOW = 0.40;

// The careful reading, from a whole frame. `maybe` is the note an octave up
// when it could be that one instead, or null.
// bass: whether to correct octave mistakes by the sound of a bass. Some other
// instruments, such as a piano, have real notes with weak odd harmonics.
export function detectPitch(samples, sampleRate, { bass = true } = {}) {
  if (loudness(samples) < QUIET) return null;
  const factor = Math.max(1, Math.round(sampleRate / TARGET_RATE));
  const x = shrink(samples, factor);
  const rate = sampleRate / factor;
  const maxLag = Math.ceil(rate / MIN_HZ);
  const width = x.length - maxLag - 1;
  if (width < maxLag) throw new Error('Not enough samples for the lowest note');
  const found = findRepeat(x, rate, maxLag, width, POOR_MATCH);
  if (!found || !bass) return found;
  const share = found.hz * 2 <= MAX_HZ ? oddShare(x, rate, found.hz) : 1;
  if (share < OCTAVE_LOW) return { hz: found.hz * 2, midi: found.midi + 12, cents: found.cents, maybe: null };
  return { ...found, maybe: share < MAYBE_LOW ? found.midi + 12 : null };
}

// The quick reading, from only the sound since a pluck. High notes repeat
// sooner, so they can be named sooner. Returns a MIDI number, or null if it is
// too early to say.
export function guessPitch(samples, sampleRate) {
  if (loudness(samples) < QUIET) return null;
  const factor = Math.max(1, Math.round(sampleRate / TARGET_RATE));
  const x = shrink(samples, factor);
  const rate = sampleRate / factor;
  const overlap = Math.round(rate * 0.014);
  const maxLag = Math.min(Math.ceil(rate / MIN_HZ), x.length - 2 - overlap);
  if (maxLag <= rate / MAX_HZ + 1) return null;
  return findRepeat(x, rate, maxLag, x.length - maxLag - 1, GOOD_MATCH)?.midi ?? null;
}

// Listens to one frame after another and reports each note as it is played:
// when the string was plucked, and what note it turned out to be.
//
// The pluck is a sudden burst of treble in the newest 25 ms, so it is timed
// well. A guess at the note follows about 30 ms later, from the little sound
// there is. The careful answer needs a whole frame, about 80 ms.
export class Ear {
  static BURST = 1200;       // Samples: 25 ms at 48 kHz, one full cycle of low E.
  static JUMP = 1.5;         // How much the burst must grow to count as a pluck.
  static LOOK_BACK_MS = 60;  // ... compared with the quietest moment this recent.
  static QUIET_BURST = 0.0008; // Below this, nothing was plucked.
  static GAP_MS = 110;       // Two plucks cannot be closer than this.
  static SETTLE_MS = 80;     // Wait after a pluck before trusting the pitch.
  static GIVE_UP_MS = 350;   // No pitch by now: it was a thump, not a note.
  static SLIDE_MS = 50;      // A changed pitch with no pluck counts after this.
  static SECOND_LOOK_MS = 250; // A pitch corrected this soon belongs to the pluck.
  static RELEASE_MS = 120;   // Silence for this long ends the note.

  #bursts = [];
  #lastPluck = -Infinity;
  #waiting = null;           // Time of a pluck that has no pitch yet.
  #guessed = true;           // Whether the last pluck has had its guess.
  #candidate = null;
  #since = 0;
  #lastHeard = -Infinity;
  note = null;               // The note sounding now, or null.

  // Returns { level, reading, plucked, guess, played }. `guess` is null, or
  // { midi, at }: an early answer, right about 19 times in 20, given once per
  // pluck. `played` is null, or
  // { midi, maybe, at, ms }: the note, the octave above if it could be that
  // instead, when it was plucked, and how long it took to
  // name (null for a slide or hammer-on, which has no pluck to time).
  hear(samples, sampleRate, now) {
    const level = loudness(samples);
    const reading = detectPitch(samples, sampleRate);
    const plucked = this.#findPluck(samples, now);
    if (plucked) {
      this.#waiting = now;
      this.#guessed = false;
    }
    const guess = this.#guess(samples, sampleRate, now);
    return { level, reading, plucked, guess, played: this.#follow(reading, now) };
  }

  #guess(samples, sampleRate, now) {
    if (this.#guessed) return null;
    const since = Math.round(((now - this.#lastPluck) / 1000) * sampleRate);
    if (since >= samples.length) {
      this.#guessed = true;      // The careful answer is due by now.
      return null;
    }
    const midi = since > 0 ? guessPitch(samples.subarray(samples.length - since), sampleRate) : null;
    if (midi === null) return null;
    this.#guessed = true;
    return { midi, at: this.#lastPluck };
  }

  #findPluck(samples, now) {
    let sum = 0;
    for (let i = samples.length - Ear.BURST; i < samples.length; i++) {
      const step = samples[i] - samples[i - 1];   // Differences bring out treble.
      sum += step * step;
    }
    const burst = Math.sqrt(sum / Ear.BURST);
    this.#bursts = this.#bursts.filter((b) => now - b.at <= Ear.LOOK_BACK_MS);
    const floor = this.#bursts.length ? Math.min(...this.#bursts.map((b) => b.burst)) : Infinity;
    this.#bursts.push({ at: now, burst });
    if (burst < Ear.QUIET_BURST || burst < floor * Ear.JUMP || now - this.#lastPluck < Ear.GAP_MS) return false;
    this.#lastPluck = now;
    return true;
  }

  #follow(reading, now) {
    if (this.#waiting !== null && now - this.#waiting > Ear.GIVE_UP_MS) this.#waiting = null;
    if (!reading) {
      this.#candidate = null;
      if (now - this.#lastHeard > Ear.RELEASE_MS) this.note = null;
      return null;
    }
    this.#lastHeard = now;
    if (reading.midi !== this.#candidate) {
      this.#candidate = reading.midi;
      this.#since = now;
      return null;
    }
    if (this.#waiting !== null) {
      if (now - this.#waiting < Ear.SETTLE_MS) return null;
      const at = this.#waiting;
      this.#waiting = null;
      this.note = reading.midi;
      return { midi: reading.midi, maybe: reading.maybe, at, ms: Math.round(now - at) };
    }
    if (reading.midi === this.note || now - this.#since < Ear.SLIDE_MS) return null;
    this.note = reading.midi;
    const corrected = this.#since - this.#lastPluck < Ear.SECOND_LOOK_MS;
    return { midi: reading.midi, maybe: reading.maybe, at: corrected ? this.#lastPluck : this.#since, ms: null };
  }
}
