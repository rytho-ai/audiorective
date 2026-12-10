import { registerWorklet, type SchedulableParam } from "@audiorective/core";
import type { Disposer } from "../Effect";

export interface WorkletSpec {
  /** Registered processor name. */
  name: string;
  /** Processor source, loaded once per context. */
  source: string;
  /** Options of the `AudioWorkletNode` made when the module is there. */
  options: AudioWorkletNodeOptions;
  /** Params to point at the node's `AudioParam` of the same name once it exists; their current values are written to it. */
  params: Record<string, SchedulableParam>;
  /** Wires the node into the wet arm. */
  connect: (node: AudioWorkletNode) => void;
}

/**
 * Loads a worklet module and then makes, owns, binds and wires the node. Returns the promise an effect passes to `track()`.
 * The build callback of an `Effect` cannot wait for `registerWorklet`, so the arm is built from gain nodes at once, the effect starts `loading`
 * (wet muted, dry share kept) and this finishes the arm. A node that arrives after `dispose()` is never made.
 */
export function loadWorklet(ctx: BaseAudioContext, own: <T extends AudioNode | Disposer>(node: T) => T, spec: WorkletSpec): Promise<void> {
  let gone = false;
  own({
    dispose() {
      gone = true;
    },
  });
  return registerWorklet(ctx, spec.name, spec.source).then(() => {
    if (gone) return;
    const node = own(new AudioWorkletNode(ctx, spec.name, spec.options));
    // TypeScript's AudioParamMap only declares forEach; at runtime it is a ReadonlyMap.
    const nodeParams = node.parameters as unknown as ReadonlyMap<string, AudioParam>;
    for (const [key, param] of Object.entries(spec.params)) param.rebind(nodeParams.get(key)!);
    spec.connect(node);
  });
}
