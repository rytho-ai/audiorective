import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cdp } from "vitest/browser";
import { AudioProcessor, defineModule, dsp, jack, param, registerWorklet, type ModuleType } from "../src";

// A removed worklet module must let go of its processor: the browser keeps an AudioWorkletNode (and calls its process() every render
// quantum) for as long as the processor returns true, whatever the page does with the node. The DevTools WebAudio domain reports each
// node's creation and destruction, which is the only place a leak of the native node can be seen.

type Node = { nodeId: string; nodeType: string };
const live = new Map<string, string>();
const session = cdp();
let on = false;

async function collect(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await session.send("HeapProfiler.collectGarbage");
    await new Promise((r) => setTimeout(r, 150));
  }
}
const workletNodes = () => [...live.values()].filter((t) => t === "AudioWorklet").length;

beforeAll(async () => {
  // `send` creates the server-side session; listeners registered before it exists race to create it and lose each other
  await session.send("HeapProfiler.enable");
  session.on("WebAudio.audioNodeCreated", (e: { node: Node }) => void live.set(e.node.nodeId, e.node.nodeType));
  session.on("WebAudio.audioNodeWillBeDestroyed", (e: { nodeId: string }) => void live.delete(e.nodeId));
  await new Promise((r) => setTimeout(r, 200));
  await session.send("WebAudio.enable");
  on = true;
});
afterAll(async () => {
  if (on) await session.send("WebAudio.disable");
});

const Mono = defineModule({
  type: "leak-mono",
  title: "Leak mono",
  params: { gain: param.number({ default: 1, min: 0, max: 2 }) },
  jacks: { in: jack.audioIn(), out: jack.audioOut() },
  dsp: dsp({
    sample({ inputs, outputs, params }) {
      outputs.out = inputs.in * params.gain;
    },
  }),
});

/** Live worklet nodes left after `n` cycles of making a thing and disposing it, counted after the garbage collector has run. */
async function leftAfter(ctx: AudioContext, n: number, make: () => { dispose(): void }): Promise<number> {
  await collect();
  const before = workletNodes();
  const once = async () => {
    const m = make();
    await new Promise((r) => setTimeout(r, 20));
    m.dispose();
  };
  for (let i = 0; i < n; i++) await once();
  await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 300));
  await collect();
  return workletNodes() - before;
}

async function cycles(ctx: AudioContext, Type: ModuleType<any, any>, voices: number, n: number): Promise<number> {
  await Type.load(ctx);
  return leftAfter(ctx, n, () => new Type(ctx, { voices }));
}

// A processor made by the `worklet()` build helper; its worklet follows the convention every library worklet follows: `{ dispose: true }` ends it.
const HELPER_SRC = `class LeakHelper extends AudioWorkletProcessor {
  constructor() { super(); this.alive = true; this.port.onmessage = (e) => { if (e.data && e.data.dispose) this.alive = false; }; }
  process() { return this.alive; }
}
registerProcessor("leak-helper", LeakHelper);`;

class Helper extends AudioProcessor {
  constructor(ctx: BaseAudioContext) {
    super(ctx, ({ worklet }) => {
      worklet("leak-helper", { numberOfInputs: 0, numberOfOutputs: 1 });
      return { params: {} };
    });
  }
  get output(): AudioNode | undefined {
    return undefined;
  }
}

describe("a disposed worklet module is released by the browser", () => {
  it("a mono dsp module leaves no worklet node behind after 12 add/remove cycles", async () => {
    const ctx = new AudioContext();
    expect(await cycles(ctx, Mono, 1, 12)).toBe(0);
    await ctx.close();
  });

  it("a voice dsp module leaves no worklet node behind", async () => {
    const ctx = new AudioContext();
    expect(await cycles(ctx, Mono, 4, 12)).toBe(0);
    await ctx.close();
  });

  it("a processor that makes its worklet with the worklet() helper leaves none behind", async () => {
    const ctx = new AudioContext();
    await registerWorklet(ctx, "leak-helper", HELPER_SRC);
    expect(await leftAfter(ctx, 12, () => new Helper(ctx))).toBe(0);
    await ctx.close();
  });
});
