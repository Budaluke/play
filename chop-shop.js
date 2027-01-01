// The Chop Shop page: get a recording in, show and play its notes, and save
// the chosen ones as WAV files.
import { explain, newContext, openInput } from './audio-input.js';
import { RATE, bestTakes, cut, degreeOf, fileName, findKey, findNotes, slug, spanOf, toWav, trim, wholeBars } from './chop.js';
import { click } from './click.js';
import { PADS } from './kit.js';
import { FLAT_NAMES, NOTE_NAMES, noteName } from './pitch.js';
import { decodeAudio, lateness, startRecorder, timed } from './recorder.js';
import { findPhase, findTempo, tidy } from './song.js';
import { download, load as fetchThing, save as keep } from './store.js';
import './top-bar.js';
import { makeZip } from './zip.js';

const $ = (id) => document.getElementById(id);
const LONGEST = 10 * 60;     // Seconds.
const LENGTHS = {
  1: 'Just the note', 2: '2 notes', 3: '3 notes', 4: '4 notes', 6: '6 notes', 8: '8 notes', 16: '16 notes',
  '1s': '1 second', '2s': '2 seconds', '4s': '4 seconds', '8s': '8 seconds', end: 'To the end',
};

const COUNT_IN = 4;          // Beats.
const AHEAD = 1.5;           // Seconds of clicks queued, enough for a page in the background.
const TEMPOS = [40, 220];

// bars: how many, when it was recorded to a click. times: 0.5 or 2 after Half or Double.
let take = null;             // { name, samples, notes, key, kept: Set, bars, times, bpm }
let speaker = null;          // The audio context for playback.
let sounding = null;         // { source, note, startedAt }. note is null for the whole recording.
let recording = null;        // { context, input, recorder, grid }. grid is null without a click.

const color = (midi, light = 62) => (midi === null ? `hsl(0 0% ${light}%)` : `hsl(${((midi % 12) * 210) % 360} 80% ${light}%)`);

function say(message, isError = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', isError);
}

// bars: how many, if it was recorded to a click. made: whether it was recorded here.
function load(name, samples, { bars = null, made = false } = {}) {
  if (samples.length > LONGEST * RATE) {
    say('That is over 10 minutes long. Try a shorter piece.', true);
    return;
  }
  stop();
  take = { name, samples, bars, times: 1, backing: null };
  $('save-all').hidden = !made;
  $('level-name').value = name.replace(/\.[^.]+$/, '').slice(0, 60);
  $('level-text').textContent = 'A backing track is optional: the same song without this part, starting at the same moment.';
  $('name').textContent = name;
  $('work').hidden = false;
  analyze();
  const long = bars ? `${bars} ${bars === 1 ? 'bar' : 'bars'}` : `${(samples.length / RATE).toFixed(1)} seconds`;
  say(take.notes.length ? `Found ${take.notes.length} notes in ${long}.${bars && !timed() ? ' If it sounds early or late, do the Timing setup, under Setup.' : ''}` : 'No notes found. Is it one instrument or voice on its own, and loud enough?', !take.notes.length);
}

function analyze() {
  stop();
  take.notes = findNotes(take.samples, Number($('sensitivity').value));
  take.key = findKey(take.notes);
  take.kept = new Set(shown().filter((note) => note.midi !== null));
  describeKey();
  const line = tidy(take.notes);
  $('level-save').disabled = line.length < 4;
  // A take recorded to a click has its tempo in its name.
  take.found = line.length >= 4 ? findTempo(line, take.name).bpm : null;
  paintTempo();
  paint();
}

function paintTempo() {
  const { found, times } = take;
  take.bpm = found && found * times;
  $('level-bpm').value = found ? Math.round(take.bpm * 100) / 100 : '--';
  $('half').disabled = !found || take.bpm / 2 < TEMPOS[0];
  $('double').disabled = !found || take.bpm * 2 > TEMPOS[1];
}
$('half').onclick = () => { take.times /= 2; paintTempo(); };
$('double').onclick = () => { take.times *= 2; paintTempo(); };

// A card's own length wins over the one set for all of them.
const spanFor = (note) => spanOf(take.notes, note, note.length ?? $('length').value, take.samples.length);

const shown = () => ($('view').value === 'best' ? bestTakes(take.notes) : take.notes);

function describeKey() {
  const { key, notes } = take;
  if (!key) {
    $('key').textContent = notes.length ? 'Too few different notes to name a key.' : '';
    return;
  }
  const time = new Map();
  for (const { midi, from, to } of notes) if (midi !== null) time.set(midi % 12, (time.get(midi % 12) ?? 0) + to - from);
  const leaning = [...time].sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([pitch]) => `${(key.flat ? FLAT_NAMES : NOTE_NAMES)[pitch]} (${degreeOf(pitch, key).toLowerCase()})`);
  const name = document.createElement('b');
  name.textContent = key.name;
  $('key').replaceChildren('Sounds like ', name, `: ${key.scale.join(' ')}. You spend the most time on ${leaning.join(', ')}.`);
}

const nameOf = (midi) => (midi === null ? 'Thump' : noteName(midi, take.key?.flat));
const lengthOptions = () => Object.entries(LENGTHS).map(([value, label]) => new Option(label, value));

function paint() {
  $('notes').replaceChildren(...shown().map((note) => {
    const card = document.createElement('div');
    card.className = 'note';
    card.style.setProperty('--color', color(note.midi));
    const button = document.createElement('button');
    button.type = 'button';
    const title = document.createElement('strong');
    title.textContent = nameOf(note.midi);
    const span = spanFor(note);
    const about = document.createElement('small');
    about.textContent = [
      `${((span.to - span.from) / RATE).toFixed(2)} s`,
      note.midi !== null && take.key ? degreeOf(note.midi, take.key) : '',
      note.clipped ? 'clipped' : '',
    ].filter(Boolean).join(', ');
    const where = document.createElement('small');
    const after = span.midis.slice(1);
    where.textContent = after.length
      ? `into ${after.slice(0, 4).map(nameOf).join(' ')}${after.length > 4 ? ` +${after.length - 4}` : ''}`
      : `at ${(note.from / RATE).toFixed(1)} s`;
    button.append(title, about, where);
    button.onclick = () => play(note);
    const keep = document.createElement('input');
    keep.type = 'checkbox';
    keep.checked = take.kept.has(note);
    keep.setAttribute('aria-label', `Keep ${title.textContent}`);
    keep.onchange = () => {
      if (keep.checked) take.kept.add(note);
      else take.kept.delete(note);
      paintKept();
    };
    const length = document.createElement('select');
    length.setAttribute('aria-label', `Length of ${title.textContent}`);
    length.append(new Option('Length: as above', ''), ...lengthOptions());
    length.value = note.length ?? '';
    length.classList.toggle('own', note.length !== undefined);
    length.onchange = () => {
      note.length = length.value || undefined;
      paint();
      note.card.querySelector('select').focus();
      play(note);
    };
    card.append(button, keep, length);
    note.card = card;
    note.keep = keep;
    return card;
  }));
  paintKept();
}

function paintKept() {
  for (const note of shown()) {
    note.keep.checked = take.kept.has(note);
    note.card.classList.toggle('off', !note.keep.checked);
  }
  $('save').textContent = `Save ${take.kept.size} WAV${take.kept.size === 1 ? '' : 's'}`;
  $('save').disabled = $('to-pads').disabled = !take.kept.size;
  drawWave();
}

function drawWave() {
  const canvas = $('wave');
  const ratio = devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!take || !width) return;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const g = canvas.getContext('2d');
  g.scale(ratio, ratio);
  const { samples, notes, kept } = take;
  const span = sounding?.note && spanFor(sounding.note);
  if (span) {
    // The stretch being played, so it is clear where a long sample ends.
    g.fillStyle = '#46305a';
    g.fillRect((span.from / samples.length) * width, 0, Math.max(2, ((span.to - span.from) / samples.length) * width), height);
  }
  let top = 0;
  for (const s of samples) top = Math.max(top, Math.abs(s));
  const perPixel = samples.length / width;
  let next = 0;
  for (let x = 0; x < width; x++) {
    const from = Math.floor(x * perPixel);
    const to = Math.min(samples.length, Math.floor((x + 1) * perPixel) + 1);
    let peak = 0;
    for (let i = from; i < to; i++) peak = Math.max(peak, Math.abs(samples[i]));
    while (next < notes.length && notes[next].to <= from) next++;
    const note = notes[next]?.from < to ? notes[next] : null;
    g.fillStyle = !note ? '#4a3a57' : color(note.midi, kept.has(note) ? 65 : 38);
    const tall = Math.max(1, (peak / (top || 1)) * (height - 16));
    g.fillRect(x, (height - tall) / 2, 1, tall);
  }
  if (sounding) {
    const at = (sounding.note?.from ?? 0) + (speaker.currentTime - sounding.startedAt) * RATE;
    g.fillStyle = '#ffffff';
    g.fillRect(at / perPixel, 0, 2, height);
  }
}

function stop() {
  if (!sounding) return;
  sounding.source.onended = null;
  sounding.source.stop();
  sounding.note?.card?.classList.remove('playing');
  sounding = null;
  $('play').textContent = 'Play it all';
}

// note: one note as it will be saved, or null for the whole recording.
async function play(note) {
  stop();
  speaker ??= new AudioContext({ latencyHint: 'interactive' });
  await speaker.resume();
  const sound = note ? cut(take.samples, spanFor(note)) : take.samples;
  const buffer = speaker.createBuffer(1, sound.length, RATE);
  buffer.copyToChannel(sound, 0);
  const source = new AudioBufferSourceNode(speaker, { buffer });
  source.connect(speaker.destination);
  source.onended = () => { stop(); drawWave(); };
  source.start();
  sounding = { source, note, startedAt: speaker.currentTime };
  note?.card?.classList.add('playing');
  if (!note) $('play').textContent = 'Stop';
  requestAnimationFrame(function follow() {
    drawWave();
    if (sounding?.source === source) requestAnimationFrame(follow);
  });
}

async function openFile(file) {
  if (!file || recording) return;
  say(`Reading ${file.name}...`);
  try {
    load(file.name, await decodeAudio(await file.arrayBuffer()));
  } catch {
    say(`Could not read ${file.name}. WAV, MP3, M4A, FLAC, and OGG should work.`, true);
  }
}

async function startRecording() {
  $('record').disabled = true;
  stop();
  const context = newContext();
  try {
    await context.resume();
    const input = await openInput(context);
    const onClick = $('click').checked;
    const recorder = await startRecorder(context, input, onClick ? undefined : (seconds) => say(`Recording from ${input.label}: ${seconds.toFixed(0)} seconds.`));
    recording = { context, input, recorder, grid: onClick ? startClick(context) : null };
    input.onLost(stopRecording);
    if (onClick) say(`Recording from ${input.label}.`);
    $('click-row').inert = true;
    $('record').textContent = 'Stop recording';
    $('record').classList.add('live');
  } catch (error) {
    await context.close();
    say(explain(error), true);
  } finally {
    $('record').disabled = false;
  }
}

// Four clicks, and then one on every beat until the recording stops.
function startClick(context) {
  const bpm = Number($('click-bpm').value);
  const beat = 60 / bpm;
  const bars = Number($('click-bars').value) || null;
  const startsAt = context.currentTime + 0.3 + COUNT_IN * beat;
  const out = new GainNode(context);
  out.connect(context.destination);
  let next = -COUNT_IN;
  const end = bars ? bars * 4 : Infinity;
  const tick = () => {
    for (; next < end && startsAt + next * beat < context.currentTime + AHEAD; next++) click(context, out, startsAt + next * beat, next % 4 === 0);
    const now = Math.floor((context.currentTime - (context.outputLatency || 0) - startsAt) / beat);
    $('count').textContent = now < 0 ? Math.min(COUNT_IN, -now) : `Bar ${Math.min(Math.floor(now / 4) + 1, bars ?? Infinity)}${bars ? ` of ${bars}` : ''}`;
    // The last bar is still on its way in for a moment after it ends.
    if (context.currentTime > startsAt + end * beat + lateness(context) + 0.1) stopRecording();
  };
  const timer = setInterval(tick, 40);
  tick();
  $('count').hidden = false;
  // Lets the browser test play along in time.
  document.dispatchEvent(new CustomEvent('record-start', { detail: { startsIn: startsAt - context.currentTime } }));
  return {
    bpm, bar: beat * 4 * RATE, bars, startsAt,
    stop() {
      clearInterval(timer);
      out.disconnect();
      $('count').hidden = true;
    },
  };
}

async function stopRecording() {
  if (!recording) return;
  const { context, input, recorder, grid } = recording;
  recording = null;
  grid?.stop();
  $('click-row').inert = false;
  const late = lateness(context);
  $('record').textContent = 'Record';
  $('record').classList.remove('live');
  const result = await recorder.stop();
  input.close();
  await context.close();
  // Where bar 1 falls in the recording, once the delay is allowed for.
  const start = grid && result ? (grid.startsAt + late - result.startedAt) * RATE : 0;
  if (!result || result.samples.length - start < RATE * 0.2) {
    say(`Nothing was recorded.${grid ? ' The take starts after the four clicks.' : ''}`, true);
    return;
  }
  const sound = trim(grid ? result.samples.subarray(Math.max(0, Math.round(start - RATE * 0.04))) : result.samples, 0.3);
  if (!sound) {
    say('That was silent. Check the microphone.', true);
    return;
  }
  const now = new Date();
  const two = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}${two(now.getMinutes())}`;
  if (!grid) {
    load(`Take ${stamp}`, sound, { made: true });
    return;
  }
  // Stopped by hand before the last bar was over, it ends where the playing did.
  const whole = grid.bars && result.samples.length >= start + grid.bars * grid.bar;
  const samples = wholeBars(result.samples, start, grid.bar, whole ? grid.bars : null);
  load(`Take ${stamp}, ${grid.bpm} BPM`, samples, { bars: Math.round(samples.length / grid.bar), made: true });
}

const exists = async (folder, name) => {
  try {
    await folder.getDirectoryHandle(name);
    return true;
  } catch (error) {
    if (error.name === 'NotFoundError') return false;
    if (error.name === 'TypeMismatchError') return true;     // A file has that name.
    throw error;
  }
};

// The kept samples, as [{ file, midis, samples }].
const chosen = () => shown().filter((note) => take.kept.has(note)).map((note, i) => {
  const span = spanFor(note);
  return { file: fileName(take.name, i + 1, span.midis), midis: span.midis, samples: cut(take.samples, span) };
});

// Always into a new folder, so nothing already there can be overwritten.
async function save() {
  if (!window.showDirectoryPicker) {
    // Safari and Firefox cannot choose a folder, so they get one zip instead.
    const zip = makeZip(chosen().map(({ file, samples }) => ({ name: file, bytes: toWav(samples) })));
    download(`${slug(take.name)}.zip`, zip, 'application/zip');
    say('Saved a zip of WAVs to your downloads.');
    return;
  }
  try {
    const parent = await showDirectoryPicker({ id: 'chop-shop', mode: 'readwrite', startIn: 'music' });
    const base = slug(take.name);
    let name = base;
    for (let n = 2; await exists(parent, name); n++) name = `${base}-${n}`;
    const folder = await parent.getDirectoryHandle(name, { create: true });
    const samples = chosen();
    for (const each of samples) {
      const writer = await (await folder.getFileHandle(each.file, { create: true })).createWritable();
      await writer.write(toWav(each.samples));
      await writer.close();
    }
    say(`Saved ${samples.length} WAVs in ${parent.name}/${name}.`);
  } catch (error) {
    if (error.name !== 'AbortError') say(`Could not save: ${error.message}`, true);
  }
}

$('choose').onclick = () => $('file').click();
$('file').onchange = () => {
  openFile($('file').files[0]);
  $('file').value = '';            // So the same file can be chosen again.
};
$('record').onclick = () => (recording ? stopRecording() : startRecording());
$('play').onclick = () => {
  if (sounding && !sounding.note) {
    stop();
    drawWave();
  } else play(null);
};
$('save-all').onclick = () => {
  download(`${slug(take.name)}.wav`, toWav(take.samples), 'audio/wav');
  say(`Saved to your downloads${take.bars ? ', cut to loop' : ''}.`);
};
for (const id of ['click', 'click-bpm', 'click-bars']) {
  const [key, what] = [`bass-game.${id}`, id === 'click' ? 'checked' : 'value'];
  const saved = localStorage.getItem(key);
  if (saved !== null) $(id)[what] = id === 'click' ? saved === 'true' : saved;
  $(id).addEventListener('change', () => {
    if (id === 'click-bpm') $(id).value = Math.min(TEMPOS[1], Math.max(TEMPOS[0], Math.round(Number($(id).value)) || 90));
    localStorage.setItem(key, $(id)[what]);
    $('click-options').hidden = !$('click').checked;
  });
}
$('click-options').hidden = !$('click').checked;
$('length').append(...lengthOptions());
$('length').value = '1';
$('length').onchange = () => { stop(); paint(); };
$('sensitivity').onchange = analyze;
$('view').onchange = () => {
  take.kept = new Set(shown().filter((note) => note.midi !== null));
  paint();
};
$('all').onclick = () => { take.kept = new Set(shown()); paintKept(); };
$('none').onclick = () => { take.kept = new Set(); paintKept(); };
$('save').onclick = save;

$('level-backing').onclick = () => $('level-file').click();
$('level-file').onchange = async () => {
  const [file] = $('level-file').files;
  $('level-file').value = '';
  if (!file) return;
  try {
    take.backing = await decodeAudio(await file.arrayBuffer());
    const apart = Math.abs(take.backing.length - take.samples.length) / RATE;
    $('level-text').textContent = `Backing track: ${file.name}.${apart > 2 ? ` It is ${apart.toFixed(0)} seconds longer or shorter than this recording, so check that both start at the same moment.` : ''}`;
  } catch {
    $('level-text').textContent = `Could not read ${file.name}.`;
  }
};
$('level-save').onclick = async () => {
  const notes = tidy(take.notes);
  const { bpm } = take;
  const id = crypto.randomUUID();
  const name = $('level-name').value.trim() || 'My song';
  try {
    await keep(`song:${id}`, { id, name, bpm, phase: take.bars ? 0 : findPhase(notes.map((n) => n.at), bpm), key: take.key, notes, samples: take.samples, backing: take.backing });
    await keep('songs', [...((await fetchThing('songs')) ?? []), { id, name }]);
    localStorage.setItem('bass-game.song', id);
    location.href = 'index.html';
  } catch (error) {
    say(`Could not save the level: ${error.message}`, true);
  }
};
$('to-pads').onclick = async () => {
  const sending = chosen().slice(0, PADS);
  try {
    await keep('from-chop-shop', sending.map(({ midis, samples }) => ({
      name: midis.length <= 4 ? midis.map(nameOf).join(' ') : `${nameOf(midis[0])} +${midis.length - 1}`,
      samples,
    })));
    location.href = 'pads.html';
  } catch (error) {
    say(`Could not send them: ${error.message}`, true);
  }
};
$('wave').onclick = (event) => {
  const at = (event.offsetX / $('wave').clientWidth) * take.samples.length;
  const note = take.notes.find((n) => n.from <= at && at < n.to);
  if (note) play(note);
};
// The whole page takes drops, so a near miss does not open the file instead.
addEventListener('dragover', (event) => {
  event.preventDefault();
  $('drop').classList.add('over');
});
addEventListener('dragleave', (event) => { if (!event.relatedTarget) $('drop').classList.remove('over'); });
addEventListener('drop', (event) => {
  event.preventDefault();
  $('drop').classList.remove('over');
  openFile(event.dataTransfer.files[0]);
});
addEventListener('resize', drawWave);
