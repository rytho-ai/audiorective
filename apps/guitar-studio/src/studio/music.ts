import { setups } from "./string-model.js";
export const pickups = Object.values(setups).map((s) => s.pickup);
export const chords: Record<string, number[]> = {
  Em: [0, 2, 2, 0, 0, 0],
  C: [-1, 3, 2, 0, 1, 0],
  G: [3, 2, 0, 0, 0, 3],
  D: [-1, -1, 0, 2, 3, 2],
  Am: [-1, 0, 2, 2, 1, 0],
};
// Em9, Cmaj7, G6, Dadd9. Each pair is one eighth note.
export const riff = [
  [
    [0, 0],
    [3, 4],
    [2, 5],
    [4, 3],
    [5, 2],
    [3, 4],
    [4, 0],
    [1, 2],
  ],
  [
    [1, 3],
    [3, 0],
    [4, 0],
    [5, 3],
    [4, 5],
    [3, 0],
    [5, 0],
    [4, 3],
  ],
  [
    [0, 3],
    [2, 0],
    [3, 4],
    [4, 3],
    [5, 0],
    [4, 3],
    [3, 0],
    [0, 2],
  ],
  [
    [2, 0],
    [3, 2],
    [4, 3],
    [5, 5],
    [4, 3],
    [5, 2],
    [5, 0],
    [4, 3],
  ],
].flat();
export const params: Record<string, string[]> = {
  overdrive: ["drive", "tone", "level"],
  distortion: ["gain", "filter", "volume"],
  chorus: ["rate", "depth", "mix"],
  phaser: ["speed", "feedback", "mix"],
  delay: ["time", "feedback", "mix"],
  reverb: ["decay", "tone", "mix"],
};
export const values: Record<string, number> = {
  voicing: 0.5,
  pickup: setups.clean.pickup,
  pluck: 0.42,
  damping: 0.34,
  mute: 0,
  micX: 0.69,
  angle: 0.64,
  distance: 0.26,
  mode: 0,
  "amp:gain": 0.4,
  "amp:bass": 0.53,
  "amp:middle": 0.5,
  "amp:treble": 0.6,
  "amp:presence": 0.52,
  "amp:master": 0.58,
};
const settings = [
  [0.31, 0.57, 0.45],
  [0.44, 0.46, 0.43],
  [0.24, 0.4, 0.28],
  [0.27, 0.45, 0.38],
  [0.34, 0.33, 0.24],
  [0.45, 0.6, 0.25],
];
Object.entries(params).forEach(([id, names], i) => names.forEach((name, k) => (values[id + ":" + name] = settings[i][k])));
export const tones = ["Clean", "Crunch", "High Gain"];
