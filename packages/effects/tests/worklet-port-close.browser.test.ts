/** A disposed processor must not keep its AudioWorkletNode alive: the port listener is cleared and the port closed. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { Compressor, Ducker, Limiter } from "../src";
import { DynamicsCore } from "../src/dynamics/DynamicsCore";

/** Replaces the `AudioWorkletNode` constructor with a subclass that records every node, and spies on each node's port. */
function captureNodes() {
  const created: { node: AudioWorkletNode; close: ReturnType<typeof vi.spyOn>; posted: unknown[] }[] = [];
  const Original = AudioWorkletNode;
  vi.stubGlobal(
    "AudioWorkletNode",
    class extends Original {
      constructor(...args: ConstructorParameters<typeof AudioWorkletNode>) {
        super(...args);
        const posted: unknown[] = [];
        const post = this.port.postMessage.bind(this.port) as (message: unknown) => void;
        vi.spyOn(this.port, "postMessage").mockImplementation((message: unknown) => {
          posted.push(message);
          post(message);
        });
        created.push({ node: this, close: vi.spyOn(this.port, "close"), posted });
      }
    },
  );
  return created;
}

afterEach(() => vi.unstubAllGlobals());

const dynamics = { threshold: -24, ratio: 4, knee: 0, attack: 0.001, release: 0.05, makeup: 0, lookahead: 0 };
const cases: [string, (ctx: BaseAudioContext) => { ready: Promise<void>; dispose(): void }, unknown][] = [
  ["DynamicsCore", (ctx) => new DynamicsCore(ctx, dynamics), { dispose: true }],
  ["Compressor", (ctx) => new Compressor(ctx), { dispose: true }],
  ["Limiter", (ctx) => new Limiter(ctx), { dispose: true }],
  ["Ducker", (ctx) => new Ducker(ctx), { dispose: true }],
];

describe.each(cases)("%s worklet port", (_name, make, disposeMessage) => {
  it("dispose() posts the dispose message, clears onmessage and closes the port", async () => {
    const created = captureNodes();
    const processor = make(new OfflineAudioContext(2, 44100, 44100));
    await processor.ready;
    expect(created).toHaveLength(1);
    const { node, close, posted } = created[0]!;
    expect(node.port.onmessage).not.toBeNull();
    processor.dispose();
    expect(posted).toContainEqual(disposeMessage);
    expect(node.port.onmessage).toBeNull();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("dispose() before the worklet loads builds no node, so no port is left open", async () => {
    const created = captureNodes();
    const processor = make(new OfflineAudioContext(2, 44100, 44100));
    processor.dispose();
    await processor.ready;
    expect(created).toHaveLength(0);
  });
});
