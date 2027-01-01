// The latency check: a splash for every pluck, an adjustment to find out by eye
// how late it is, and a round trip that the computer times by itself.
import { explain, newContext, openInput } from './audio-input.js';
import { click } from './click.js';
import { Pulse, pluckAge, roundTrip } from './latency.js';
import { Ear, loudness, noteName } from './pitch.js';
import { RATE } from './chop.js';
import { startRecorder } from './recorder.js';
import { Splash } from './splash.js';
import { middle } from './timing.js';
import './top-bar.js';

const $ = (id) => document.getElementById(id);
const STEP = 5;                        // Ms that one press moves the splash.
const MOST = 500;
const KEPT = 15;                       // Plucks that count toward "usually".
const NEWEST = 1200;                   // Samples: 25 ms.
const CLICKS = 10;
const APART = 0.7;                     // Seconds between clicks: longer than any likely delay.
const inMs = (seconds) => `${Math.round(seconds * 1000)} ms`;

const splash = new Splash($('stage'));
let audio = null;                      // { context, input }
let ear = new Ear();
let pulse = new Pulse();
let early = 0;                         // How far ahead of its pluck the splash comes, in ms.
let due = null;                        // { at, fired }: the splash for the next pluck.
let pluck = null;                      // { began }: the last one, until it has a name.
let history = { noticed: [], named: [] };
let steady = false;                    // Whether the plucks keep a beat.
let measuring = false;

const color = (midi) => `hsl(${((midi % 12) * 210) % 360} 80% 62%)`;

function say(message, isError = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', isError);
}

// The same trip as the timing setup's second part, if it has been done here.
function fromSetup() {
  const saved = JSON.parse(localStorage.getItem('bass-game.timing') ?? 'null');
  return saved && { eye: saved.scoring - saved.picture, ear: saved.scoring };
}

function paintEarly() {
  const setup = fromSetup();
  $('early').textContent = early ? `${early} ms earlier` : 'As soon as it is heard';
  $('advice').textContent = !early ? 'Splash looks late? Pluck one note at a steady beat, and press Earlier until they line up.'
    : !steady ? 'Pluck one note at a steady beat, about one a second. The splash goes by your beat to come early.'
      : `When the splash lands right with your pluck, ${early} ms is your delay from finger to screen.${setup ? ` The timing setup found ${inMs(setup.eye)}.` : ''}`;
  $('earlier').disabled = early >= MOST;
  $('later').disabled = early <= 0;
}

function move(ms) {
  early = Math.min(MOST, Math.max(0, early + ms));
  due = null;                          // The next pluck sets it again.
  paintEarly();
}

function record(what, seconds) {
  const list = history[what];
  list.push(seconds);
  if (list.length > KEPT) list.shift();
  $(what).textContent = inMs(seconds);
  $(`${what}-usual`).textContent = inMs(middle(list));
}

function burst(ahead) {
  splash.burst();
  // Lets the browser test time it.
  document.dispatchEvent(new CustomEvent('splash', { detail: { ahead } }));
}

function onPluck(samples, now) {
  const { sampleRate } = audio.context;
  const age = pluckAge(samples, sampleRate);
  const before = samples.subarray(0, Math.max(1, samples.length - Math.round((age + 0.005) * sampleRate)));
  pluck = { began: now - age, before: loudness(before), age };
  record('noticed', age);
  // Its splash may already have come, by the beat.
  const off = due ? now - (due.at + early / 1000) : Infinity;
  if (due?.fired && Math.abs(off) < 0.2) return;
  if (Math.abs(off) < 0.15) due = null;     // It came before its splash could.
  burst(false);
}

function onName(midi, samples, now) {
  const { began, before, age } = pluck ?? {};
  pluck = null;
  // A hand stopping the string sounds like a pluck for a moment, but what
  // follows is quieter.
  const struck = before !== undefined && loudness(samples.subarray(-NEWEST)) > before * 0.4;
  if (before !== undefined && !struck) return;
  splash.name(noteName(midi), color(midi), struck ? `heard in ${inMs(age)}` : undefined);
  if (!struck) return;                      // A slide or a correction.
  record('named', now - began);

  pulse.add(began);
  const next = pulse.next();
  steady = next !== null;
  due = null;
  if (early && steady) {
    const at = next + middle(history.noticed) - early / 1000;
    if (at > now) due = { at, fired: false };
  }
  paintEarly();
}

function frame(ms) {
  requestAnimationFrame(frame);
  if (audio && !measuring) {
    const { context, input } = audio;
    const now = context.currentTime;
    const samples = input.read();
    const { plucked, guess, played } = ear.hear(samples, context.sampleRate, now * 1000);
    if (plucked) onPluck(samples, now);
    if (guess || played) onName((played ?? guess).midi, samples, now);
    if (due && !due.fired && now >= due.at) {
      due.fired = true;
      burst(true);
    }
  }
  splash.draw(ms / 1000);
}

function paintClaimed() {
  if (!audio) return;
  const { context, input } = audio;
  $('claimed').textContent = `The browser says sound takes ${Math.round(input.claimed())} ms to get in and ${inMs(context.outputLatency || context.baseLatency)} to get out. It can be far off, so measure it.`;
}

async function measureTrip() {
  const { context, input } = audio;
  measuring = true;
  $('trip').disabled = $('start').disabled = $('device').disabled = true;
  $('trip-text').classList.remove('error');
  $('trip-text').textContent = 'Listening for the clicks...';
  const fail = (problem) => {
    $('trip-text').textContent = problem;
    $('trip-text').classList.add('error');
  };
  try {
    const recorder = await startRecorder(context, input);
    const first = context.currentTime + 0.5;
    for (let i = 0; i < CLICKS; i++) click(context, context.destination, first + i * APART, true, 0.3);
    await new Promise((done) => { setTimeout(done, (0.5 + CLICKS * APART) * 1000 + 100); });
    const result = await recorder.stop();
    if (audio?.context !== context) return;      // Unplugged on the way.
    if (!result) return fail('Nothing came in.');
    const sent = Array.from({ length: CLICKS }, (_, i) => first + i * APART - result.startedAt);
    const { delay, problem } = roundTrip(result.samples, RATE, sent, APART - 0.05);
    if (problem) return fail(`${problem} Check the cable and the gain, and try again.`);
    const setup = fromSetup();
    $('trip-text').textContent = setup ? `For comparison, when you last did the timing setup, plucking along by ear, it found ${inMs(setup.ear)}.` : 'This is the sound going out and coming back in, added together.';
    const item = document.createElement('li');
    const number = document.createElement('b');
    number.textContent = inMs(delay);
    item.append(number, `, from ${input.label}`);
    $('trips').append(item);
  } catch (error) {
    fail(`Could not measure: ${error.message}`);
  } finally {
    measuring = false;
    reset();
    $('trip').disabled = $('device').disabled = !audio;
    $('start').disabled = false;
  }
}

function reset() {
  ear = new Ear();
  pulse = new Pulse();
  due = pluck = null;
  steady = false;
  paintEarly();
}

async function stop() {
  const was = audio;
  audio = null;
  $('trip').disabled = true;
  if (!was) return;
  was.input.close();
  await was.context.close();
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
    history = { noticed: [], named: [] };
    reset();
    input.onLost(async () => {
      await stop();
      say('The input was disconnected. Plug it back in and press Start.', true);
    });
    say(`Listening to ${input.label}. Pluck a note.`);
    $('trip').disabled = false;
  } catch (error) {
    await context.close();
    say(explain(error), true);
  } finally {
    $('start').disabled = false;
    $('start').textContent = audio ? 'Restart input' : 'Start';
  }
}

$('start').onclick = () => start(audio ? $('device').value : undefined);
$('device').onchange = () => start($('device').value);
$('trip').onclick = measureTrip;
$('earlier').onclick = () => move(STEP);
$('later').onclick = () => move(-STEP);
addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.altKey || event.metaKey || event.target.closest?.('select')) return;
  if (event.code !== 'ArrowLeft' && event.code !== 'ArrowRight') return;
  event.preventDefault();
  move(event.code === 'ArrowLeft' ? STEP : -STEP);
});
setInterval(paintClaimed, 1000);
paintEarly();
requestAnimationFrame(frame);
