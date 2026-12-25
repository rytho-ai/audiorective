/** The browser's filter, and some ways to set it. */
export const original = (context: BaseAudioContext, { type, frequency, Q, gain }: Settings) => {
  const node = new BiquadFilterNode(context, { type, frequency, Q, gain });
  // the `octaves` jack: 1 per octave, as BiquadFilterNode's detune is 1200 cents to the octave
  const octaves = new GainNode(context, { gain: 1200 });
  octaves.connect(node.detune);
  return { input: node, output: node, control: { octaves } };
};
export interface Settings {
  type: BiquadFilterType;
  frequency: number;
  Q: number;
  gain: number;
}
const s = (type: BiquadFilterType, frequency: number, Q = 1, gain = 0): Settings => ({ type, frequency, Q, gain });
export const cases = [
  { name: "lowpass 1 kHz", signal: "noise", settings: s("lowpass", 1000) },
  { name: "highpass 300 Hz, Q 6", signal: "saw", settings: s("highpass", 300, 6) },
  { name: "peaking 2 kHz, +9 dB", signal: "noise", settings: s("peaking", 2000, 1.4, 9) },
  { name: "lowpass 800 Hz, moved at 5 Hz by an octave", signal: "saw", settings: s("lowpass", 800, 4), move: { jack: "octaves", hz: 5, depth: 1 } },
];
