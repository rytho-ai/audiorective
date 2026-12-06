/** `probeWidth` builds a throwaway AudioWorkletNode; it must leave neither a port listener nor an open port behind. */
import { afterEach, expect, it, vi } from "vitest";
import { probeWidth } from "../src/internal/width-probe";

afterEach(() => vi.unstubAllGlobals());

it("clears the probe's onmessage and closes its port when the probe settles", async () => {
  const created: { node: AudioWorkletNode; close: ReturnType<typeof vi.spyOn> }[] = [];
  const Original = AudioWorkletNode;
  vi.stubGlobal(
    "AudioWorkletNode",
    class extends Original {
      constructor(...args: ConstructorParameters<typeof AudioWorkletNode>) {
        super(...args);
        created.push({ node: this, close: vi.spyOn(this.port, "close") });
      }
    },
  );
  const context = new AudioContext();
  try {
    const source = new ConstantSourceNode(context);
    source.start();
    const width = await probeWidth(context, source);
    expect(width === undefined || width === 1 || width === 2).toBe(true);
    expect(created).toHaveLength(1);
    expect(created[0]!.node.port.onmessage).toBeNull();
    expect(created[0]!.close).toHaveBeenCalledTimes(1);
  } finally {
    await context.close();
  }
});
