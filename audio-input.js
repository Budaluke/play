// Opens the microphone or instrument input. Shared by every page.
import { FRAME_SIZE, loudness } from './pitch.js';

const INTERFACE = /scarlett|focusrite/i;

const request = (deviceId) => navigator.mediaDevices.getUserMedia({
  audio: {
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    channelCount: { ideal: 2 },
    latency: { ideal: 0 },       // As little buffering as the driver allows.
    // These clean up speech, and would eat a bass note.
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  },
});

// The rate is fixed, because at 96 kHz a frame would be too short to hold a
// low E.
export const newContext = () => new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 });

// Prefers the Scarlett when no device is named. The caller owns the context.
export async function openInput(context, deviceId) {
  let stream = await request(deviceId);
  // Device names are only visible once access is allowed.
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  const scarlett = devices.find((d) => INTERFACE.test(d.label));
  if (!deviceId && scarlett && !INTERFACE.test(stream.getAudioTracks()[0].label)) {
    stream.getTracks().forEach((track) => track.stop());
    stream = await request(scarlett.deviceId);
  }
  const track = stream.getAudioTracks()[0];

  const source = context.createMediaStreamSource(stream);
  const splitter = context.createChannelSplitter(2);
  source.connect(splitter);
  const channels = [0, 1].map((channel) => {
    const node = context.createAnalyser();
    node.fftSize = FRAME_SIZE;
    splitter.connect(node, channel);
    return { node, buffer: new Float32Array(FRAME_SIZE) };
  });

  return {
    source,
    devices,
    label: track.label,
    deviceId: track.getSettings().deviceId,
    // The way in, in ms, as the browser sees it. Often far too low.
    claimed: () => track.stats?.averageLatency ?? (track.getSettings().latency ?? 0) * 1000,
    onLost(callback) { track.onended = callback; },
    // The newest frame. The Scarlett can arrive as stereo with the bass on one
    // side only, so this is whichever channel is louder.
    read() {
      let samples = null;
      let level = -1;
      for (const { node, buffer } of channels) {
        node.getFloatTimeDomainData(buffer);
        const loud = loudness(buffer);
        if (loud > level) [samples, level] = [buffer, loud];
      }
      return samples;
    },
    close() {
      track.onended = null;
      stream.getTracks().forEach((t) => t.stop());
      source.disconnect();
    },
  };
}

const REASONS = {
  NotAllowedError: 'The browser blocked the microphone. Click the icon beside the address, allow it, and try again.',
  NotFoundError: 'No audio input found. Check that the microphone or interface is plugged in.',
  NotReadableError: 'Another program may be holding the input. Close other music programs and try again.',
};
export const explain = (error) => REASONS[error.name] ?? `Could not start: ${error.message}`;
