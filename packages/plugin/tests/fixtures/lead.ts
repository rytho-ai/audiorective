// A lead as a keyboard player wants it: one voice, both wheels, a glide on request.
import { VoiceMix } from "@audiorective/core";
import { Env } from "@audiorective/synth";
import { definePlugin } from "../../src/index";
import { Osc } from "./beep";

export const makeLead = (glide: number) =>
  definePlugin({
    kind: "instrument",
    id: "com.example.lead",
    name: "Lead",
    voices: 3,
    modules: { env: Env, osc: Osc, mix: VoiceMix },
    settings: { keys: { voices: 1, glide, bend: 2 }, env: { attack: 0.003, release: 0.2 }, osc: { wave: "sine", bright: 8000 } },
    cables: ({ keys, env, osc, mix, out }) => [
      [keys.pitch, osc.pitch],
      [keys.bend, osc.pitch],
      [keys.gate, env.gate],
      [keys.velocity, osc.velocity],
      [keys.mod, osc.velocity],
      [env.env, osc.amp],
      [osc.out, mix.in],
      [mix, out],
    ],
    params: { glide: "keys.glide", range: { param: "keys.bend", label: "Bend range" }, voices: "keys.voices" },
  });
export default makeLead(0);
