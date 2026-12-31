// Runs the game: menus, the song clock, listening, scoring, and the display.
import { explain, newContext, openInput } from './audio-input.js';
import { Backing } from './backing.js';
import { Judge } from './judge.js';
import { BEATS_PER_BAR, ROLES, ROLE_ORDER, buildLevel } from './level.js';
import { Ear, noteName } from './pitch.js';
import { Scene } from './scene.js';
import { BEAT, BEATS, measure, settingsFrom } from './timing.js';

const $ = (id) => document.getElementById(id);
const KEYS = ['a', 's', 'd', 'f'];
const LEAD_IN = BEATS_PER_BAR * 2;     // Beats of empty road; the last bar is counted in.
const SAVED = { view: 'road', hand: 'left', tuning: 'E', speed: '60', volume: '0.6', nudge: '0' };
const GRACE = 0.2;                      // How long a note waits at the line, beyond the bass's way in.
const NUDGE = 10;                       // How far one arrow key moves the picture, in ms.
const GUESSED_WAY_IN = 0.03;           // Used until the timing setup has been done.

const level = buildLevel();
const scene = new Scene($('stage'));
let song = null;                       // Everything about the run in progress.
let lastMode = 'bass';
let setup = null;                      // The timing setup, while it is open.

for (const [id, usual] of Object.entries(SAVED)) {
  $(id).value = localStorage.getItem(`bass-game.${id}`) ?? usual;
  $(id).addEventListener('change', () => {
    if (id === 'speed') $(id).value = Math.min(160, Math.max(30, Math.round(Number($(id).value)) || Number(usual)));
    localStorage.setItem(`bass-game.${id}`, $(id).value);
    if (!song) loadRoad();
  });
}

// How far the picture is held back: what was measured, plus the player's own
// adjustment, which can change in the middle of a song.
const pictureDelay = (measured) => Math.min(0.5, Math.max(-0.2, measured + Number($('nudge').value) / 1000));

const nudgeText = () => {
  const ms = Number($('nudge').value);
  return ms === 0 ? 'as measured' : `${Math.abs(ms)} ms ${ms > 0 ? 'later' : 'earlier'}`;
};
function paintNudge() { $('nudge-text').textContent = nudgeText(); }
$('nudge').addEventListener('input', paintNudge);
paintNudge();

function setNudge(ms) {
  $('nudge').value = ms;
  localStorage.setItem('bass-game.nudge', $('nudge').value);
  paintNudge();
}

function loadRoad() {
  const dropped = $('tuning').value === 'D';
  document.body.classList.toggle('side', $('view').value !== 'road');
  scene.load(level, {
    view: $('view').value,
    leftHanded: $('hand').value === 'left',
    lowString: $('tuning').value,
    // Drop D lowers the low string two frets, so its notes sit two higher.
    fretOf: (note) => note.fret + (dropped && note.string === 'E' ? 2 : 0),
  });
}

$('legend').replaceChildren(...ROLE_ORDER.map((key) => {
  const { name, color } = ROLES[key];
  const row = document.createElement('div');
  const swatch = document.createElement('i');
  swatch.style.background = `#${color.toString(16).padStart(6, '0')}`;
  row.append(swatch, name);
  return row;
}));

const show = (id) => { for (const each of ['menu', 'paused', 'setup', 'results']) $(each).hidden = each !== id; };

function feedback(text, color) {
  const box = $('feedback');
  box.textContent = text;
  box.style.color = color;
  box.classList.remove('show');
  void box.offsetWidth;                // Restarts the animation.
  box.classList.add('show');
}

async function play(mode) {
  if (song || setup) return;
  lastMode = mode;
  const buttons = document.querySelectorAll('button');
  buttons.forEach((b) => { b.disabled = true; });
  $('message').textContent = mode === 'bass' ? 'Opening the bass input...' : '';
  const context = newContext();
  let input = null;
  try {
    await context.resume();
    if (mode === 'bass') input = await openInput(context);
  } catch (error) {
    await context.close();
    $('message').textContent = explain(error);
    show('menu');
    return;
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
  }
  $('message').textContent = '';

  loadRoad();
  const secondsPerBeat = 60 / Number($('speed').value);
  const startsAt = context.currentTime + 0.3 + LEAD_IN * secondsPerBeat;
  const timeOf = (beat) => startsAt + beat * secondsPerBeat;
  const { scoring, picture } = timingFor(context);
  song = {
    mode, context, input, secondsPerBeat, startsAt,
    ear: new Ear(),
    measured: picture,
    // What is left of the scoring delay after the picture's share is the time a
    // pluck takes to get in.
    hold: (shown) => (mode === 'demo' ? 0 : Math.min(0.45, Math.max(0, scoring - shown) + GRACE) / secondsPerBeat),
    judge: new Judge(level.notes.map((note) => ({ ...note, time: note.beat * secondsPerBeat })), {
      // Keys are pressed to the picture. The demo needs no allowance.
      delay: { bass: scoring, keys: pictureDelay(picture), demo: 0 }[mode],
      // Slow songs leave room to be more forgiving.
      window: Math.min(0.25, Math.max(0.15, secondsPerBeat * 0.28)),
    }),
    backing: new Backing(context, level, timeOf, { volume: Number($('volume').value), withBass: mode === 'demo' }),
  };
  input?.onLost(() => {
    pause();
    $('message').textContent = 'The input was disconnected. Plug it back in and start again.';
    quit();
  });
  show(null);
  $('hud').hidden = false;
  $('heard').textContent = '';
  // Lets the browser test play along in time.
  document.dispatchEvent(new CustomEvent('song-start', { detail: { startsIn: startsAt - context.currentTime } }));
}

// Seconds since the first beat was sent to the speakers. It is heard a little
// later, and the scoring and picture delays account for that.
const songTime = () => song.context.currentTime - song.startsAt;

// The measured delays, or the browser's own estimate until there are any.
function timingFor(context) {
  const saved = localStorage.getItem('bass-game.timing');
  if (saved) return JSON.parse(saved);
  const out = context.outputLatency || 0;
  return { scoring: out + GUESSED_WAY_IN, picture: out };
}

function judged({ grade, note, expected }, midi) {
  if (grade === 'wrong') {
    // Extra notes between targets are left alone. Only a wrong try gets a word.
    if (expected && midi !== undefined && midi !== expected.midi) {
      feedback(`${noteName(midi)}: needs ${noteName(expected.midi)}`, '#ff9aa8');
    }
    return;
  }
  scene.hit(song.judge.notes.indexOf(note), grade === 'perfect');
  const word = { perfect: 'Perfect', early: 'Early', late: 'Late' }[grade];
  feedback(word, grade === 'perfect' ? '#ffffff' : '#c9b3dc');
}

function updateHud(beat) {
  const { judge } = song;
  $('score').textContent = judge.score.toLocaleString('en-US');
  $('streak').textContent = judge.streak ? `${judge.streak} in a row${judge.multiplier > 1 ? `, x${judge.multiplier}` : ''}` : '';
  const index = Math.min(level.bars.length - 1, Math.max(0, Math.floor(beat / BEATS_PER_BAR)));
  if (song.bar !== index) {
    song.bar = index;
    const bar = level.bars[index];
    $('chord').textContent = bar.chord;
    $('next').textContent = level.bars[index + 1] ? `next ${level.bars[index + 1].chord}` : '';
    $('section').children[0].textContent = bar.section.title;
    $('section').children[1].textContent = bar.section.tip;
  }
}

function frame(ms) {
  requestAnimationFrame(frame);
  if (setup?.listening) {
    setupFrame(ms);
    return;
  }
  if (!song) {
    scene.render(-LEAD_IN + Math.sin(ms / 4000) * 0.5, ms / 1000);
    return;
  }
  const { context, judge, input, ear, backing, secondsPerBeat, mode } = song;
  const picture = pictureDelay(song.measured);
  const now = songTime();
  if (context.state === 'running') {
    backing.update();
    if (input) {
      const { plucked, guess, played } = ear.hear(input.read(), context.sampleRate, now * 1000);
      if (plucked) scene.pluck(judge.due(now)?.string);
      const early = guess && judge.guess(guess.midi, guess.at / 1000);
      if (early) {
        song.credited = guess.at;
        $('heard').textContent = `Heard ${noteName(guess.midi)}`;
        judged(early, guess.midi);
      }
      // The careful answer only matters if the guess did not already score.
      if (played && played.at !== song.credited) {
        $('heard').textContent = `Heard ${noteName(played.midi)}`;
        judged(judge.play(played.midi, played.at / 1000, played.maybe), played.midi);
      }
    }
    if (mode === 'demo') {
      for (const note of judge.notes) if (!note.result && note.time + picture <= now) judged(judge.strike(note.string, note.time));
    }
    const missed = judge.sweep(now);
    for (const note of missed) scene.miss(judge.notes.indexOf(note));
    if (missed.length) feedback('Miss', '#ff7d8d');
  }
  scene.hold = song.hold(picture);
  const beat = (now - picture) / secondsPerBeat;
  updateHud(beat);
  scene.render(beat, ms / 1000);
  if (beat > level.beats) finish();
}

function endSong() {
  song.backing.stop();
  song.input?.close();
  song.context.close();
  $('hud').hidden = true;
  song = null;
}

function finish() {
  const { hit, total, perfect, averageOff, roles, missed } = song.judge.summary();
  const { score, bestStreak } = song.judge;
  const demo = song.mode === 'demo';
  endSong();
  const share = hit / total;
  $('result-title').textContent = demo ? 'Your turn' : share === 1 ? 'Every single note' : share > 0.85 ? 'Nailed it' : share > 0.6 ? 'Getting there' : 'Warmed up';
  $('result-line').textContent = `${score.toLocaleString('en-US')} points. ${hit} of ${total} notes, ${perfect} perfect, best streak ${bestStreak}.`;
  $('result-roles').replaceChildren(...ROLE_ORDER.map((key) => {
    const { name, color } = ROLES[key];
    const { hit: got, total: all } = roles[key];
    const row = document.createElement('div');
    row.className = 'role';
    const bar = document.createElement('div');
    const fill = document.createElement('span');
    fill.style.cssText = `width:${(got / all) * 100}%;background:#${color.toString(16).padStart(6, '0')}`;
    bar.append(fill);
    const count = document.createElement('b');
    count.textContent = `${got}/${all}`;
    row.append(`${name}s`, bar, count);
    return row;
  }));
  const off = Math.round(averageOff * 1000);
  $('result-timing').textContent = demo || !hit ? '' : Math.abs(off) < 10 ? 'Timing: right on the beat.' : `Timing: ${Math.abs(off)} ms ${off < 0 ? 'early' : 'late'} on average.`;
  $('result-missed').textContent = demo || !missed.length ? '' : `Missed: ${missed.slice(0, 6).map(({ midi, string, count, heard }) =>
    `${noteName(midi)} on the ${string} string${count > 1 ? ` x${count}` : ''} (heard ${heard.length ? heard.map(noteName).join(', ') : 'nothing'})`).join(', ')}.`;
  show('results');
  $('again').focus();
}

function quit() {
  if (song) endSong();
  loadRoad();
  show('menu');
}

// Suspending the audio stops the clock, so everything else stops with it.
async function pause() {
  if (!song || song.context.state !== 'running') return;
  await song.context.suspend();
  show('paused');
  $('resume').focus();
}

async function resume() {
  show(null);
  await song.context.resume();
}

// Timing setup: pluck along with a click, then with silent notes on the road.
const STEPS = {
  ear: {
    title: 'Timing setup, part 1: by ear',
    text: 'You will hear 16 clicks. Pluck any note right with each one. Close your eyes or look away, and just listen. Use the same headphones or speakers you play with.',
  },
  eye: {
    title: 'Part 2: by eye',
    text: 'Now 16 notes come down the road with no sound. Pluck any note as each one crosses the line. Ignore everything but the picture.',
  },
};

function openSetup(step, problem = '') {
  setup = { ...setup, step, listening: false };
  $('setup-title').textContent = STEPS[step].title;
  $('setup-text').textContent = [problem, STEPS[step].text].filter(Boolean).join(' ');
  $('setup-go').textContent = problem ? 'Try again' : 'Start';
  $('setup-go').hidden = false;
  show('setup');
  $('setup-go').focus();
}

async function closeSetup() {
  setup?.input?.close();
  await setup?.context?.close();
  setup = null;
  $('setup').classList.remove('dark');
  loadRoad();
  show('menu');
}

async function runStep() {
  $('setup-go').hidden = true;
  const mine = setup;
  try {
    mine.context ??= newContext();
    await mine.context.resume();
    mine.input ??= await openInput(mine.context);
  } catch (error) {
    if (setup !== mine) return;        // Cancelled, so the error no longer matters.
    $('message').textContent = explain(error);
    await closeSetup();
    return;
  }
  if (setup !== mine) {                // Cancelled while the input was opening.
    mine.input.close();
    return;
  }
  const { context, step } = setup;
  const startsAt = context.currentTime + 2;
  Object.assign(setup, { startsAt, plucks: [], ear: new Ear(), listening: true });
  if (step === 'ear') {
    $('setup').classList.add('dark');
    $('setup-text').textContent = 'Listen, and pluck with the click.';
    for (let beat = 0; beat < BEATS; beat++) {
      const at = startsAt + beat * BEAT;
      const osc = new OscillatorNode(context, { type: 'square', frequency: beat % 4 ? 1100 : 1600 });
      const gain = new GainNode(context, { gain: 0.3 });
      gain.gain.setValueAtTime(0.3, at);
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
      osc.connect(gain).connect(context.destination);
      osc.start(at);
      osc.stop(at + 0.05);
    }
  } else {
    show(null);
    scene.load({
      beats: BEATS,
      bars: [],
      notes: Array.from({ length: BEATS }, (_, beat) => ({ beat, length: 0.3, role: 'R', string: 'A', fret: 0 })),
    }, { view: $('view').value, leftHanded: $('hand').value === 'left', lowString: $('tuning').value, fretOf: () => '' });
  }
  document.dispatchEvent(new CustomEvent('setup-start', { detail: { step, startsIn: 2, beat: BEAT, beats: BEATS } }));
}

function setupFrame(ms) {
  const { context, input, ear, startsAt, plucks, step } = setup;
  const now = context.currentTime - startsAt;
  if (ear.hear(input.read(), context.sampleRate, now * 1000).plucked) plucks.push(now);
  // The picture runs on the raw clock here, so its own delay can be measured.
  scene.render(step === 'eye' ? now / BEAT : -LEAD_IN, ms / 1000);
  if (now < BEATS * BEAT + 0.3) return;

  $('setup').classList.remove('dark');
  const { delay, problem } = measure(plucks);
  if (problem) return openSetup(step, problem);
  setup[step === 'ear' ? 'byEar' : 'byEye'] = delay;
  if (step === 'ear') return openSetup('eye');
  const timing = settingsFrom(setup.byEar, setup.byEye);
  localStorage.setItem('bass-game.timing', JSON.stringify(timing));
  setNudge(0);                         // It was an adjustment to the old measurement.
  $('message').textContent = `Timing saved. Your notes arrive ${Math.round(timing.scoring * 1000)} ms late, and the picture is now matched to the sound.`;
  closeSetup();
}

$('timing').onclick = () => { if (!song) openSetup('ear'); };
$('setup-go').onclick = runStep;
$('setup-cancel').onclick = closeSetup;
$('play-bass').onclick = () => play('bass');
$('play-keys').onclick = () => play('keys');
$('play-demo').onclick = () => play('demo');
$('again').onclick = () => play(lastMode);
$('resume').onclick = resume;
$('quit').onclick = $('to-menu').onclick = quit;

addEventListener('keydown', (event) => {
  if (setup && event.code === 'Escape') closeSetup();
  if (!song || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.code === 'Space' || event.code === 'Escape') {
    event.preventDefault();
    if (song.context.state === 'running') pause();
    else resume();
    return;
  }
  if ((event.code === 'ArrowLeft' || event.code === 'ArrowRight') && song.context.state === 'running') {
    event.preventDefault();
    setNudge(Number($('nudge').value) + (event.code === 'ArrowRight' ? NUDGE : -NUDGE));
    if (song.mode === 'keys') song.judge.delay = pictureDelay(song.measured);
    feedback(`Notes ${nudgeText()}`, '#ffc23d');
    return;
  }
  const lane = KEYS.indexOf(event.key.toLowerCase());
  if (song.mode !== 'keys' || lane < 0 || song.context.state !== 'running') return;
  // Left to right on screen, or top to bottom from the side.
  const highFirst = { road: $('hand').value === 'left', side: true, 'side-low': false }[$('view').value];
  const strings = highFirst ? 'GDAE' : 'EADG';
  scene.pluck(strings[lane]);
  judged(song.judge.strike(strings[lane], songTime()));
});
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

loadRoad();
requestAnimationFrame(frame);
