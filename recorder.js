// Records from an input, and turns any sound into one channel at the rate the
// rest of the app uses.
import { RATE } from './chop.js';
import { loudness } from './pitch.js';

const ONE_SIDED = 3;         // One channel this much louder means the sound is only on that side.

// How late sound arrives when it is played in time with what is heard: the
// timing setup's answer if it has been done here, or a fair guess.
export const timed = () => localStorage.getItem('bass-game.timing') !== null;
export const lateness = (context) => (timed() ? JSON.parse(localStorage.getItem('bass-game.timing')).scoring : (context.outputLatency || 0) + 0.03);

export function toMono(channels) {
  if (channels.length === 1) return channels[0];
  const [left, right] = channels;
  const [l, r] = [loudness(left), loudness(right)];
  if (l > r * ONE_SIDED) return left;
  if (r > l * ONE_SIDED) return right;
  return left.map((sample, i) => (sample + right[i]) / 2);
}

// Any audio file to samples. Decoding also converts it to the one rate.
export async function decodeAudio(bytes) {
  const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes);
  return toMono(Array.from({ length: Math.min(2, sound.numberOfChannels) }, (_, i) => sound.getChannelData(i)));
}

// Puts the pieces of a recording together, as one or two channels. Each goes
// where its time says: the browser can skip a moment as an input starts, and
// joining the pieces end to end would make everything after it early.
export function join(pieces, rate) {
  const place = ({ at }) => Math.round((at - pieces[0].at) * rate);
  const last = pieces.at(-1);
  const count = Math.min(2, Math.max(...pieces.map(({ channels }) => channels.length)));
  return Array.from({ length: count }, (_, channel) => {
    const whole = new Float32Array(place(last) + last.channels[0].length);
    for (const piece of pieces) whole.set(piece.channels[channel] ?? piece.channels[0], place(piece));
    return whole;
  });
}

// onProgress(seconds) is called a few times a second. The result's stop()
// gives { samples, startedAt }, or null if nothing came in.
export async function startRecorder(context, input, onProgress = () => {}) {
  await context.audioWorklet.addModule('recorder-worklet.js');
  const node = new AudioWorkletNode(context, 'recorder', { numberOfOutputs: 0 });
  const pieces = [];
  node.port.onmessage = ({ data }) => {
    pieces.push(data);
    // They come hundreds of times a second, so only some are reported.
    if (pieces.length % 100 === 1) onProgress(data.at - pieces[0].at);
  };
  input.source.connect(node);
  return {
    async stop() {
      input.source.disconnect(node);
      if (!pieces.length) return null;
      const sound = toMono(join(pieces, context.sampleRate));
      const { length } = sound;
      const offline = new OfflineAudioContext(1, Math.ceil((length * RATE) / context.sampleRate), RATE);
      const buffer = offline.createBuffer(1, length, context.sampleRate);
      buffer.copyToChannel(sound, 0);
      const source = new AudioBufferSourceNode(offline, { buffer });
      source.connect(offline.destination);
      source.start();
      return { samples: (await offline.startRendering()).getChannelData(0), startedAt: pieces[0].at };
    },
  };
}
