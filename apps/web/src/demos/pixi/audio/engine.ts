import { createEngine } from "@audiorective/core";
import { LiveAnalyzer } from "@audiorective/analysis/live";
import { Voice } from "./Voice";

export const VOICE_COUNT = 8;

/** Pure audio. No renderer references anywhere in this file. */
export const engine = createEngine((ctx) => {
  const master = new GainNode(ctx, { gain: 0.9 });
  const voices = Array.from({ length: VOICE_COUNT }, () => {
    const v = new Voice(ctx);
    v.output.connect(master);
    return v;
  });
  // LiveAnalyzer is a pass-through tap between the voices and the speakers;
  // the Pixi layer polls it each frame.
  const analyser = new LiveAnalyzer(ctx, { fftSize: 256, smoothingTimeConstant: 0.82 });
  master.connect(analyser.input);
  analyser.output.connect(ctx.destination);
  return { voices, analyser };
});
