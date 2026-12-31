// A kit: 16 pads, a pattern, a tempo, and any takes sung or played over it,
// saved as a zip of WAV files plus kit.json. No browser code beyond the zip reader, so it can be tested.
import { RATE, slug, toWav } from './chop.js';
import { makeZip, readZip } from './zip.js';

export const PADS = 16;
export const BAR = 16;                 // Steps in a bar: sixteenth notes.
export const MOST_BARS = 4;
export const GROUPS = 4;
export const MOST_TAKES = 8;

export const emptyPad = () => ({ name: '', samples: null, volume: 1, choke: 0, steps: Array(BAR * MOST_BARS).fill(false) });
export const emptyKit = () => ({ name: 'New kit', note: '', bpm: 90, swing: 0, bars: 1, takes: [], pads: Array.from({ length: PADS }, emptyPad) });

// When a step happens, in seconds from the start. Swing holds back every other
// sixteenth, by up to half a step.
export const stepTime = (step, { bpm, swing }) => (step + (step % 2 ? swing * 0.5 : 0)) * (60 / bpm / 4);
export const loopLength = ({ bars, bpm }) => (bars * 4 * 60) / bpm;

export const songBars = (kit) => {
  const bar = 240 / kit.bpm;
  const longest = Math.max(0, ...kit.takes.filter((t) => t.on).map((t) => t.samples.length / RATE + t.shift));
  return Math.max(kit.bars, Math.ceil(longest / bar - 0.02));
};

// A take moved by its nudge, so the file itself lines up from bar 1.
export function settled({ samples, shift }) {
  const move = Math.round(shift * RATE);
  if (move <= 0) return samples.slice(-move);
  const out = new Float32Array(samples.length + move);
  out.set(samples, move);
  return out;
}

export function packKit(kit) {
  const files = [];
  const pads = kit.pads.map((pad, i) => {
    const { samples, ...rest } = pad;
    if (!samples) return null;
    const file = `${String(i + 1).padStart(2, '0')}_${slug(pad.name)}.wav`;
    files.push({ name: file, bytes: toWav(samples) });
    return { ...rest, file, steps: pad.steps.flatMap((on, step) => (on ? [step] : [])) };
  });
  const takes = kit.takes.map((take, i) => {
    const file = `take-${i + 1}_${slug(take.name)}.wav`;
    files.push({ name: file, bytes: toWav(settled(take)) });
    return { name: take.name, volume: take.volume, on: take.on, file };
  });
  const { name, note, bpm, swing, bars } = kit;
  const json = JSON.stringify({ format: 'bass-game kit', version: 1, name, note, bpm, swing, bars, pads, takes }, null, 2);
  return makeZip([{ name: 'kit.json', bytes: new TextEncoder().encode(json) }, ...files]);
}

const number = (value, low, high, usual) => (Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : usual);
const text = (value, longest) => (typeof value === 'string' ? value.slice(0, longest) : '');

// Kits come from other people, so nothing in one is trusted: every value is
// checked, and put in range. decode(bytes) turns a WAV into samples.
export async function unpackKit(bytes, decode) {
  const files = await readZip(bytes);
  // A Mac that zips a folder again puts everything inside that folder.
  const where = [...files.keys()].find((name) => name === 'kit.json' || name.endsWith('/kit.json'));
  if (!where) throw new Error('That zip has no kit in it.');
  const folder = where.slice(0, -'kit.json'.length);
  let json;
  try {
    json = JSON.parse(new TextDecoder().decode(files.get(where)));
  } catch {
    throw new Error('That kit is damaged.');
  }
  if (json?.format !== 'bass-game kit') throw new Error('That zip has no kit in it.');
  if (json.version !== 1) throw new Error('That kit is from a newer version. Refresh the page and try again.');

  const kit = emptyKit();
  kit.name = text(json.name, 60) || 'Kit';
  kit.note = text(json.note, 1000);
  kit.bpm = number(json.bpm, 40, 220, 90);
  kit.swing = number(json.swing, 0, 1, 0);
  kit.bars = [1, 2, 4].includes(json.bars) ? json.bars : 1;
  const listed = Array.isArray(json.pads) ? json.pads.slice(0, PADS) : [];
  for (const [i, saved] of listed.entries()) {
    const wav = saved && files.get(folder + saved.file);
    if (!wav) continue;
    const pad = kit.pads[i];
    pad.samples = await decode(wav);
    pad.name = text(saved.name, 40) || `Pad ${i + 1}`;
    pad.volume = number(saved.volume, 0, 1.5, 1);
    pad.choke = Math.round(number(saved.choke, 0, GROUPS, 0));
    for (const step of Array.isArray(saved.steps) ? saved.steps : []) if (Number.isInteger(step) && step >= 0 && step < pad.steps.length) pad.steps[step] = true;
  }
  for (const saved of Array.isArray(json.takes) ? json.takes.slice(0, MOST_TAKES) : []) {
    const wav = saved && files.get(folder + saved.file);
    if (!wav) continue;
    kit.takes.push({ name: text(saved.name, 40) || 'Take', volume: number(saved.volume, 0, 1.5, 1), on: saved.on !== false, shift: 0, samples: await decode(wav) });
  }
  return kit;
}

// Drums made from scratch, so a new kit has a beat to play against.
function build(seconds, wave) {
  let seed = 1;
  const hiss = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 1073741823.5 - 1;
  };
  let last = 0;
  return Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    const raw = hiss();
    const bright = (raw - last) / 2;             // Hiss with the low end taken out.
    last = raw;
    const t = i / RATE;
    return Math.max(-1, Math.min(1, wave(t, raw, bright) * Math.min(1, (seconds - t) / 0.01)));
  });
}
export const DRUMS = [
  { name: 'Kick', beat: [0, 6, 8], make: () => build(0.4, (t) => 0.95 * Math.exp(-9 * t) * Math.sin(2 * Math.PI * (48 * t + 5.5 * (1 - Math.exp(-28 * t))))) },
  { name: 'Snare', beat: [4, 12], make: () => build(0.22, (t, raw) => 0.55 * Math.exp(-20 * t) * raw + 0.4 * Math.exp(-28 * t) * Math.sin(2 * Math.PI * 190 * t)) },
  { name: 'Hat', beat: [0, 2, 4, 6, 8, 10, 12, 14], make: () => build(0.06, (t, _, bright) => 0.5 * Math.exp(-70 * t) * bright) },
  { name: 'Clap', beat: [], make: () => build(0.25, (t, raw) => 0.6 * raw * (t < 0.03 ? Math.exp(-150 * (t % 0.01)) : Math.exp(-22 * (t - 0.03)))) },
];

// Fills the top row of pads. The beat is repeated through every bar.
export function addDrums(kit) {
  DRUMS.forEach(({ name, beat, make }, i) => {
    const pad = kit.pads[PADS - DRUMS.length + i];
    if (pad.samples) return;
    Object.assign(pad, emptyPad(), { name, samples: make() });
    for (let step = 0; step < pad.steps.length; step++) pad.steps[step] = beat.includes(step % BAR);
  });
  return kit;
}
