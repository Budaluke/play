// The sound check: names the note being played, and walks through the four
// open strings and their 12th frets to see whether the browser hears them.
import { explain, newContext, openInput } from './audio-input.js';
import { Ear, noteName } from './pitch.js';
import { STRINGS, drawNeck } from './neck.js';
import './top-bar.js';

const $ = (id) => document.getElementById(id);
const HAND_KEY = 'bass-game.hand';

// Low string to high, open strings first.
const TARGETS = [0, 12].flatMap((fret) => STRINGS.map((string, index) => ({
  string: index,
  fret,
  midi: string.open + fret,
  label: fret === 0 ? `Open ${string.name}` : `${string.name} string, 12th fret`,
})).reverse());

let audio = null;         // { context, input }
let ear = new Ear();
let results = TARGETS.map(() => ({ state: 'todo', ms: null, misses: [] }));
let current = 0;
let shown = null;         // The note lit on the neck.
let loop = 0;

$('hand').value = localStorage.getItem(HAND_KEY) ?? 'left';

function say(message, isError = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', isError);
}

function paintNeck() {
  const target = audio && current < TARGETS.length ? TARGETS[current] : null;
  drawNeck($('neck'), { leftHanded: $('hand').value === 'left', midi: shown, target });
}

function paintTargets() {
  const done = current >= TARGETS.length;
  const passed = results.filter((r) => r.state === 'ok').length;
  $('prompt').textContent = !audio ? 'Eight-note check'
    : done ? `Done: ${passed} of ${TARGETS.length} heard correctly`
      : `Play: ${TARGETS[current].label} (${noteName(TARGETS[current].midi)})`;
  $('skip').disabled = !audio || done;
  $('restart').disabled = !audio;
  $('targets').replaceChildren(...TARGETS.map((target, i) => {
    const { state, ms, misses } = results[i];
    const item = document.createElement('li');
    item.className = state === 'ok' ? 'ok' : audio && i === current ? 'now' : '';
    item.append(`${target.label} (${noteName(target.midi)})`);
    const note = document.createElement('small');
    const outcome = { ok: ms === null ? 'OK' : `OK, named in ${ms} ms`, skipped: 'Skipped', todo: '' }[state];
    const heard = misses.length ? `also heard ${[...new Set(misses)].join(', ')}` : '';
    note.textContent = [outcome, heard].filter(Boolean).join(' - ');
    item.append(note);
    return item;
  }));
  paintNeck();
}

function onNote({ midi, ms }) {
  if (current >= TARGETS.length) return;
  if (midi === TARGETS[current].midi) {
    Object.assign(results[current], { state: 'ok', ms });
    current++;
  } else if (midi !== TARGETS[current - 1]?.midi) {
    // The previous target may still be ringing, so that one is not a miss.
    results[current].misses.push(noteName(midi));
  }
  paintTargets();
}

function frame(now) {
  loop = requestAnimationFrame(frame);
  const samples = audio.input.read();
  const { reading, played } = ear.hear(samples, audio.context.sampleRate, now);
  if (played) onNote(played);

  $('note').textContent = ear.note === null ? '--' : noteName(ear.note);
  const steady = reading && reading.midi === ear.note;
  $('needle').style.visibility = steady ? 'visible' : 'hidden';
  if (steady) {
    $('needle').style.left = `${50 + reading.cents}%`;
    const tuning = reading.cents === 0 ? 'in tune'
      : `${Math.abs(reading.cents)} cents ${reading.cents > 0 ? 'sharp' : 'flat'}`;
    $('detail').textContent = `${reading.hz.toFixed(1)} Hz, ${tuning}`;
  } else if (ear.note === null) {
    $('detail').textContent = 'Play something';
  }

  let peak = 0;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  const db = 20 * Math.log10(Math.max(peak, 1e-5));
  $('level').style.width = `${Math.max(0, 100 + (db * 100) / 60)}%`;
  $('level').classList.toggle('hot', peak > 0.98);
  $('level-text').textContent = peak > 0.98 ? 'Too hot: turn the gain down'
    : db < -45 ? 'Very quiet: if you are playing, turn the gain up or pick another input'
      : `Input level ${db.toFixed(0)} dB`;

  if (shown !== ear.note) {
    shown = ear.note;
    paintNeck();
  }
}

async function stop() {
  cancelAnimationFrame(loop);
  if (!audio) return;
  audio.input.close();
  await audio.context.close();
  audio = null;
}

async function start(deviceId) {
  $('start').disabled = true;
  const context = newContext();
  try {
    await stop();
    await context.resume();
    const input = await openInput(context, deviceId);
    $('device').replaceChildren(...input.devices.map((d) =>
      new Option(d.label || 'Unnamed input', d.deviceId, false, d.deviceId === input.deviceId)));
    $('device').disabled = false;
    audio = { context, input };
    ear = new Ear();
    input.onLost(async () => {
      await stop();
      say('The input was disconnected. Plug it back in and press Start.', true);
      paintTargets();
    });
    say(`Listening to ${input.label} at ${context.sampleRate / 1000} kHz.`);
    loop = requestAnimationFrame(frame);
  } catch (error) {
    await context.close();
    say(explain(error), true);
  } finally {
    $('start').disabled = false;
    $('start').textContent = audio ? 'Restart input' : 'Start';
    paintTargets();
  }
}

$('start').onclick = () => start(audio ? $('device').value : undefined);
$('device').onchange = () => start($('device').value);
$('hand').onchange = () => {
  localStorage.setItem(HAND_KEY, $('hand').value);
  paintNeck();
};
$('skip').onclick = () => {
  results[current].state = 'skipped';
  current++;
  paintTargets();
};
$('restart').onclick = () => {
  results = TARGETS.map(() => ({ state: 'todo', ms: null, misses: [] }));
  current = 0;
  paintTargets();
};
window.addEventListener('resize', paintNeck);
paintTargets();
