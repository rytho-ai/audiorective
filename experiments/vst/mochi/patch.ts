// Mochi: keys -> grains -> room. The browser and the plugin are both made from this list.
import { Env } from "@audiorective/synth";
import { GrainCloud } from "./grain";
import { Space } from "./space";

export const patch = {
  name: "Mochi",
  id: "ai.rytho.audiorective.mochi",
  about: "A jelly rabbit that eats sounds and sings them back in grains",
  voices: 8,
  modules: { env: Env, grains: GrainCloud, space: Space },
  mixes: { sumL: { level: 1 }, sumR: { level: 1 } } as Record<string, { level: number }>,
  set: { env: { attack: 0.06, decay: 0.5, sustain: 0.85, release: 0.7 } } as Record<string, Record<string, number | boolean | string>>,
  cables: [
    ["keys.pitch", "grains.pitch"],
    ["keys.gate", "grains.gate"],
    ["keys.gate", "env.gate"],
    ["env.env", "grains.amp"],
    ["keys.velocity", "grains.velocity"],
    ["grains.left", "sumL.in"],
    ["grains.right", "sumR.in"],
    ["sumL.left", "space.left"],
    ["sumR.left", "space.right"],
  ] as [string, string][],
  outs: ["space.outLeft", "space.outRight"] as [string, string],
  /** The table a musician can fill, and the param that says how much of it is used. */
  own: { table: "grains.own", length: "grains.ownLength" },
  knobs: [
    "grains.sound",
    "grains.position",
    "grains.spray",
    "grains.size",
    "grains.density",
    "grains.tune",
    "grains.sparkle",
    "grains.spread",
    "env.attack",
    "env.release",
    "space.space",
    "space.volume",
  ],
};
export { build } from "../src/build";
