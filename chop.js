// Cuts a bass recording into notes, names them, and finds the key. No browser
// code, so it can be tested.
//
// The live Ear has to decide as the sound arrives. This can look at what comes
// after a moment as well as before it, so it is more accurate.
import { FLAT_NAMES, FRAME_SIZE, NOTE_NAMES, detectPitch, guessPitch, midiToHz, noteName, oddShare } from './pitch.js';

export const RATE = 44100;             // Everything here runs at this rate, as Maschine does.

const ms = (n) => Math.round((n / 1000) * RATE);
const LOOK = ms(40);                   // Loudness is compared this far either side.
const STEP = ms(3);
const CLOSEST = ms(90);                // Two plucks cannot be closer than this.
const SHORTEST = ms(60);
const PITCH_STEP = ms(12);
const OCTAVE_DROP = 0.5;
const EARLY = ms(40);                  // A first note this far ahead of bar 1 still belongs to it.
const HEADROOM = 0.89;                 // Exported peak: -1 dB.

// Sum of squares up to each sample, so any stretch's loudness is one subtraction.
function energyOf(samples) {
  const sum = new Float64Array(samples.length + 1);
  for (let i = 0; i < samples.length; i++) sum[i + 1] = sum[i] + samples[i] * samples[i];
  return (from, to) => {
    const a = Math.max(0, from);
    const b = Math.min(samples.length, to);
    return b > a ? Math.sqrt((sum[b] - sum[a]) / (b - a)) : 0;
  };
}

// The places where the sound suddenly gets louder. sensitivity: 0 to 1.
function findPlucks(samples, level, typical, sensitivity) {
  const jump = 2.3 - sensitivity * 1.5;
  const rises = [];
  for (let at = 0; at < samples.length; at += STEP) {
    const after = level(at, at + LOOK);
    if (after < typical * 0.12) continue;
    const rise = after / (level(at - LOOK, at) + typical * 0.03);
    if (rise > jump) rises.push({ at, rise });
  }
  // Keep the steepest point of each climb.
  const plucks = [];
  for (const each of rises.toSorted((a, b) => b.rise - a.rise)) {
    if (plucks.every((p) => Math.abs(p.at - each.at) >= CLOSEST)) plucks.push(each);
  }
  return plucks.map((p) => p.at).sort((a, b) => a - b);
}

const mostCommon = (list) => {
  const counts = new Map();
  for (const item of list) counts.set(item, (counts.get(item) ?? 0) + 1);
  return [...counts].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
};

// Splits one stretch wherever the pitch changes without a new pluck: slides,
// hammer-ons, and a last note still ringing under the next.
function splitByPitch(samples, from, to) {
  const readings = [];
  for (let at = from + ms(8); at + FRAME_SIZE <= to; at += PITCH_STEP) {
    readings.push({ at, midi: detectPitch(samples.subarray(at, at + FRAME_SIZE), RATE, { bass: false })?.midi ?? null });
  }
  const parts = [];
  for (const { at, midi } of readings) {
    if (midi === null) continue;
    const part = parts.at(-1);
    if (part && part.midi === midi) part.last = at;
    else parts.push({ midi, first: at, last: at });
  }
  const held = parts.filter((p) => p.last - p.first >= ms(48));
  if (!held.length) {
    const heard = readings.map((r) => r.midi).filter((m) => m !== null);
    const midi = heard.length ? mostCommon(heard) : guessPitch(samples.subarray(from + ms(5), to), RATE);
    return [{ from, to, midi }];
  }
  const notes = [];
  for (const part of held) {
    if (notes.at(-1)?.midi === part.midi) continue;
    // A frame reads as the new note once most of it is, so step in by half.
    if (notes.length) notes.at(-1).to = part.first + FRAME_SIZE / 2;
    notes.push({ from: notes.length ? part.first + FRAME_SIZE / 2 : from, to, midi: part.midi });
  }
  return notes;
}

// A note played while the same note an octave down still rings looks like the
// low note again, because the two together repeat at its speed. The high one
// adds only even harmonics, so the odd ones' share drops when it starts.
function findOctaves(samples, notes) {
  const share = (at, midi) => oddShare(samples.subarray(at, at + FRAME_SIZE / 2), RATE, midiToHz(midi));
  notes.forEach((note, i) => {
    const last = notes[i - 1];
    if (!last || note.midi === null || last.low !== undefined || note.midi !== last.midi) return;
    if (note.from - last.to > ms(60) || last.to - last.from < FRAME_SIZE / 2) return;
    const before = share(last.to - FRAME_SIZE / 2, last.midi);
    const after = share(Math.min(note.from + ms(15), samples.length - FRAME_SIZE / 2), note.midi);
    if (after < before * OCTAVE_DROP) Object.assign(note, { low: note.midi, midi: note.midi + 12 });
  });
  for (const note of notes) delete note.low;
}

// Returns [{ from, to, midi, peak, clipped }], in samples. midi is null for a
// thump with no pitch.
export function findNotes(samples, sensitivity = 0.5) {
  const level = energyOf(samples);
  const windows = [];
  for (let at = 0; at < samples.length; at += LOOK) windows.push(level(at, at + LOOK));
  const typical = windows.sort((a, b) => a - b)[Math.floor(windows.length * 0.9)];
  if (!(typical > 0.001)) return [];

  const plucks = findPlucks(samples, level, typical, sensitivity);
  const notes = [];
  plucks.forEach((from, i) => {
    let to = plucks[i + 1] ?? samples.length;
    // End where it dies away, rather than carrying silence.
    let loudest = 0;
    for (let at = from; at < to; at += LOOK) loudest = Math.max(loudest, level(at, at + LOOK));
    while (to - from > SHORTEST && level(to - ms(20), to) < loudest * 0.05) to -= ms(10);
    notes.push(...splitByPitch(samples, from, to));
  });
  findOctaves(samples, notes);
  return notes.filter((n) => n.to - n.from >= SHORTEST).map((note) => {
    let peak = 0;
    let flat = 0;
    for (let i = note.from; i < note.to; i++) {
      const size = Math.abs(samples[i]);
      peak = Math.max(peak, size);
      if (size >= 0.999) flat++;
    }
    return { ...note, peak, clipped: flat > 3 };
  });
}

// Drops the quiet before and after. after: seconds to keep once the sound has
// nearly died away. Returns null for silence.
export function trim(samples, after = 0.08) {
  let peak = 0;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  if (peak <= 0.002) return null;
  const loud = (s) => Math.abs(s) > peak * 0.06;
  return samples.slice(Math.max(0, samples.findIndex(loud) - ms(10)), samples.findLastIndex(loud) + ms(after * 1000));
}

// A take played to a click, cut to whole bars. start: where bar 1 falls. bar:
// how long one lasts. Both are in samples. Without a number of bars, it ends
// with the last bar that was played in.
export function wholeBars(samples, start, bar, bars = null) {
  const notes = findNotes(samples, 0.65).filter((note) => note.from >= start - EARLY);
  // Cutting off a pluck that came a moment early would spoil it, so the take
  // starts there instead.
  const from = Math.round(Math.min(start, notes[0]?.from ?? start));
  const last = notes.at(-1);
  // A note ringing a little way into the next bar does not add one.
  const count = bars ?? (last
    ? Math.max(Math.floor((last.from - from + EARLY) / bar) + 1, Math.ceil((last.to - from) / bar - 0.25))
    : Math.ceil((samples.length - from) / bar));
  const out = new Float32Array(Math.round(count * bar));
  out.set(samples.subarray(from, from + out.length));
  const fade = ms(5);
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return out;
}

// The best take of each pitch: not clipped, then longest.
export function bestTakes(notes) {
  const best = new Map();
  for (const note of notes) {
    if (note.midi === null) continue;
    const now = best.get(note.midi);
    const better = !now || (now.clipped !== note.clipped ? now.clipped : note.to - note.from > now.to - now.from);
    if (better) best.set(note.midi, note);
  }
  return [...best.values()].sort((a, b) => a.midi - b.midi);
}

// How strongly each step of the scale is felt in a key, from listening tests
// by Krumhansl and Kessler (1982).
const FEEL = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
};
const SCALE = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
// Keys written with flats, by root: F, Bb, Eb, Ab, and Db major, and D, G, C, F,
// and Bb minor.
const FLAT_KEYS = { major: [5, 10, 3, 8, 1], minor: [2, 7, 0, 5, 10] };
const DEGREES = { 0: 'Root', 1: 'Flat 2nd', 2: '2nd', 3: 'Minor 3rd', 4: 'Major 3rd', 5: '4th', 6: 'Flat 5th', 7: '5th', 8: 'Minor 6th', 9: 'Major 6th', 10: 'Minor 7th', 11: 'Major 7th' };

function match(a, b) {
  const mean = (list) => list.reduce((x, y) => x + y, 0) / list.length;
  const [ma, mb] = [mean(a), mean(b)];
  let [top, sa, sb] = [0, 0, 0];
  a.forEach((value, i) => {
    top += (value - ma) * (b[i] - mb);
    sa += (value - ma) ** 2;
    sb += (b[i] - mb) ** 2;
  });
  return top / Math.sqrt(sa * sb || 1);
}

// Returns { root, mode, flat, name, scale } for the best-fitting key, or null when
// there are too few different notes to tell.
export function findKey(notes) {
  const time = Array(12).fill(0);
  for (const { midi, from, to } of notes) if (midi !== null) time[midi % 12] += to - from;
  if (time.filter((t) => t > 0).length < 3) return null;
  let best = null;
  for (const mode of ['major', 'minor']) {
    for (let root = 0; root < 12; root++) {
      const fit = match(time.map((_, i) => time[(i + root) % 12]), FEEL[mode]);
      if (!best || fit > best.fit) best = { root, mode, fit };
    }
  }
  const { root, mode } = best;
  const flat = FLAT_KEYS[mode].includes(root);
  const names = flat ? FLAT_NAMES : NOTE_NAMES;
  return { root, mode, flat, name: `${names[root]} ${mode}`, scale: SCALE[mode].map((step) => names[(root + step) % 12]) };
}

export const degreeOf = (midi, key) => DEGREES[(midi - key.root + 120) % 12];

// How far a sample runs. length: a number of notes ('1', '4'), seconds ('2s'),
// or 'end' for the rest of the recording. Returns { from, to, midis }, where
// midis are the notes heard along the way.
export function spanOf(notes, note, length, total) {
  const first = notes.indexOf(note);
  let to = total;
  if (length.endsWith('s')) to = Math.min(total, note.from + Math.round(parseFloat(length) * RATE));
  else if (length !== 'end') to = notes[Math.min(notes.length, first + Number(length)) - 1].to;
  return { from: note.from, to, midis: notes.slice(first).filter((n) => n.from < to).map((n) => n.midi) };
}

// A stretch of the recording, ready to export: no click at either end, and
// loud.
export function cut(samples, { from, to }) {
  const out = samples.slice(from, to);
  const peak = out.reduce((top, s) => Math.max(top, Math.abs(s)), 0);
  const fadeIn = Math.min(ms(2), out.length);
  const fadeOut = Math.min(ms(25), out.length);
  for (let i = 0; i < fadeIn; i++) out[i] *= i / fadeIn;
  for (let i = 0; i < fadeOut; i++) out[out.length - 1 - i] *= i / fadeOut;
  const gain = peak > 0 ? HEADROOM / peak : 1;
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  return out;
}

// "Bass Jam 88 BPM.wav", sample 3, F#1 -> bass-jam-88-bpm_03_fs1.wav
// A longer sample lists its notes, or counts them when there are many.
export const slug = (name) => name.replace(/\.[^.]+$/, '').toLowerCase().replace(/([a-g])#/g, '$1s').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'recording';
const word = (midi) => (midi === null ? 'hit' : noteName(midi).toLowerCase().replace('#', 's'));
export const fileName = (recording, number, midis) => {
  const heard = midis.length <= 4 ? midis.map(word).join('-') : `${word(midis[0])}-${midis.length}-notes`;
  return `${slug(recording)}_${String(number).padStart(2, '0')}_${heard}.wav`;
};

// A 24-bit mono WAV file.
export function toWav(samples) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 3));
  const text = (at, word) => [...word].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 3, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);              // Plain PCM.
  view.setUint16(22, 1, true);              // Mono.
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 3, true);
  view.setUint16(32, 3, true);
  view.setUint16(34, 24, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 3, true);
  samples.forEach((sample, i) => {
    const value = Math.round(Math.max(-1, Math.min(1, sample)) * 0x7fffff);
    view.setUint16(44 + i * 3, value & 0xffff, true);
    view.setInt8(46 + i * 3, value >> 16);
  });
  return new Uint8Array(view.buffer);
}
