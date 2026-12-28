// A filter and a place in every voice, both moved by an envelope, and a filter of four stages, a channel and a compressor over the whole.
import { VoiceMix } from "@audiorective/core";
import { ChannelModule, DynamicsCompressorModule, FilterModule, VoiceFilterModule, VoicePanModule } from "@audiorective/effects/modules";
import { Env } from "@audiorective/synth";
import { definePlugin } from "../../src/index";
import { Osc } from "./beep";

export default definePlugin({
  kind: "instrument",
  id: "com.example.filtered",
  name: "Filtered",
  voices: 3,
  modules: {
    env: Env,
    osc: Osc,
    voice: VoiceFilterModule,
    place: VoicePanModule,
    mixL: VoiceMix,
    mixR: VoiceMix,
    tone: FilterModule,
    channel: ChannelModule,
    squash: DynamicsCompressorModule,
  },
  settings: {
    place: { pan: -0.6 },
    channel: { gain: 0.8, pan: 0.3 },
    osc: { wave: "saw", bright: 8000 },
    voice: { frequency: 300, Q: 12 },
    tone: { type: "highshelf", frequency: 3000, gain: 9, rolloff: "-48" },
  },
  cables: ({ keys, env, osc, voice, place, mixL, mixR, tone, channel, squash, out }) => [
    [keys.gate, env.gate],
    [keys.pitch, osc.pitch],
    [keys.velocity, osc.velocity],
    [env.env, osc.amp],
    [osc.out, voice.in],
    [env.env, voice.octaves],
    [voice.out, place.in],
    [env.env, place.pan],
    [place.left, mixL.in],
    [place.right, mixR.in],
    [mixL.left, tone.left],
    [mixR.right, tone.right],
    [tone, channel],
    [channel, squash],
    [squash, out],
  ],
  params: { cutoff: "voice.frequency", resonance: "voice.Q", tone: "tone.gain", slope: "tone.rolloff", pan: "channel.pan" },
});
