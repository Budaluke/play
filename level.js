// The first level: E minor, built up one chord tone at a time.
import { STRINGS } from './neck.js';

export const BEATS_PER_BAR = 4;
// Root first. Kept apart from ROLES because JavaScript puts number-like keys
// ahead of the others.
export const ROLE_ORDER = ['R', '3', '5', '7', 'x'];
export const ROLES = {
  R: { name: 'Root', color: 0xffc23d },
  3: { name: 'Third', color: 0xff4f9a },
  5: { name: 'Fifth', color: 0x35d6ff },
  7: { name: 'Seventh', color: 0x7dff8a },
  x: { name: 'Other', color: 0xb9a3ff },     // The rest of the scale, in songs made from recordings.
};

const OPEN = Object.fromEntries(STRINGS.map(({ name, open }) => [name, open]));
export const midiAt = (string, fret) => OPEN[string] + fret;

// Where each chord tone sits. All within reach of one hand position.
export const CHORDS = {
  Em7: { minor: true, tones: { R: ['E', 0], 3: ['E', 3], 5: ['A', 2], 7: ['D', 0] } },
  Cmaj7: { minor: false, tones: { R: ['A', 3], 3: ['D', 2], 5: ['G', 0], 7: ['G', 4] } },
  Gmaj7: { minor: false, tones: { R: ['E', 3], 3: ['A', 2], 5: ['D', 0], 7: ['D', 4] } },
  D7: { minor: false, tones: { R: ['A', 5], 3: ['D', 4], 5: ['G', 2], 7: ['G', 5] } },
};
const PROGRESSION = ['Em7', 'Cmaj7', 'Gmaj7', 'D7'];

// Each pattern is one bar: [beat, role, length in beats].
export const SECTIONS = [
  { title: 'Roots', tip: 'The root names the chord. Everything else is measured from it.',
    pattern: [[0, 'R', 1.5], [2, 'R', 1.5]] },
  { title: 'Add the fifth', tip: 'Seven frets above the root in all four chords. It fits major and minor alike.',
    pattern: [[0, 'R', 1], [1, 'R', 1], [2, '5', 1], [3, 'R', 1]] },
  { title: 'Add the third', tip: 'The third decides the mood: 3 frets up is minor (Em), 4 is major (C, G, D).',
    pattern: [[0, 'R', 1], [1, '3', 1], [2, '5', 1], [3, '3', 1]] },
  { title: 'Add the seventh', tip: 'Now you are spelling the whole chord, bottom to top.',
    pattern: [[0, 'R', 1], [1, '3', 1], [2, '5', 1], [3, '7', 1]] },
  { title: 'Make it groove', tip: 'Same notes. Now with some attitude.',
    pattern: [[0, 'R', 1], [1.5, 'R', 0.5], [2, '5', 1], [3, '7', 0.5], [3.5, '5', 0.5]] },
];

// Returns { bars, notes, beats }. Times are in beats from the first bar.
export function buildLevel() {
  const bars = [];
  const notes = [];
  const add = (beat, chord, role, length) => {
    const [string, fret] = CHORDS[chord].tones[role];
    notes.push({ beat, length, chord, role, string, fret, midi: midiAt(string, fret) });
  };
  for (const section of SECTIONS) {
    for (const chord of PROGRESSION) {
      const start = bars.length * BEATS_PER_BAR;
      bars.push({ start, chord, section });
      for (const [beat, role, length] of section.pattern) add(start + beat, chord, role, length);
    }
  }
  const end = bars.length * BEATS_PER_BAR;
  bars.push({ start: end, chord: 'Em7', section: { title: 'Home', tip: 'Back to E. Let it ring.' } });
  add(end, 'Em7', 'R', 4);
  return { bars, notes, beats: end + BEATS_PER_BAR };
}
