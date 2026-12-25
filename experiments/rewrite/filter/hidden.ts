import { original, type Settings } from "./cases";
export { original };
const s = (type: BiquadFilterType, frequency: number, Q = 1, gain = 0): Settings => ({ type, frequency, Q, gain });
const all: BiquadFilterType[] = ["lowpass", "highpass", "bandpass", "lowshelf", "highshelf", "peaking", "notch", "allpass"];
export const cases = [
  ...all.map((t, i) => ({
    name: `rest: ${t}`,
    signal: i % 2 ? "saw" : "noise",
    rate: [44100, 48000, 96000][i % 3],
    settings: s(t, 170 * 1.9 ** i, 0.4 + i, i % 2 ? -7 : 11),
  })),
  { name: "rest: lowpass, negative Q", signal: "click", settings: s("lowpass", 5000, -8) },
  { name: "moved: lowpass at 400 Hz", signal: "saw", settings: s("lowpass", 1200, 5), move: { jack: "octaves", hz: 400, depth: 1.5 } },
  { name: "moved: bandpass slowly", signal: "noise", rate: 44100, settings: s("bandpass", 700, 8), move: { jack: "octaves", hz: 1.3, depth: 2 } },
  { name: "moved: highshelf", signal: "noise", settings: s("highshelf", 3000, 1, 12), move: { jack: "octaves", hz: 30, depth: 1 } },
  ...all.map((t) => ({ name: `extreme: ${t} at 0 Hz`, signal: "noise", settings: s(t, 0, 2, 6) })),
  ...all.map((t) => ({ name: `extreme: ${t} at half the rate`, signal: "noise", settings: s(t, 24000, 2, 6) })),
  { name: "extreme: lowpass Q 30", signal: "click", settings: s("lowpass", 900, 30) },
  { name: "extreme: bandpass Q 0", signal: "noise", settings: s("bandpass", 900, 0) },
  { name: "extreme: silence after sound", signal: "burst", settings: s("lowpass", 60, 12), limit: -75 },
];
