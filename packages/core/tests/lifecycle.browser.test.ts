import { describe, expect, it, vi } from "vitest";
import { AudioProcessor, registerWorklet } from "../src";

// Two-channel source: channel 0 carries 1, channel 1 carries 3, one per splitter output port.
class TwoPort extends AudioProcessor {
  readonly splitter: ChannelSplitterNode;
  readonly sources: ConstantSourceNode[];
  constructor(ctx: BaseAudioContext) {
    const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
    const splitter = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    const sources = [1, 3].map((offset) => new ConstantSourceNode(ctx, { offset }));
    sources.forEach((s, i) => s.connect(merger, 0, i));
    merger.connect(splitter);
    super(ctx, () => ({}));
    this.splitter = splitter;
    this.sources = sources;
  }
  get output() {
    return this.splitter;
  }
}

async function render(wire: (ctx: OfflineAudioContext, proc: TwoPort, sink: GainNode) => void): Promise<number> {
  const ctx = new OfflineAudioContext(1, 4800, 48000);
  const proc = new TwoPort(ctx);
  const sink = new GainNode(ctx);
  sink.connect(ctx.destination);
  wire(ctx, proc, sink);
  proc.sources.forEach((s) => s.start());
  try {
    return (await ctx.startRendering()).getChannelData(0)[4000];
  } finally {
    proc.dispose();
  }
}

describe("AudioProcessor.disconnect with ports", () => {
  it("removes only the edge on the given output port; the other still carries signal", async () => {
    const both = await render((_c, p, sink) => {
      p.connect(sink, 0, 0);
      p.connect(sink, 1, 0);
    });
    expect(both).toBeCloseTo(4, 5);

    const afterRemovingPort1 = await render((_c, p, sink) => {
      p.connect(sink, 0, 0);
      p.connect(sink, 1, 0);
      p.disconnect(sink, 1);
    });
    expect(afterRemovingPort1).toBeCloseTo(1, 5);

    const afterRemovingPort0 = await render((_c, p, sink) => {
      p.connect(sink, 0, 0);
      p.connect(sink, 1, 0);
      p.disconnect(sink, 0, 0);
    });
    expect(afterRemovingPort0).toBeCloseTo(3, 5);
  });

  it("without ports removes every edge to that destination, as before", async () => {
    const none = await render((_c, p, sink) => {
      p.connect(sink, 0, 0);
      p.connect(sink, 1, 0);
      p.disconnect(sink);
    });
    expect(none).toBeCloseTo(0, 5);
  });

  it("a port that matches no edge removes nothing", async () => {
    const kept = await render((_c, p, sink) => {
      p.connect(sink, 0, 0);
      p.disconnect(sink, 1);
    });
    expect(kept).toBeCloseTo(1, 5);
  });

  it("is port-aware for native worklet wires too", () => {
    const ctx = new AudioContext();
    const p = new TwoPort(ctx);
    const fake = Object.create(AudioWorkletNode.prototype) as AudioWorkletNode;
    p.splitter.connect = vi.fn() as never;
    const disconnected: unknown[][] = [];
    p.splitter.disconnect = ((...args: unknown[]) => void disconnected.push(args)) as never;
    p.connect(fake, 0, 0);
    p.connect(fake, 1, 0);
    p.disconnect(fake, 1);
    expect(disconnected).toEqual([[fake, 1, 0]]);
    p.disconnect(fake);
    expect(disconnected).toEqual([
      [fake, 1, 0],
      [fake, 0, 0],
    ]);
    p.dispose();
    void ctx.close();
  });
});

const WORKLET = `registerProcessor("lifecycle-test", class extends AudioWorkletProcessor {
  constructor(options) { super(); this.port.postMessage(options.processorOptions.hello); }
  process() { return true; }
});`;

class Worklety extends AudioProcessor {
  readonly node: AudioWorkletNode;
  constructor(ctx: BaseAudioContext) {
    let node!: AudioWorkletNode;
    super(ctx, ({ worklet }) => {
      node = worklet("lifecycle-test", { processorOptions: { hello: "options-arrived" } });
      return {};
    });
    this.node = node;
  }
  get output() {
    return this.node;
  }
}

describe("build helper worklet", () => {
  it("creates the node with the options, and dispose() clears onmessage, closes the port and disconnects it", async () => {
    const ctx = new AudioContext();
    await registerWorklet(ctx, "lifecycle-test", WORKLET);
    const proc = new Worklety(ctx);
    const node = proc.node;
    const hello = await new Promise<string>((resolve) => {
      node.port.onmessage = (e) => resolve(e.data);
    });
    expect(hello).toBe("options-arrived");

    const close = vi.spyOn(node.port, "close");
    const disconnect = vi.spyOn(node, "disconnect");
    expect(node.port.onmessage).not.toBeNull();
    proc.dispose();
    expect(node.port.onmessage).toBeNull();
    expect(close).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalled();
    expect(() => proc.dispose()).not.toThrow();
    expect(close).toHaveBeenCalledOnce();
    await ctx.close();
  });

  it("lets the browser's error through when the worklet was not registered first", () => {
    const ctx = new AudioContext();
    expect(() => new Worklety(ctx)).toThrow(/AudioWorkletNode/);
    void ctx.close();
  });
});
