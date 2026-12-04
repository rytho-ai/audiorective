import { createEngine } from "@audiorective/core";
import { LiveAnalyzer } from "@audiorective/analysis/live";
import { DroneSynth } from "./DroneSynth";

/** Pure audio. No renderer references anywhere in this file. */
export const engine = createEngine((ctx) => {
  const synth = new DroneSynth(ctx);
  // LiveAnalyzer is a pass-through tap. Wire it between the
  // synth and the speakers; the Pixi layer polls it each frame.
  const analyser = new LiveAnalyzer(ctx, { fftSize: 256, smoothingTimeConstant: 0.82 });
  synth.output.connect(analyser.input);
  analyser.output.connect(ctx.destination);
  return { synth, analyser };
});
