// A filter in every voice, opened by an envelope, and one of four stages over the whole.
import { VoiceMix } from "@audiorective/core";
import { FilterModule, VoiceFilterModule } from "@audiorective/effects/modules";
import { Env } from "@audiorective/synth";
import { definePlugin } from "../../src/index";
import { Osc } from "./beep";

export default definePlugin({
  kind: "instrument",
  id: "com.example.filtered",
  name: "Filtered",
  voices: 3,
  modules: { env: Env, osc: Osc, voice: VoiceFilterModule, mix: VoiceMix, tone: FilterModule },
  settings: {
    osc: { wave: "saw", bright: 8000 },
    voice: { frequency: 300, Q: 12 },
    tone: { type: "highshelf", frequency: 3000, gain: 9, rolloff: "-48" },
  },
  cables: ({ keys, env, osc, voice, mix, tone, out }) => [
    [keys.gate, env.gate],
    [keys.pitch, osc.pitch],
    [keys.velocity, osc.velocity],
    [env.env, osc.amp],
    [osc.out, voice.in],
    [env.env, voice.octaves],
    [voice.out, mix.in],
    [mix, tone],
    [tone, out],
  ],
  params: { cutoff: "voice.frequency", resonance: "voice.Q", tone: "tone.gain", slope: "tone.rolloff" },
});
