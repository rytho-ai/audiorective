import { afterEach, describe, expect, test } from "vitest";
import { AudioProcessor, registerWorklet, type SchedulableParam } from "@audiorective/core";
import { Effect, type EffectOptions } from "../src";

const CRUSHER_NAME = "crusher";
// Plain JavaScript that runs on the audio thread. `currentFrame` and `sampleRate` are worklet globals.
const CRUSHER_SOURCE = `
class CrusherProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "bits", defaultValue: 8, minValue: 1, maxValue: 16, automationRate: "k-rate" },
      { name: "rate", defaultValue: 11025, minValue: 100, maxValue: 48000, automationRate: "k-rate" },
    ];
  }
  constructor() {
    super();
    this.held = [0, 0];
    this.lastPeriod = -1;
    this.done = false;
    this.port.onmessage = () => { this.done = true; };
  }
  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    const steps = Math.pow(2, parameters.bits[0] - 1);
    const period = sampleRate / parameters.rate[0]; // frames each held sample lasts
    for (let i = 0; i < output[0].length; i++) {
      // The hold position comes from the frame number, not a running counter, so every render starts the same way.
      const slot = Math.floor((currentFrame + i) / period);
      const fresh = slot !== this.lastPeriod;
      this.lastPeriod = slot;
      for (let c = 0; c < output.length; c++) {
        if (fresh) this.held[c] = Math.round((input[c] ? input[c][i] : 0) * steps) / steps;
        output[c][i] = this.held[c];
      }
    }
    return !this.done;
  }
}
registerProcessor("crusher", CrusherProcessor);
`;

type CrusherParams = { bits: SchedulableParam; rate: SchedulableParam };

/** An `AudioWorkletNode` has unknowable latency, so the graph cannot wire it directly: this processor wraps it and declares `latency: 0`. */
class CrusherCore extends AudioProcessor<CrusherParams> {
  readonly ready: Promise<void>;
  private readonly gate = new GainNode(this.context);
  private readonly sink = new GainNode(this.context);
  private node: AudioWorkletNode | null = null;
  private disposed = false;

  constructor(ctx: BaseAudioContext) {
    super(ctx, ({ schedulableParam }) => ({
      params: {
        bits: schedulableParam({ default: 8, min: 1, max: 16 }),
        rate: schedulableParam({ default: 11025, min: 100, max: 48000 }),
      },
      latency: 0,
    }));
    // Registered once per context; a second effect on the same context shares the load.
    this.ready = registerWorklet(ctx, CRUSHER_NAME, CRUSHER_SOURCE).then(() => {
      if (this.disposed) return;
      const node = new AudioWorkletNode(ctx, CRUSHER_NAME, { outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit" });
      // TypeScript's AudioParamMap only declares forEach; at runtime it is a ReadonlyMap.
      const nodeParams = node.parameters as unknown as ReadonlyMap<string, AudioParam>;
      this.params.bits.rebind(nodeParams.get("bits")!);
      this.params.rate.rebind(nodeParams.get("rate")!);
      this.gate.connect(node).connect(this.sink);
      this.node = node;
    });
    this.ready.catch(() => {}); // the Effect reports the failure through `cells.error`
  }

  override get input(): GainNode {
    return this.gate;
  }

  get output(): GainNode {
    return this.sink;
  }

  override dispose(): void {
    this.disposed = true;
    this.node?.port.postMessage("dispose"); // lets process() return false so the node can be collected
    this.node?.disconnect();
    super.dispose();
  }
}

/** Bit crusher: `bits` (1 to 16) is the resolution, `rate` (Hz) how often the signal is sampled and held. */
export class Crusher extends Effect<CrusherParams> {
  static override readonly type: string = "Crusher";
  private readonly core: CrusherCore;

  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const core = new CrusherCore(ctx);
    // `loading: true` mutes the wet arm until `track()` settles; the dry share stays at 1 - wet.
    super(ctx, { input: core, output: core, loading: true }, () => ({ params: { ...core.params }, cells: {} }), opts);
    this.core = core;
    this.track(core.ready);
  }

  override dispose(): void {
    this.core.dispose();
    super.dispose();
  }
}

// ---- The test: renders the example above, copied from docs/effects.md ("An effect that runs on the audio thread"). Keep the two identical. ----

const SR = 44100;
const FRAMES = SR / 2;
const owned: Crusher[] = [];
afterEach(() => {
  for (const effect of owned.splice(0)) effect.dispose();
});

/** A 440 Hz sine of amplitude 0.8 through a Crusher, rendered offline. `configure` runs after the effect is ready. */
async function render(opts: EffectOptions, configure: (effect: Crusher) => void = () => {}) {
  const ctx = new OfflineAudioContext(2, FRAMES, SR);
  const effect = new Crusher(ctx, opts);
  owned.push(effect);
  await effect.ready;
  configure(effect);
  const osc = new OscillatorNode(ctx, { frequency: 440 });
  const level = new GainNode(ctx, { gain: 0.8 });
  osc.connect(level).connect(effect.input);
  effect.output.connect(ctx.destination);
  osc.start();
  return { effect, out: (await ctx.startRendering()).getChannelData(0) };
}

/** The same sine with no effect, for comparison. */
async function reference() {
  const ctx = new OfflineAudioContext(2, FRAMES, SR);
  const osc = new OscillatorNode(ctx, { frequency: 440 });
  const level = new GainNode(ctx, { gain: 0.8 });
  osc.connect(level).connect(ctx.destination);
  osc.start();
  return (await ctx.startRendering()).getChannelData(0);
}

const maxDiff = (a: Float32Array, b: Float32Array) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i]!)), 0);

describe("worklet-backed Crusher (docs/effects.md example)", () => {
  test("becomes ready and declares latency 0", async () => {
    const { effect } = await render({ wet: 1 });
    expect(effect.cells.status.value).toBe("ready");
    expect(effect.latency.value).toBe(0);
  });

  test("bits: 3 quantises the sine audibly and onto the 3-bit grid", async () => {
    const dry = await reference();
    const { out } = await render({ wet: 1 }, (e) => {
      e.params.bits.value = 3;
      e.params.rate.value = 48000;
    });
    expect(maxDiff(out, dry)).toBeGreaterThan(0.02);
    const steps = 4; // 2 ** (3 - 1)
    // Skip the first 50 ms while the 10 ms parameter smoothing settles.
    for (let i = Math.round(0.05 * SR); i < out.length; i++) expect(Math.abs(out[i]! * steps - Math.round(out[i]! * steps))).toBeLessThan(1e-4);
  });

  test("two renders are sample-identical", async () => {
    const configure = (e: Crusher) => {
      e.params.bits.value = 4;
      e.params.rate.value = 5000;
    };
    const a = await render({ wet: 1 }, configure);
    const b = await render({ wet: 1 }, configure);
    expect(Array.from(a.out)).toEqual(Array.from(b.out));
  });

  test("a low rate holds each sample for several frames", async () => {
    const { out } = await render({ wet: 1 }, (e) => {
      e.params.bits.value = 16;
      e.params.rate.value = 4410; // 10 frames per held sample
    });
    for (let i = 2000; i < 2100; i += 10) for (let j = 1; j < 10; j++) expect(out[i + j]).toBe(out[i]);
  });

  test("bypass passes the input unchanged", async () => {
    const dry = await reference();
    const { out } = await render({ bypass: true, wet: 1 }, (e) => {
      e.params.bits.value = 2;
    });
    expect(maxDiff(out, dry)).toBeLessThan(1e-4);
  });
});
