// Passes raw sound from the audio thread to the page, with nothing lost to
// compression. Each piece says when it was heard, on the audio clock.
registerProcessor('recorder', class extends AudioWorkletProcessor {
  process([input]) {
    if (input.length) this.port.postMessage({ at: currentTime, channels: input.map((channel) => channel.slice()) });
    return true;
  }
});
