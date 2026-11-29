import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebClapHost } from "../src/webclap";

// The message port is faked: the real worklet is exercised by the daw package's plug-in tests.
const info = (id: number, value: number) => ({ id, name: `p${id}`, min: 0, max: 1, defaultValue: 0, value, text: "" });

class FakeGain {
  gain = { value: 1 };
  connect() {}
  disconnect() {}
}
class FakeAudioParam {}
class FakePort {
  sent: { type: string; [key: string]: unknown }[] = [];
  onmessage?: (event: { data: unknown }) => void;
  postMessage(message: { type: string }) {
    this.sent.push(message);
    if (message.type === "load")
      queueMicrotask(() =>
        this.onmessage?.({
          data: {
            type: "loaded",
            descriptor: { id: "x", name: "x", vendor: "", version: "", features: [] },
            params: [info(7, 0.25), info(9, 0.5)],
            hasGui: false,
            audioInputs: [],
            audioOutputs: [],
          },
        }),
      );
  }
  close() {}
}
class FakeNode {
  port = new FakePort();
  connect() {}
  disconnect() {}
}

describe("WebClapHost timed parameter values", () => {
  beforeEach(() => {
    vi.stubGlobal("GainNode", FakeGain);
    vi.stubGlobal("AudioParam", FakeAudioParam);
    vi.stubGlobal("AudioWorkletNode", FakeNode);
    vi.stubGlobal("fetch", async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const load = async () => {
    const context = {
      sampleRate: 48000,
      currentTime: 3,
      state: "running",
      destination: {},
      audioWorklet: { addModule: async () => {} },
    } as unknown as AudioContext;
    const host = await WebClapHost.load(context, { url: "http://localhost/bundle.wclap", workletUrl: "http://localhost/w.js" });
    const port = host.node.port as unknown as FakePort;
    port.sent.length = 0;
    return { host, port };
  };

  it("scheduleParam posts one timed value for the parameter and leaves its Param alone", async () => {
    const { host, port } = await load();
    host.scheduleParam(7, 0.5, 4.25);
    expect(port.sent).toEqual([{ type: "scheduleParams", id: expect.any(Number), param: 7, times: [4.25], values: [0.5] }]);
    expect(host.params["7"].value).toBe(0.25);
  });

  it("scheduleParams posts a run in one message, and the id may be the decimal string", async () => {
    const { host, port } = await load();
    host.scheduleParams("9", [
      { when: 1, value: 0 },
      { when: 1.01, value: 0.1 },
      { when: 1.01, value: 0.2 },
    ]);
    expect(port.sent).toEqual([{ type: "scheduleParams", id: expect.any(Number), param: 9, times: [1, 1.01, 1.01], values: [0, 0.1, 0.2] }]);
  });

  it("rejects an unknown id, a value outside the range, a bad time and times out of order, and posts nothing", async () => {
    const { host, port } = await load();
    const message = "WebCLAP parameter schedule needs a known id, finite values from its min to max and non-negative times in order.";
    expect(() => host.scheduleParam(99, 0.5, 1)).toThrow(message);
    expect(() => host.scheduleParam(7, 1.5, 1)).toThrow(RangeError);
    expect(() => host.scheduleParam(7, Number.NaN, 1)).toThrow(RangeError);
    expect(() => host.scheduleParam(7, 0.5, -1)).toThrow(RangeError);
    expect(() => host.scheduleParam(7, 0.5, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() =>
      host.scheduleParams(7, [
        { when: 2, value: 0 },
        { when: 1, value: 0 },
      ]),
    ).toThrow(RangeError);
    expect(() => host.scheduleParams(7, [])).toThrow(RangeError);
    expect(port.sent).toEqual([]);
  });

  it("cancel withdraws the whole run, cancelFrom the part from a time on", async () => {
    const { host, port } = await load();
    const run = host.scheduleParams(7, [
      { when: 1, value: 0 },
      { when: 2, value: 1 },
    ]);
    run.cancelFrom(1.5);
    run.cancel();
    const id = (port.sent[0] as { id: number }).id;
    expect(port.sent.slice(1)).toEqual([
      { type: "cancelScheduled", id, from: 1.5 },
      { type: "cancelScheduled", id },
    ]);
    run.cancel();
    expect(port.sent).toHaveLength(3);
  });

  it("the worklet's executed report ends the run; allNotesOff does not", async () => {
    const { host, port } = await load();
    const run = host.scheduleParam(7, 0.5, 4);
    let ended = 0;
    run.onEnded(() => ended++);
    host.allNotesOff();
    expect(ended).toBe(0);
    const id = (port.sent[0] as { id: number }).id;
    port.onmessage?.({ data: { type: "executed", id } });
    expect(ended).toBe(1);
    run.onEnded(() => ended++);
    expect(ended).toBe(2);
  });

  it("a value written after a run is sent even when it equals the value written before the run", async () => {
    const { host, port } = await load();
    host.params["7"].value = 0.75;
    host.scheduleParam(7, 0.1, 4);
    port.sent.length = 0;
    // The plug-in holds 0.1 now: a write of 0.75 must reach it.
    host.params["7"].value = 0.3;
    host.params["7"].value = 0.75;
    expect(port.sent.map((message) => (message as { value?: number }).value)).toEqual([0.3, 0.75]);
  });

  it("throws on a disposed host", async () => {
    const { host } = await load();
    host.dispose();
    expect(() => host.scheduleParam(7, 0.5, 1)).toThrow("WebCLAP parameter schedule needs a live host.");
  });
});
