// The Beat Pads page: play and record pads, build a pattern, sing over it, and
// pass the whole thing to someone else as one file.
import { explain, newContext, openInput } from './audio-input.js';
import { RATE, slug, toWav } from './chop.js';
import { BAR, MOST_TAKES, PADS, addDrums, emptyKit, emptyPad, packKit, songBars, unpackKit } from './kit.js';
import { Player, renderLoop, renderSong } from './player.js';
import { decodeAudio, startRecorder } from './recorder.js';
import { download, load, remove, save } from './store.js';
import './top-bar.js';

const $ = (id) => document.getElementById(id);
// The same layout as a Maschine: pad 1 is at the bottom left.
const KEYS = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'Digit1', 'Digit2', 'Digit3', 'Digit4'];
const ON_SCREEN = [12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3];
const BASS_GROUP = 1;                  // Chops cut each other off until told otherwise.

let kit = addDrums(emptyKit());
let previous = null;                   // The kit before the last big change, for Undo.
let picked = 0;
let barShown = 0;
let writing = false;                   // Whether pads played by hand go into the pattern.
let player = null;
let recording = null;                  // { input, recorder, startsAt, pad } while the microphone is open.

const hue = (index) => (index * 47 + 265) % 360;

function say(message, { error = false, undo = false } = {}) {
  $('status').firstElementChild.textContent = message;
  $('status').classList.toggle('error', error);
  $('undo').hidden = !undo;
}

// Browsers only allow sound after a click or key, so this starts on the first.
async function ready() {
  player ??= new Player(newContext(), kit);
  await player.context.resume();
  return player;
}

let saving = 0;
function changed() {
  clearTimeout(saving);
  saving = setTimeout(() => save('kit', kit).catch(() => say('This browser is not keeping the kit. Save it before closing the page.', { error: true })), 500);
}

function replaceKit(next, message) {
  stop();
  previous = kit;
  kit = next;
  if (player) player.kit = kit;
  picked = 0;
  barShown = 0;
  paint();
  changed();
  say(message, { undo: true });
}

// --- Showing things ---------------------------------------------------------

function paint() {
  $('bpm').value = kit.bpm;
  $('swing').value = kit.swing;
  $('bars').value = kit.bars;
  $('kit-name').value = kit.name;
  $('kit-note').value = kit.note;
  // A take is tied to the tempo it was recorded at.
  $('bpm').disabled = kit.takes.length > 0;
  $('bpm').title = kit.takes.length ? 'The tempo is fixed while there are takes.' : '';
  paintPads();
  paintGrid();
  paintTakes();
}

function paintPads() {
  $('pads').replaceChildren(...ON_SCREEN.map((index) => {
    const pad = kit.pads[index];
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `pad${pad.samples ? ' full' : ''}${index === picked ? ' picked' : ''}`;
    button.style.setProperty('--hue', hue(index));
    button.dataset.pad = index;
    const name = document.createElement('b');
    name.textContent = pad.samples ? pad.name : '';
    const about = document.createElement('small');
    const key = document.createElement('span');
    key.textContent = KEYS[index].at(-1);
    const length = document.createElement('span');
    length.textContent = pad.samples ? `${(pad.samples.length / RATE).toFixed(2)} s` : '';
    about.append(key, length);
    button.append(name, about);
    button.setAttribute('aria-label', `Pad ${index + 1}${pad.samples ? `, ${pad.name}` : ', empty'}`);
    button.onpointerdown = () => hit(index);
    button.onkeydown = (event) => { if (event.code === 'Enter' && !event.repeat) hit(index); };
    return button;
  }));
  const pad = kit.pads[picked];
  $('pad-title').textContent = `Pad ${picked + 1}`;
  $('pad-name').value = pad.name;
  $('pad-volume').value = pad.volume;
  $('pad-choke').value = pad.choke;
  for (const id of ['pad-name', 'pad-volume', 'pad-choke', 'pad-clear']) $(id).disabled = !pad.samples;
}

function paintGrid() {
  $('bar-tabs').replaceChildren(...(kit.bars === 1 ? [] : Array.from({ length: kit.bars }, (_, bar) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.textContent = `Bar ${bar + 1}`;
    tab.classList.toggle('primary', bar === barShown);
    tab.onclick = () => { barShown = bar; paintGrid(); };
    return tab;
  })));
  const used = kit.pads.map((pad, index) => ({ pad, index })).filter(({ pad }) => pad.samples);
  $('grid').replaceChildren(...used.map(({ pad, index }) => {
    const line = document.createElement('div');
    line.className = 'line';
    line.style.setProperty('--hue', hue(index));
    const name = document.createElement('span');
    name.textContent = pad.name;
    line.append(name);
    for (let i = 0; i < BAR; i++) {
      const step = barShown * BAR + i;
      const box = document.createElement('button');
      box.type = 'button';
      box.className = 'step';
      box.dataset.step = step;
      box.setAttribute('aria-pressed', pad.steps[step]);
      box.setAttribute('aria-label', `${pad.name}, step ${i + 1}`);
      box.onclick = () => {
        pad.steps[step] = !pad.steps[step];
        box.setAttribute('aria-pressed', pad.steps[step]);
        changed();
      };
      line.append(box);
    }
    return line;
  }));
}

function slider(label, { min, max, step, value }, onInput) {
  const wrap = document.createElement('label');
  const input = document.createElement('input');
  Object.assign(input, { type: 'range', min, max, step, value });
  const reading = document.createElement('span');
  input.oninput = () => { reading.textContent = onInput(Number(input.value)); changed(); };
  reading.textContent = onInput(Number(value));
  wrap.append(label, input, reading);
  return wrap;
}

function paintTakes() {
  $('takes').replaceChildren(...kit.takes.map((take) => {
    const row = document.createElement('div');
    row.className = 'take';
    const on = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = take.on;
    box.onchange = () => { take.on = box.checked; changed(); };
    on.append(box, 'On');
    const name = document.createElement('input');
    Object.assign(name, { type: 'text', value: take.name, maxLength: 40 });
    name.setAttribute('aria-label', 'Take name');
    name.oninput = () => { take.name = name.value; changed(); };
    const length = document.createElement('span');
    length.textContent = `${(take.samples.length / RATE).toFixed(1)} s`;
    const gone = document.createElement('button');
    gone.type = 'button';
    gone.textContent = 'Delete';
    gone.onclick = () => {
      const { takes } = kit;
      replaceKit({ ...kit, takes: takes.filter((t) => t !== take) }, `Deleted ${take.name}.`);
    };
    row.append(on, name, length,
      slider('Volume', { min: 0, max: 1.5, step: 0.05, value: take.volume }, (v) => { take.volume = v; return ''; }),
      slider('Nudge', { min: -300, max: 300, step: 5, value: Math.round(take.shift * 1000) }, (v) => {
        take.shift = v / 1000;
        return `${v > 0 ? '+' : ''}${v} ms`;
      }),
      gone);
    return row;
  }));
  $('take').disabled = !recording && kit.takes.length >= MOST_TAKES;
}

let lit = -1;
function follow() {
  if (!player?.playing) {
    for (const each of document.querySelectorAll('.now')) each.classList.remove('now');
    $('counter').textContent = '';
    lit = -1;
    return;
  }
  requestAnimationFrame(follow);
  const { step, bar } = player;
  $('counter').textContent = bar ? `Bar ${bar}` : 'Get ready...';
  if (step === lit) return;
  lit = step;
  for (const each of document.querySelectorAll('.now')) each.classList.remove('now');
  if (step < 0) return;
  for (const each of document.querySelectorAll(`.step[data-step="${step}"]`)) each.classList.add('now');
  kit.pads.forEach((pad, index) => { if (pad.samples && pad.steps[step]) flash(index); });
}

function flash(index) {
  const button = $('pads').querySelector(`[data-pad="${index}"]`);
  button.classList.add('lit');
  setTimeout(() => button.classList.remove('lit'), 90);
}

// --- Playing ----------------------------------------------------------------

async function hit(index) {
  const change = index !== picked;
  picked = index;
  (await ready()).hit(index, writing);
  if (change) paintPads();
  flash(index);
  if (writing && player.playing) {
    paintGrid();
    changed();
  }
}

async function start(options) {
  const startsAt = (await ready()).play(options);
  $('play').textContent = 'Stop';
  requestAnimationFrame(follow);
  return startsAt;
}

function stop() {
  if (recording) {
    finishRecording();
    return;
  }
  player?.stop();
  $('play').textContent = 'Play';
}

// --- Recording --------------------------------------------------------------

// How late sound arrives when sung or played in time with what is heard: the
// timing setup's answer if it has been done here, or a fair guess.
function lateness(context) {
  const saved = localStorage.getItem('bass-game.timing');
  return saved ? JSON.parse(saved).scoring : (context.outputLatency || 0) + 0.03;
}

async function record(pad) {
  const buttons = [$('take'), $('pad-record')];
  buttons.forEach((b) => { b.disabled = true; });
  if (player?.playing) stop();
  let input = null;
  try {
    const { context } = await ready();
    input = await openInput(context);
    const recorder = await startRecorder(context, input);
    recording = { input, recorder, pad, startsAt: pad === null ? await start({ countIn: true }) : null };
    // Lets the browser test sing along in time.
    if (pad === null) document.dispatchEvent(new CustomEvent('take-start', { detail: { startsIn: recording.startsAt - context.currentTime } }));
    input.onLost(finishRecording);
    say(pad === null ? `Recording from ${input.label}. Press Stop when you are done.` : `Recording onto pad ${pad + 1} from ${input.label}.`);
    const button = pad === null ? $('take') : $('pad-record');
    button.textContent = 'Stop recording';
    button.classList.add('live');
    button.disabled = false;
  } catch (error) {
    input?.close();
    say(explain(error), { error: true });
    buttons.forEach((b) => { b.disabled = false; });
  }
}

// Drops the quiet before and after, so a pad answers at once.
function trim(samples) {
  let peak = 0;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  const loud = (s) => Math.abs(s) > peak * 0.06;
  const from = Math.max(0, samples.findIndex(loud) - Math.round(RATE * 0.01));
  const to = Math.min(samples.length, samples.findLastIndex(loud) + Math.round(RATE * 0.08));
  return peak > 0.002 ? samples.slice(from, to) : null;
}

async function finishRecording() {
  const { input, recorder, startsAt, pad } = recording;
  recording = null;
  const { context } = player;
  stop();
  const result = await recorder.stop();
  input.close();
  for (const [id, label] of [['take', 'Record a take over the beat'], ['pad-record', 'Record onto this pad']]) {
    $(id).textContent = label;
    $(id).classList.remove('live');
    $(id).disabled = false;
  }
  if (pad !== null) {
    const samples = result && trim(result.samples);
    if (!samples) return say('That was silent. Check the microphone.', { error: true });
    Object.assign(kit.pads[pad], { samples, name: kit.pads[pad].name || `Recording ${pad + 1}` });
    paintPads();
    paintGrid();
    changed();
    return say(`Recorded pad ${pad + 1}.`);
  }
  // Line the take up with bar 1, dropping the count-in.
  const skip = result ? Math.round((startsAt + lateness(context) - result.startedAt) * RATE) : 0;
  if (!result || result.samples.length - skip < RATE * 0.5) return say('Too short to keep. The take starts after the count-in.', { error: true });
  kit.takes.push({ name: `Take ${kit.takes.length + 1}`, volume: 1, on: true, shift: 0, samples: result.samples.slice(skip) });
  paint();
  changed();
  say('Take saved. Press Play to hear it with the beat. If it sounds early or late, use Nudge.');
}

// --- Files ------------------------------------------------------------------

// Puts sounds on empty pads, from pad 1 up. Returns how many did not fit.
function fill(sounds, choke) {
  const free = kit.pads.filter((pad) => !pad.samples);
  sounds.slice(0, free.length).forEach((sound, i) => Object.assign(free[i], emptyPad(), { ...sound, choke }));
  return Math.max(0, sounds.length - free.length);
}
const leftOver = (n) => (n ? ` ${n} did not fit. Clear some pads and try again.` : '');

async function openFiles(files) {
  const sounds = [];
  for (const file of files) {
    try {
      if (/\.zip$/i.test(file.name)) {
        const next = await unpackKit(new Uint8Array(await file.arrayBuffer()), (wav) => decodeAudio(wav.slice().buffer));
        replaceKit(next, `Opened ${next.name}.${next.note ? ` They said: "${next.note}"` : ''}`);
        return;
      }
      sounds.push({ name: file.name.replace(/\.[^.]+$/, '').slice(0, 40), samples: await decodeAudio(await file.arrayBuffer()) });
    } catch (error) {
      say(/\.zip$/i.test(file.name) ? error.message : `Could not read ${file.name}.`, { error: true });
      return;
    }
  }
  if (!sounds.length) return;
  const over = fill(sounds, 0);
  paint();
  changed();
  say(`Added ${sounds.length - over} ${sounds.length - over === 1 ? 'sound' : 'sounds'}.${leftOver(over)}`);
}

$('save').onclick = () => {
  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  download(`${slug(kit.name)}_kit_${stamp}.zip`, packKit(kit), 'application/zip');
  say('Saved to your downloads. Send that zip to whoever is next.');
};
$('save-loop').onclick = async () => {
  download(`${slug(kit.name)}_loop_${kit.bpm}bpm.wav`, toWav(await renderLoop(kit)), 'audio/wav');
  say(`Saved ${kit.bars} ${kit.bars === 1 ? 'bar' : 'bars'}, cut to repeat with no gap.`);
};
$('save-song').onclick = async () => {
  download(`${slug(kit.name)}_song_${kit.bpm}bpm.wav`, toWav(await renderSong(kit)), 'audio/wav');
  say(`Saved ${songBars(kit)} bars, takes included.`);
};
$('open').onclick = () => $('file').click();
$('file').onchange = () => {
  openFiles([...$('file').files]);
  $('file').value = '';
};
$('new').onclick = () => replaceKit(addDrums(emptyKit()), 'Started a new kit.');
$('undo').onclick = () => {
  stop();
  kit = previous;
  if (player) player.kit = kit;
  paint();
  changed();
  say('Brought it back.');
};

// --- Controls ---------------------------------------------------------------

$('play').onclick = () => (player?.playing ? stop() : start());
$('write').onclick = () => {
  writing = !writing;
  $('write').setAttribute('aria-pressed', writing);
  say(writing ? 'Press Play, then hit the pads. They land on the nearest step.' : '');
};
$('take').onclick = () => (recording ? stop() : record(null));
$('pad-record').onclick = () => (recording ? stop() : record(picked));

function retime(changes) {
  if (player) player.retime(changes);
  else Object.assign(kit, changes);
  changed();
}
$('bpm').onchange = () => {
  $('bpm').value = Math.min(220, Math.max(40, Math.round(Number($('bpm').value)) || 90));
  retime({ bpm: Number($('bpm').value) });
};
$('swing').oninput = () => retime({ swing: Number($('swing').value) });
$('bars').onchange = () => {
  const bars = Number($('bars').value);
  // Added bars start as a copy, unless they already have something in them.
  for (const { steps } of kit.pads) {
    for (let step = kit.bars * BAR; step < bars * BAR; step++) steps[step] ||= steps[step % (kit.bars * BAR)];
  }
  kit.bars = bars;
  barShown = Math.min(barShown, bars - 1);
  paintGrid();
  changed();
};
$('pad-name').oninput = () => { kit.pads[picked].name = $('pad-name').value; changed(); };
$('pad-name').onchange = () => { paintPads(); paintGrid(); };
$('pad-volume').oninput = () => { kit.pads[picked].volume = Number($('pad-volume').value); changed(); };
$('pad-choke').onchange = () => { kit.pads[picked].choke = Number($('pad-choke').value); changed(); };
$('pad-clear').onclick = () => {
  const { name } = kit.pads[picked];
  const keep = picked;
  replaceKit({ ...kit, pads: kit.pads.map((pad, i) => (i === picked ? emptyPad() : pad)) }, `Cleared ${name}.`);
  picked = keep;
  paintPads();
};
$('kit-name').oninput = () => { kit.name = $('kit-name').value; changed(); };
$('kit-note').oninput = () => { kit.note = $('kit-note').value; changed(); };

addEventListener('keydown', (event) => {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.target.matches('input:not([type=range], [type=checkbox]), textarea, select')) return;
  if (event.code === 'Space') {
    event.preventDefault();
    $('play').click();
    return;
  }
  const index = KEYS.indexOf(event.code);
  if (index >= 0) hit(index);
});
// Space would also press whichever button has focus.
addEventListener('keyup', (event) => { if (event.code === 'Space' && event.target.matches('button')) event.preventDefault(); });
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', (event) => {
  event.preventDefault();
  openFiles([...event.dataTransfer.files]);
});

// --- Starting up ------------------------------------------------------------

try {
  kit = (await load('kit')) ?? kit;
  const chops = await load('from-chop-shop');
  if (chops) {
    const over = fill(chops, BASS_GROUP);
    await remove('from-chop-shop');
    changed();
    say(`Added ${chops.length - over} from Chop Shop. They cut each other off, which you can change for each pad.${leftOver(over)}`);
  }
} catch {
  say('This browser is not keeping the kit between visits. Save it before closing the page.', { error: true });
}
paint();
