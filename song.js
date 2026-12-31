// Turns a recording's notes into a level: finds the tempo, puts each note on
// the neck, and slows sound down without lowering it. No browser code, so it
// can be tested.
import { RATE } from './chop.js';
import { noteName } from './pitch.js';

const SHORTEST = 0.08;                 // Seconds. Anything shorter is a slide or a slip.
const HIGHEST_FRET = 14;
const PART = 32;                       // Beats in a part: 8 bars of four.
const ROLE_OF = ['R', 'x', 'x', '3', '3', 'x', 'x', '5', 'x', 'x', '7', '7'];
export const STANDARD_LOW = 28;        // E1. In drop D the lowest string is 26.

// Notes from Chop Shop, as { at, length, midi } in seconds.
export const tidy = (notes) => notes
  .map(({ from, to, midi }) => ({ at: from / RATE, length: (to - from) / RATE, midi }))
  .filter(({ midi, length }) => midi !== null && length >= SHORTEST);

// How well note times fit a grid of sixteenths, from pairs of nearby notes, so
// that a small error in the tempo cannot add up over a long song.
function fit(times, bpm) {
  let sum = 0;
  let count = 0;
  for (const [part, weight] of [[4, 1], [2, 0.5], [1, 0.25]]) {
    const turn = (2 * Math.PI * bpm * part) / 60;
    for (let i = 0; i < times.length; i++) {
      for (let j = i + 1; j < Math.min(times.length, i + 9); j++) {
        sum += weight * Math.cos(turn * (times[j] - times[i]));
        count += weight;
      }
    }
  }
  return count ? sum / count : 0;
}

// Returns { bpm, phase }: the tempo, and when the first beat falls, in
// seconds. A tempo in the file's name is taken at its word.
export function findTempo(notes, name = '') {
  const times = notes.map((n) => n.at);
  const said = Number(/(\d{2,3})[\s_-]*bpm/i.exec(name)?.[1]);
  let bpm = said >= 40 && said <= 220 ? said : 0;
  if (!bpm) {
    let best = -Infinity;
    for (let each = 70; each < 140; each += 0.25) {
      const score = fit(times, each);
      if (score > best) [best, bpm] = [score, each];
    }
  }
  return { bpm, phase: findPhase(times, bpm) };
}

// The beat is wherever the most notes land, to the nearest sixteenth.
export function findPhase(times, bpm) {
  const beat = 60 / bpm;
  const near = (offset) => times.filter((t) => {
    const off = (((t - offset) % beat) + beat) % beat;
    return Math.min(off, beat - off) < beat / 10;
  }).length;
  let best = [-1, 0];
  for (let i = 0; i < 32; i++) {
    const offset = (i * beat) / 32;
    const count = near(offset);
    if (count > best[0]) best = [count, offset];
  }
  return best[1];
}

// Moves a line by whole octaves to where a bass can play it, but leaves it
// where it was written when only a few notes are out of reach. Those are then
// moved one at a time.
export function intoRange(midis, low) {
  const high = 43 + HIGHEST_FRET;
  const reach = (shift) => midis.filter((m) => m + shift >= low && m + shift <= high).length
    - (Math.abs(shift) / 12) * midis.length * 0.2;
  const shifts = [0, 12, -12, 24, -24, 36, -36];
  const shift = shifts.reduce((best, each) => (reach(each) > reach(best) ? each : best), 0);
  return midis.map((midi) => {
    let moved = midi + shift;
    while (moved < low) moved += 12;
    while (moved > high) moved -= 12;
    return moved;
  });
}

// Chooses a string and fret for each note, so the hand moves as little as it
// can over the whole line. Open strings need no hand at all.
export function placeOnNeck(midis, low) {
  const strings = [['E', low], ['A', 33], ['D', 38], ['G', 43]];
  let paths = [{ cost: 0, hand: null, spot: null, before: null }];
  for (const midi of midis) {
    const next = [];
    for (const [string, open] of strings) {
      const fret = midi - open;
      if (fret < 0 || fret > HIGHEST_FRET) continue;
      let best = null;
      for (const path of paths) {
        const hand = fret === 0 ? path.hand : fret;
        // Four frets are under the hand. Reaching past them means moving it.
        const move = fret === 0 || path.hand === null ? 0 : Math.max(0, Math.abs(fret - path.hand) - 3) * 2 + Math.abs(fret - path.hand) * 0.3;
        const cost = path.cost + move + fret * 0.08;
        if (!best || cost < best.cost) best = { cost, hand, spot: { string, fret }, before: path };
      }
      next.push(best);
    }
    paths = next;
  }
  const spots = [];
  for (let path = paths.reduce((a, b) => (b.cost < a.cost ? b : a)); path.spot; path = path.before) spots.unshift(path.spot);
  return spots;
}

const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

// The song in pieces to practice, as [{ label, from, to }] in seconds. The
// first is the whole song.
export function partsOf(song) {
  const beat = 60 / song.bpm;
  const first = song.notes[0].at;
  const last = song.notes.at(-1);
  const end = Math.min(song.samples.length / RATE, last.at + last.length + beat);
  const all = { label: 'All of it', from: song.backing ? 0 : Math.max(0, first - 0.02), to: end };
  const parts = [];
  for (let from = Math.max(0, first - 0.02); from < end - beat; from += PART * beat) {
    const to = Math.min(end, from + PART * beat);
    if (song.notes.some((n) => n.at >= from && n.at < to - 0.05)) parts.push({ label: `${clock(from)} to ${clock(to)}`, from, to });
  }
  return parts.length > 1 ? [all, ...parts] : [all];
}

// The same shape of level as level.js builds, with beat 0 at the part's start.
export function levelFromSong(song, part, low) {
  const beat = 60 / song.bpm;
  const midis = intoRange(song.notes.map((n) => n.midi), low);
  const spots = placeOnNeck(midis, low);
  const notes = song.notes.map((note, i) => ({
    beat: (note.at - part.from) / beat,
    length: note.length / beat,
    midi: midis[i],
    role: song.key ? ROLE_OF[(midis[i] - song.key.root + 120) % 12] : 'x',
    ...spots[i],
    time: note.at,
  })).filter((n) => n.time >= part.from - 0.001 && n.time < part.to - 0.05);
  const beats = (part.to - part.from) / beat;
  const lines = [];
  for (let at = (song.phase - part.from) / beat; at < beats; at += 1) if (at >= -0.01) lines.push({ beat: at, strong: false });
  return { song, part, notes, beats, lines, bars: [] };
}

// Plays a sound slower or faster at the same pitch, by overlapping short
// pieces of it, each shifted a little to line up with the one before (WSOLA).
export function stretch(samples, speed) {
  if (Math.abs(speed - 1) < 0.001) return samples;
  const hop = Math.round(RATE * 0.025);
  const size = hop * 2;
  const seek = Math.round(RATE * 0.014);   // Over half a cycle of drop D, both ways.
  const out = new Float32Array(Math.ceil(samples.length / speed) + size);
  const fade = Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  let from = 0;
  for (let to = 0; to + size < out.length; to += hop) {
    const wanted = Math.round(to * speed);
    if (to > 0) {
      // What would come next if the last piece simply carried on.
      const onward = from + hop;
      let best = -Infinity;
      let shift = 0;
      for (let s = -seek; s <= seek; s += 6) {
        const start = wanted + s;
        if (start < 0 || start + hop >= samples.length || onward + hop >= samples.length) continue;
        let alike = 0;
        for (let i = 0; i < hop; i += 10) alike += samples[start + i] * samples[onward + i];
        if (alike > best) [best, shift] = [alike, s];
      }
      from = wanted + shift;
    }
    for (let i = 0; i < size; i++) {
      const at = from + i;
      if (at >= 0 && at < samples.length) out[to + i] += samples[at] * fade[i];
    }
  }
  return out.subarray(0, Math.ceil(samples.length / speed));
}

export const describeKey = (song) => (song.key ? `${song.key.name}: ${song.key.scale.join(' ')}` : 'No clear key');
export const rangeOf = (song) => {
  const midis = song.notes.map((n) => n.midi);
  return `${noteName(Math.min(...midis), song.key?.flat)} to ${noteName(Math.max(...midis), song.key?.flat)}`;
};
