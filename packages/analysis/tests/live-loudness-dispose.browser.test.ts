/** A disposed meter must not keep its AudioWorkletNode alive: the port listener is cleared and the port closed. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveLoudness } from "../src/live";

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

describe("LiveLoudness worklet port", () => {
  it("dispose() posts the dispose message, clears onmessage and closes the port", async () => {
    const created = captureNodes();
    const meter = new LiveLoudness(new OfflineAudioContext(2, 48_000, 48_000));
    await meter.ready;
    expect(created).toHaveLength(1);
    const { node, close, posted } = created[0]!;
    expect(node.port.onmessage).not.toBeNull();
    meter.dispose();
    expect(posted).toContainEqual({ type: "dispose" });
    expect(node.port.onmessage).toBeNull();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("dispose() before the worklet loads builds no node, so no port is left open", async () => {
    const created = captureNodes();
    const meter = new LiveLoudness(new OfflineAudioContext(2, 48_000, 48_000));
    meter.dispose();
    await meter.ready;
    expect(created).toHaveLength(0);
  });
});
