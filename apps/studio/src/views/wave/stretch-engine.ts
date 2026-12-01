import { cell, readonlyCell } from "@audiorective/core";
import type { TimeStretch } from "@audiorective/effects/time-stretch";

/**
 * The session's pitch-preserving stretch engine (Rubber Band 3.3 ABI wasm the person supplies). The library ships the
 * wrapper, not the binary. Shared by the wave tab and the arrangement's Alt-stretch; without it both fall back to the
 * app-side WSOLA, which is approximate and cannot honour warp markers.
 */
const source = cell<{ name: string; processor: TimeStretch } | undefined>(undefined);
let generation = 0;

export const stretchEngine = {
  active: readonlyCell(source),
  async load(file: File): Promise<void> {
    const mine = ++generation;
    const { TimeStretch } = await import("@audiorective/effects/time-stretch");
    const url = URL.createObjectURL(file);
    let processor: TimeStretch;
    try {
      processor = await TimeStretch.load({ wasmUrl: url });
    } finally {
      URL.revokeObjectURL(url);
    }
    if (mine !== generation) return processor.dispose();
    const previous = source.value;
    source.value = { name: file.name, processor };
    previous?.processor.dispose();
  },
};
