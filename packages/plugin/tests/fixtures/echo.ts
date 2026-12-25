// Beep's oscillator through a stereo chain whose memory depends on the sample rate, with a table that starts out filled.
import { VoiceMix } from "@audiorective/core";
import { DistortionModule, FeedbackDelayModule } from "@audiorective/effects/modules";
import { Env } from "@audiorective/synth";
import { definePlugin } from "../../src/index";
import { Osc } from "./beep";

export default definePlugin({
  kind: "instrument",
  id: "com.example.echo",
  name: "Echo",
  voices: 4,
  modules: { env: Env, osc: Osc, mix: VoiceMix, drive: DistortionModule, echo: FeedbackDelayModule },
  settings: {
    osc: { wave: "table" },
    mix: { spread: 1, level: 0.5 },
    drive: { distortion: 0.27 },
    echo: { delayTime: 0.0731, feedback: 0.6, tone: 5000, wet: 0.4 },
  },
  cables: ({ keys, env, osc, mix, drive, echo, out }) => [
    [keys.gate, env.gate],
    [keys.pitch, osc.pitch],
    [keys.velocity, osc.velocity],
    [env.env, osc.amp],
    [osc.out, mix.in],
    [mix, drive],
    [drive, echo],
    [echo, out],
  ],
  params: { drive: "drive.distortion", time: "echo.delayTime" },
  data: { shape: { table: "osc.shape", start: Float32Array.from({ length: 256 }, (_, i) => (i < 90 ? 0.8 : -0.4)) } },
  saved: { drawn: [1, 2], name: "兔" },
});
