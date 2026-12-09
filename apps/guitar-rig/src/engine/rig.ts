import { cell, defineGraph as defineRootGraph, type AudioProcessor, type Cell, type GraphHandle } from "@audiorective/core";
import { EffectChain } from "@audiorective/effects";
import { Amp, type AmpOptions } from "./Amp";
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
  /** The pedal slot: an empty EffectChain in P1 (pass-through); P2 adds the seven pedals here. */
  pedals: EffectChain;
  amp: Amp;
  cab: Cab;
  source: Cell<Source>;
}

export interface RigOptions {
  amp?: AmpOptions;
  /** No microphone processor (offline renders). */
  live?: boolean;
}

/** Builds the processors. Call `loadRigWorklets(context)` first (an await), because the gate is a worklet. */
export function buildRig(context: BaseAudioContext, options: RigOptions = {}): Rig {
  return {
    test: new TestGuitar(context),
    live: options.live === false ? null : new LiveInput(context),
    stage: new InputStage(context),
    pedals: new EffectChain(context, []),
    amp: new Amp(context, options.amp),
    cab: new Cab(context),
    source: cell<Source>("test"),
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
      [rig.stage, rig.pedals],
      [rig.pedals, rig.amp],
      [rig.amp, rig.cab],
      [rig.cab, destination],
    ],
    { fade: 0.03 },
  );
}

export { loadRigWorklets };
