// Mochi: a jelly rabbit that eats sounds and sings them back in grains.
import { VoiceMix } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";
import { Env } from "@audiorective/synth";
import { GrainCloud } from "./grain";
import { Space } from "./space";

export default definePlugin({
  kind: "instrument",
  id: "ai.rytho.audiorective.mochi",
  name: "Mochi",
  vendor: "Rytho",
  description: "A jelly rabbit that eats sounds and sings them back in grains",
  voices: 8,
  modules: { env: Env, grains: GrainCloud, sumL: VoiceMix, sumR: VoiceMix, space: Space },
  settings: { env: { attack: 0.00435, decay: 0.5, sustain: 0.85, release: 0.42 } },
  cables: ({ keys, env, grains, sumL, sumR, space, out }) => [
    [keys.pitch, grains.pitch],
    [keys.bend, grains.pitch],
    [keys.gate, grains.gate],
    [keys.gate, env.gate],
    [env.env, grains.amp],
    [keys.velocity, grains.velocity],
    [grains.left, sumL.in],
    [grains.right, sumR.in],
    [sumL.left, space.left],
    [sumR.left, space.right],
    [space.outLeft, out.left],
    [space.outRight, out.right],
  ],
  params: {
    sound: "grains.sound",
    position: "grains.position",
    spray: "grains.spray",
    size: "grains.size",
    density: "grains.density",
    tune: "grains.tune",
    sparkle: "grains.sparkle",
    spread: { param: "grains.spread", label: "Width" },
    attack: "env.attack",
    release: "env.release",
    space: "space.space",
    volume: "space.volume",
  },
  data: { own: { table: "grains.own", length: "grains.ownLength" } },
  window: { page: "../index.html", width: 860, height: 600 },
  au: { manufacturer: "Ryto", subtype: "Moch" },
});
