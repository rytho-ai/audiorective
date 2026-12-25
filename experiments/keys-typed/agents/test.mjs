import assert from "node:assert";
import { start, play } from "./api.mjs";
// play(settings, events) -> what each voice gives at every sample. Events: [sample, "on"|"off"|"pedal"|"sostenuto"|"all", key or down, velocity]
const at = (r, v, i) => [Math.round(r.pitch[v][i] * 12 + 60), r.gate[v][i]];
let r = play(
  { voices: 2 },
  [
    [10, "on", 60, 0.5],
    [1000, "on", 64, 1],
    [2000, "off", 60],
    [3000, "on", 67, 1],
  ],
  4000,
);
assert.deepEqual(
  [at(r, 0, 500), at(r, 1, 1500), at(r, 0, 2500), at(r, 0, 3500)],
  [
    [60, 1],
    [64, 1],
    [60, 0],
    [67, 1],
  ],
);
r = play(
  { voices: 1 },
  [
    [10, "on", 60, 0.5],
    [1000, "on", 64, 1],
    [2000, "off", 64],
  ],
  3000,
);
assert.deepEqual(
  [at(r, 0, 1100), at(r, 0, 1300), at(r, 0, 2500)],
  [
    [60, 0],
    [64, 1],
    [60, 1],
  ],
);
r = play(
  { voices: 2 },
  [
    [10, "pedal", 1],
    [20, "on", 60, 1],
    [500, "off", 60],
    [2000, "pedal", 0],
  ],
  3000,
);
assert.deepEqual(
  [at(r, 0, 1500), at(r, 0, 2500)],
  [
    [60, 1],
    [60, 0],
  ],
);
r = play(
  { voices: 2 },
  [
    [20, "on", 60, 1],
    [500, "all"],
  ],
  1000,
);
assert.deepEqual(at(r, 0, 900), [60, 0]);
console.log("ok");
