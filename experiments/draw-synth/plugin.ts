// Draw Synth as a plugin: the sound of apps/draw-synth, played by the DAW's notes instead of its own 16 steps, without its two drums.
import { VoiceMix, defineModule, dsp, jack, param } from "@audiorective/core";
import { DistortionModule, FeedbackDelayModule } from "@audiorective/effects/modules";
import { definePlugin } from "@audiorective/plugin";
import { Env, Vca } from "@audiorective/synth";
import { START_PRESET } from "../../apps/draw-synth/src/engine/drawing";
import { DrawnVco } from "../../apps/draw-synth/src/engine/voice";
import { PRESETS, smoothAll, toTable } from "../../apps/draw-synth/src/engine/wave";

/** The level at the very end, after the echo. */
export const Volume = defineModule({
  type: "volume",
  title: "Volume",
  params: { volume: param.number({ label: "Volume", default: 0.66, min: 0, max: 1 }) },
  jacks: { left: jack.audioIn(), right: jack.audioIn(), outLeft: jack.audioOut(), outRight: jack.audioOut() },
  dsp: dsp({
    sample({ inputs, outputs, params }) {
      outputs.outLeft = inputs.left * params.volume;
      outputs.outRight = inputs.right * params.volume;
    },
  }),
});

/** What the window keeps with the project: the cycle as it was drawn, since the played wave is already smoothed. `drawn` null: the preset, untouched. */
export type Kept = { drawn: number[] | null; preset: number; edited: boolean; smooth: number };
const kept: Kept = { drawn: null, preset: START_PRESET, edited: false, smooth: 0.25 };

export default definePlugin({
  kind: "instrument",
  id: "ai.rytho.audiorective.draw-synth",
  name: "Draw Synth",
  vendor: "Rytho",
  description: "Draw one cycle of a wave and play it",
  voices: 12,
  modules: { env: Env, vco: DrawnVco, vca: Vca, touch: Vca, mix: VoiceMix, drive: DistortionModule, echo: FeedbackDelayModule, level: Volume },
  settings: {
    env: { attack: 0.003, decay: 0.5, sustain: 0, release: 0.5 },
    vca: { level: 0, cv: 1 },
    touch: { level: 0, cv: 1 },
    mix: { level: 0.7 }, // twice the 0.35 of the app, whose two mix cables add up in the one input of its drive
    drive: { distortion: 0.27 },
    echo: { delayTime: 0.19, feedback: 0.3, tone: 5000, wet: 0.2 },
  },
  cables: ({ keys, env, vco, vca, touch, mix, drive, echo, level, out }) => [
    [keys.pitch, vco.pitch],
    [keys.bend, vco.pitch],
    [keys.gate, env.gate],
    [vco.out, vca.in],
    [env.env, vca.cv],
    [vca.out, touch.in],
    [keys.velocity, touch.cv],
    [touch.out, mix.in],
    [mix, drive],
    [drive, echo],
    [echo, level],
    [level, out],
  ],
  params: {
    morph: { param: "vco.morph", label: "Morph" },
    fmDepth: { param: "vco.index", label: "FM depth" },
    fmRatio: { param: "vco.ratio", label: "FM ratio" },
    attack: "env.attack",
    decay: "env.decay",
    sustain: "env.sustain",
    release: "env.release",
    drive: { param: "drive.distortion", label: "Warp" },
    echo: { param: "echo.wet", label: "Echo" },
    echoTime: { param: "echo.delayTime", label: "Echo time" },
    echoFeedback: { param: "echo.feedback", label: "Echo feedback" },
    volume: "level.volume",
    glide: "keys.glide",
    voices: "keys.voices",
  },
  data: { wave: { table: "vco.wave", start: toTable(smoothAll(PRESETS[START_PRESET]!.make(), kept.smooth)) } },
  saved: kept,
  window: { page: "ui/index.html", width: 576, height: 751 },
  au: { manufacturer: "Ryto", subtype: "Draw" },
});
