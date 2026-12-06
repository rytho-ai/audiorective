import type { AudioProcessor } from "./AudioProcessor";

/** The part of an engine a processor needs to leave it on dispose. */
export interface ProcessorHolder {
  unregister(processor: AudioProcessor): unknown;
}

const held = new WeakMap<AudioProcessor, Set<ProcessorHolder>>();

// Keyed weakly by processor, so a disposed processor is not kept alive by this table.
export const _holders = {
  add(processor: AudioProcessor, holder: ProcessorHolder): void {
    let set = held.get(processor);
    if (!set) held.set(processor, (set = new Set()));
    set.add(holder);
  },
  remove(processor: AudioProcessor, holder: ProcessorHolder): void {
    const set = held.get(processor);
    if (!set) return;
    set.delete(holder);
    if (set.size === 0) held.delete(processor);
  },
  /** Leaves every holder that registered `processor`. */
  releaseAll(processor: AudioProcessor): void {
    const set = held.get(processor);
    if (!set) return;
    held.delete(processor);
    for (const holder of [...set]) holder.unregister(processor);
  },
};
