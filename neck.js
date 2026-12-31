// The neck, drawn from one description. Left-handed is the same drawing
// mirrored: the string order stays put, as it does in tab.
import { NOTE_NAMES } from './pitch.js';

// Top to bottom, like tab. `open` is the MIDI number of the open string.
export const STRINGS = [
  { name: 'G', open: 43 },
  { name: 'D', open: 38 },
  { name: 'A', open: 33 },
  { name: 'E', open: 28 },
];
export const FRETS = 12;
const DOTS = [3, 5, 7, 9, 12];

// Every place on the neck that makes this exact pitch.
export const placesFor = (midi) => STRINGS
  .map((string, index) => ({ string: index, fret: midi - string.open }))
  .filter(({ fret }) => fret >= 0 && fret <= FRETS);

export function drawNeck(canvas, { leftHanded, midi = null, target = null }) {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const g = canvas.getContext('2d');
  g.scale(ratio, ratio);

  const openWidth = 54;       // Room beside the nut for the open strings.
  const top = 24;
  const bottom = height - 34;
  const fretWidth = (width - openWidth - 10) / FRETS;
  const x = (px) => (leftHanded ? width - px : px);
  const fretX = (fret) => x(openWidth + fret * fretWidth);
  const spotX = (fret) => (fret === 0 ? x(openWidth / 2) : (fretX(fret) + fretX(fret - 1)) / 2);
  const stringY = (index) => top + ((index + 0.5) * (bottom - top)) / STRINGS.length;

  g.fillStyle = '#2a1a33';
  g.fillRect(Math.min(fretX(0), fretX(FRETS)), top, FRETS * fretWidth, bottom - top);

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '13px system-ui, sans-serif';
  for (let fret = 0; fret <= FRETS; fret++) {
    g.strokeStyle = fret === 0 ? '#f3e8ff' : '#6b5478';
    g.lineWidth = fret === 0 ? 5 : 2;
    g.beginPath();
    g.moveTo(fretX(fret), top);
    g.lineTo(fretX(fret), bottom);
    g.stroke();
    if (DOTS.includes(fret)) {
      g.fillStyle = '#b9a3c9';
      g.fillText(String(fret), spotX(fret), bottom + 18);
    }
  }

  STRINGS.forEach((string, index) => {
    g.strokeStyle = '#cbb8d8';
    g.lineWidth = 1.5 + index * 1.1;
    g.beginPath();
    g.moveTo(x(0), stringY(index));
    g.lineTo(x(width), stringY(index));
    g.stroke();
    g.fillStyle = '#17101d';
    g.beginPath();
    g.arc(spotX(0), stringY(index), 13, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#d9c8e6';
    g.fillText(string.name, spotX(0), stringY(index));
  });

  if (target) {
    g.strokeStyle = '#ffc857';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(spotX(target.fret), stringY(target.string), 19, 0, Math.PI * 2);
    g.stroke();
  }
  if (midi === null) return;
  for (const place of placesFor(midi)) {
    g.save();
    g.shadowColor = '#d08bff';
    g.shadowBlur = 22;
    g.fillStyle = '#b35cff';
    g.beginPath();
    g.arc(spotX(place.fret), stringY(place.string), 15, 0, Math.PI * 2);
    g.fill();
    g.restore();
    g.fillStyle = '#ffffff';
    g.fillText(NOTE_NAMES[midi % 12], spotX(place.fret), stringY(place.string));
  }
}
