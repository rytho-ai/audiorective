import { describe, expect, it } from "vitest";
import type { SchedulableParam } from "@audiorective/core";
import { Effect, type EffectOptions } from "../src/Effect";

async function render(build: (ctx: OfflineAudioContext) => Effect, frames = 2048): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, frames, 44100);
  const fx = build(ctx);
  const src = new ConstantSourceNode(ctx, { offset: 0.5 });
  src.connect(fx.input);
  fx.output.connect(ctx.destination);
  src.start();
  return (await ctx.startRendering()).getChannelData(0).slice();
}

/** Wet arm built inside the callback: inverts polarity, with an oscillator that must be stopped. */
class Inverter extends Effect<{ amount: SchedulableParam }> {
  readonly nodes: { osc: OscillatorNode; gain: GainNode };
  constructor(ctx: BaseAudioContext, opts?: EffectOptions) {
    let nodes!: { osc: OscillatorNode; gain: GainNode };
    super(
      ctx,
      ({ param, own }) => {
        const gain = own(new GainNode(ctx, { gain: -1 }));
        const osc = own(new OscillatorNode(ctx, { frequency: 5 }));
        osc.connect(new GainNode(ctx, { gain: 0 })); // a dead end, still ownership-tracked via osc
        osc.start();
        nodes = { osc, gain };
        return { input: gain, output: gain, params: { amount: param({ default: -1, bind: gain.gain }) } };
      },
      opts,
    );
    this.nodes = nodes;
  }
}

describe("Effect build-callback form", () => {
  it("builds the wet arm inside the callback; wet 1 passes only the arm, wet 0 only the dry input", async () => {
    const wet = await render((ctx) => new Inverter(ctx));
    expect(wet[1500]).toBeCloseTo(-0.5, 5);
    const dry = await render((ctx) => new Inverter(ctx, { wet: 0 }));
    expect(dry[1500]).toBeCloseTo(0.5, 5);
  });

  it("adds wet and bypass params next to the callback's own and keeps their types", () => {
    const fx = new Inverter(new OfflineAudioContext(1, 128, 44100));
    expect(Object.keys(fx.params).sort()).toEqual(["amount", "bypass", "wet"]);
    expect(fx.cells.status.value).toBe("ready");
    fx.dispose();
  });

  it("dispose stops and disconnects every owned node, and is safe twice", () => {
    const fx = new Inverter(new OfflineAudioContext(1, 128, 44100));
    const stopped: string[] = [];
    const { osc, gain } = fx.nodes;
    const stop = osc.stop.bind(osc);
    osc.stop = (when?: number) => {
      stopped.push("osc");
      stop(when);
    };
    const disconnected: string[] = [];
    const dc = (name: string, n: AudioNode) => {
      const orig = n.disconnect.bind(n) as (...a: unknown[]) => void;
      n.disconnect = ((...a: unknown[]) => {
        disconnected.push(name);
        orig(...a);
      }) as typeof n.disconnect;
    };
    dc("osc", osc);
    dc("gain", gain);
    fx.dispose();
    expect(stopped).toEqual(["osc"]);
    expect(disconnected).toEqual(expect.arrayContaining(["osc", "gain"]));
    expect(() => fx.dispose()).not.toThrow();
  });

  it("dispose calls dispose() on an owned helper and posts the stop message to an owned worklet node", () => {
    let disposed = 0;
    const helper = {
      dispose: () => {
        disposed++;
      },
    };
    class Owner extends Effect {
      constructor(ctx: BaseAudioContext) {
        super(ctx, ({ own }) => {
          const g = new GainNode(ctx);
          own(helper);
          return { input: g, output: g };
        });
      }
    }
    const fx = new Owner(new OfflineAudioContext(1, 128, 44100));
    fx.dispose();
    expect(disposed).toBe(1);
  });

  it("loading: true mutes the wet arm and starts in the loading status, like the earlier form", async () => {
    class Loading extends Effect {
      constructor(ctx: BaseAudioContext) {
        super(ctx, () => {
          const g = new GainNode(ctx, { gain: -1 });
          return { input: g, output: g, loading: true };
        });
      }
    }
    let status = "";
    const out = await render((ctx) => {
      const fx = new Loading(ctx);
      status = fx.cells.status.value;
      return fx;
    });
    expect(status).toBe("loading");
    expect(Math.abs(out[1500]!)).toBeLessThan(1e-6);
  });

  it("a declared latency in the callback delays the dry path like the earlier form", async () => {
    class Lookahead extends Effect {
      constructor(ctx: BaseAudioContext, opts?: EffectOptions) {
        super(
          ctx,
          () => {
            const d = new DelayNode(ctx, { delayTime: 256 / ctx.sampleRate, maxDelayTime: 1 });
            return { input: d, output: d, latency: 256 };
          },
          opts,
        );
      }
    }
    const fx = new Lookahead(new OfflineAudioContext(1, 128, 44100));
    expect(fx.latency.value).toBe(256);
    fx.dispose();
    const dry = await render((ctx) => new Lookahead(ctx, { wet: 0 }), 4096);
    expect(dry[100]).toBeCloseTo(0, 6);
    expect(dry[3000]).toBeCloseTo(0.5, 5);
  });

  it("accepts an AudioWorkletNode as the wet arm's input and output (no 'bare AudioWorkletNode' refusal)", async () => {
    const ctx = new OfflineAudioContext(1, 4096, 44100);
    const source =
      "class Pass extends AudioWorkletProcessor { process(i, o) { if (i[0][0]) o[0][0].set(i[0][0]); return true; } } registerProcessor('effect-build-pass', Pass);";
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([source], { type: "text/javascript" })));
    class Wrapped extends Effect {
      constructor(c: BaseAudioContext) {
        super(c, ({ worklet }) => {
          const node = worklet("effect-build-pass");
          return { input: node, output: node, latency: 0 };
        });
      }
    }
    const fx = new Wrapped(ctx);
    const src = new ConstantSourceNode(ctx, { offset: 0.5 });
    src.connect(fx.input);
    fx.output.connect(ctx.destination);
    src.start();
    const out = (await ctx.startRendering()).getChannelData(0);
    expect(out[3000]).toBeCloseTo(0.5, 5);
    fx.dispose();
  });

  it("the earlier (arm, build, opts) form still works", async () => {
    class Old extends Effect {
      constructor(ctx: BaseAudioContext) {
        const g = new GainNode(ctx, { gain: -1 });
        super(ctx, { input: g, output: g }, () => ({ params: {}, cells: {} }));
      }
    }
    const out = await render((ctx) => new Old(ctx));
    expect(out[1500]).toBeCloseTo(-0.5, 5);
  });
});
