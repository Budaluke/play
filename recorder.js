// Records from an input, and turns any sound into one channel at the rate the
// rest of the app uses.
import { RATE } from './chop.js';
import { loudness } from './pitch.js';

const ONE_SIDED = 3;         // One channel this much louder means the sound is only on that side.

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

// onProgress(seconds) is called a few times a second. The result's stop()
// gives { samples, startedAt }, or null if nothing came in.
export async function startRecorder(context, input, onProgress = () => {}) {
  await context.audioWorklet.addModule('recorder-worklet.js');
  const node = new AudioWorkletNode(context, 'recorder', { numberOfOutputs: 0 });
  const chunks = [];
  let startedAt = null;
  node.port.onmessage = ({ data: { at, channels } }) => {
    startedAt ??= at;
    chunks.push(channels);
    // Chunks come hundreds of times a second, so only some are reported.
    if (chunks.length % 100 === 1) onProgress(at - startedAt);
  };
  input.source.connect(node);
  return {
    async stop() {
      input.source.disconnect(node);
      if (!chunks.length) return null;
      const length = chunks.reduce((sum, chunk) => sum + chunk[0].length, 0);
      const channels = Array.from({ length: Math.min(...chunks.map((c) => c.length), 2) }, (_, channel) => {
        const whole = new Float32Array(length);
        let to = 0;
        for (const chunk of chunks) {
          whole.set(chunk[channel], to);
          to += chunk[channel].length;
        }
        return whole;
      });
      const offline = new OfflineAudioContext(1, Math.ceil((length * RATE) / context.sampleRate), RATE);
      const buffer = offline.createBuffer(1, length, context.sampleRate);
      buffer.copyToChannel(toMono(channels), 0);
      const source = new AudioBufferSourceNode(offline, { buffer });
      source.connect(offline.destination);
      source.start();
      return { samples: (await offline.startRendering()).getChannelData(0), startedAt };
    },
  };
}
