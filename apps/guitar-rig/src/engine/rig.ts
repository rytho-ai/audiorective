import { cell, defineGraph as defineRootGraph, type AudioProcessor, type Cell, type GraphHandle } from "@audiorective/core";
import { EffectChain } from "@audiorective/effects";
import { LivePitch } from "@audiorective/analysis/live";
import { Amp } from "./Amp";
import { Cab } from "./Cab";
import { InputStage } from "./InputStage";
import { LiveInput } from "./LiveInput";
import { TestGuitar } from "./TestGuitar";
import { loadRigWorklets } from "./worklets";

export type Source = "test" | "live";

export interface Rig {
  test: TestGuitar;
  live: LiveInput | null;
  stage: InputStage;
  /** The pedal slot: an EffectChain the board adds the pedals to (an empty one is a pass-through). */
  pedals: EffectChain;
  amp: Amp;
  cab: Cab;
  source: Cell<Source>;
  /** Taps the dry input (the selected source, before gain, gate and pedals); null in offline renders. */
  tuner: LivePitch | null;
}

export interface RigOptions {
  /** False for offline renders: no microphone processor and no tuner. Default true. */
  live?: boolean;
}

/** Builds the processors. Call `loadRigWorklets(context)` first (an await), because the gate is a worklet. */
export function buildRig(context: BaseAudioContext, options: RigOptions = {}): Rig {
  return {
    test: new TestGuitar(context),
    live: options.live === false ? null : new LiveInput(context),
    stage: new InputStage(context),
    pedals: new EffectChain(context, []),
    amp: new Amp(context),
    cab: new Cab(context),
    source: cell<Source>("test"),
    // a guitar's low E is 82 Hz; minHz 70 keeps the analysis window at 32 ms (drop D is 73 Hz)
    tuner: options.live === false ? null : new LivePitch(context, { minHz: 70, hold: 1.2 }),
  };
}

export type DefineGraph = (fn: () => ReturnType<Parameters<typeof defineRootGraph>[0]>, opts?: { fade?: number }) => GraphHandle;

/** The signal path, as one edge list, so the same wiring runs live (engine root graph) and offline (standalone graph). */
export function wireRig(rig: Rig, destination: AudioNode, defineGraph: DefineGraph, feed?: AudioNode | AudioProcessor): GraphHandle {
  return defineGraph(
    () => [
      feed && [feed, rig.stage],
      !feed && rig.source.value === "test" && [rig.test, rig.stage],
      !feed && rig.source.value === "live" && rig.live && [rig.live, rig.stage],
      // the tuner listens to the dry source: a dead-end tap beside the stage
      !feed && rig.tuner && rig.source.value === "test" && [rig.test, rig.tuner],
      !feed && rig.tuner && rig.source.value === "live" && rig.live && [rig.live, rig.tuner],
      [rig.stage, rig.pedals],
      [rig.pedals, rig.amp],
      [rig.amp, rig.cab],
      [rig.cab, destination],
    ],
    { fade: 0.03 },
  );
}

export { loadRigWorklets };
