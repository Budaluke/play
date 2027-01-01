// One click of a metronome. high: the first beat of a bar.
export function click(context, out, at, high, volume = 0.25) {
  const osc = new OscillatorNode(context, { type: 'square', frequency: high ? 1600 : 1100 });
  const gain = new GainNode(context, { gain: volume });
  gain.gain.setValueAtTime(volume, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
  osc.connect(gain).connect(out);
  osc.start(at);
  osc.stop(at + 0.05);
}
