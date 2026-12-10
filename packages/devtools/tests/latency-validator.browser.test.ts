import { describe, expect, it } from "vitest";
import { AudioProcessor, registerWorklet } from "@audiorective/core";
import { assertLatency, measureLatency } from "../src";

const latent = (samples: number | ((rate: number) => number), declare: number | ((rate: number) => number)) => (ctx: BaseAudioContext) => {
  const actual = typeof samples === "function" ? samples(ctx.sampleRate) : samples;
  const declared = typeof declare === "function" ? declare(ctx.sampleRate) : declare;
  class P extends AudioProcessor {
    private readonly d: DelayNode;
    constructor() {
      const d = new DelayNode(ctx, { delayTime: actual / ctx.sampleRate, maxDelayTime: 1 });
      super(ctx, () => ({ latency: declared }));
      this.d = d;
    }
    override get input() {
      return this.d;
    }
    get output() {
      return this.d;
    }
  }
  return new P();
};

// A processor that really delays by N samples AND declares it — the stand-in
// for a buffering effect (a worklet, a lookahead limiter). Copied from
// packages/core/tests/graph-latency.browser.test.ts for the Wet composite below.
class FakeLatent extends AudioProcessor {
  readonly delay: DelayNode;
  constructor(ctx: BaseAudioContext, samples: number) {
    const delay = new DelayNode(ctx, { delayTime: samples / ctx.sampleRate, maxDelayTime: 1 });
    super(ctx, () => ({ latency: samples }));
    this.delay = delay;
  }
  override get input() {
    return this.delay;
  }
  get output() {
    return this.delay;
  }
}

// Two parallel branches (100 and 300 samples) joined internally: contributes a
// single derived latency (max of the branches) wherever it appears as a source.
class Wet extends AudioProcessor {
  constructor(ctx: BaseAudioContext) {
    const inGain = new GainNode(ctx);
    const outGain = new GainNode(ctx);
    super(ctx, () => ({}));
    const a = new FakeLatent(ctx, 100);
    const b = new FakeLatent(ctx, 300);
    this._in = inGain;
    this._out = outGain;
    this.defineGraph(() => [
      [inGain, a],
      [a, outGain], // branch 100
      [inGain, b],
      [b, outGain], // branch 300 → max 300
    ]);
  }
  private _in!: GainNode;
  private _out!: GainNode;
  override get input() {
    return this._in;
  }
  get output() {
    return this._out;
  }
}

describe("measureLatency", () => {
  it("measures a known sample delay at both rates", async () => {
    const report = await measureLatency(latent(512, 512));
    expect(report.declared).toBe(512);
    expect(report.runs.map((r) => r.firstArrival)).toEqual([512, 512]);
  });

  it("reports peak for smeared responses", async () => {
    const report = await measureLatency(latent(100, 100));
    expect(report.runs[0].peak).toBeGreaterThanOrEqual(report.runs[0].firstArrival);
  });

  it("disposes each processor it builds", async () => {
    const disposed: number[] = [];
    await measureLatency((ctx) => {
      const p = latent(64, 64)(ctx);
      const original = p.dispose.bind(p);
      p.dispose = () => {
        disposed.push(ctx.sampleRate);
        original();
      };
      return p;
    });
    expect(disposed).toEqual([44100, 48000]);
  });

  it("disposes a processor that fails the input/output guard", async () => {
    const disposed: boolean[] = [];
    class OutputOnly extends AudioProcessor {
      readonly n: GainNode;
      constructor(ctx: BaseAudioContext) {
        const n = new GainNode(ctx);
        super(ctx, () => ({}));
        this.n = n;
      }
      get output() {
        return this.n;
      }
    }
    await expect(
      measureLatency((ctx) => {
        const p = new OutputOnly(ctx);
        const original = p.dispose.bind(p);
        p.dispose = () => {
          disposed.push(true);
          original();
        };
        return p;
      }),
    ).rejects.toThrow("measureLatency: processor must expose input and output");
    expect(disposed).toEqual([true]);
  });

  it("a waveshaper measures 0", async () => {
    const report = await measureLatency((ctx) => {
      class Shaper extends AudioProcessor {
        private readonly n: WaveShaperNode;
        constructor() {
          const curve = new Float32Array([-0.5, 0, 0.5]);
          const n = new WaveShaperNode(ctx, { curve });
          super(ctx, () => ({}));
          this.n = n;
        }
        override get input() {
          return this.n;
        }
        get output() {
          return this.n;
        }
      }
      return new Shaper();
    });
    expect(report.runs.every((r) => r.firstArrival === 0)).toBe(true);
  });
});

describe("assertLatency", () => {
  it("passes a correct samples declaration", async () => {
    await expect(assertLatency(latent(512, 512))).resolves.toBeUndefined();
  });

  it("fails a wrong declaration and suggests samples", async () => {
    await expect(assertLatency(latent(512, 502))).rejects.toThrow(/latency: 512/);
  });

  it("passes a correct time-based declaration", async () => {
    const tenMs = (rate: number) => Math.round(0.01 * rate);
    await expect(assertLatency(latent(tenMs, tenMs))).resolves.toBeUndefined();
  });

  it("fails a time-based latency declared as a literal, suggesting seconds", async () => {
    const tenMs = (rate: number) => Math.round(0.01 * rate);
    await expect(assertLatency(latent(tenMs, 441))).rejects.toThrow(/Math\.round\(0\.01 \* ctx\.sampleRate\)/);
  });

  it("a compensated composite passes with tolerance 0", async () => {
    await expect(assertLatency((ctx) => new Wet(ctx), { tolerance: 0 })).resolves.toBeUndefined();
  });

  it("fits neither model when runs disagree beyond both constant and scaling tolerance", async () => {
    // 100 samples @44100 and 700 samples @48000 fit neither a constant-samples
    // nor a rate-scaling model, so neither branch of formatMismatch applies.
    const uneven = latent((rate) => (rate === 48000 ? 700 : 100), 100);
    await expect(assertLatency(uneven)).rejects.toThrow(/fits neither a samples nor a time model/);
    await expect(assertLatency(uneven)).rejects.not.toThrow(/latency:/);
  });
});

// A processor that owns a worklet(): the module must be registered on the measuring context before the constructor runs.
const DELAY_SRC = `class LatencyDelay extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.alive = true;
    this.delay = options.processorOptions.samples;
    this.ring = new Float32Array(this.delay + 128);
    this.at = 0;
    this.port.onmessage = (e) => { if (e.data && e.data.dispose) this.alive = false; };
  }
  process(inputs, outputs) {
    const input = inputs[0][0];
    const output = outputs[0][0];
    for (let i = 0; i < output.length; i++) {
      output[i] = this.ring[this.at];
      this.ring[this.at] = input ? input[i] : 0;
      this.at = (this.at + 1) % this.delay;
    }
    return this.alive;
  }
}
registerProcessor("latency-delay", LatencyDelay);`;

class WorkletDelay extends AudioProcessor {
  private readonly node: AudioWorkletNode;
  constructor(ctx: BaseAudioContext, samples: number, declared: number) {
    let node!: AudioWorkletNode;
    super(ctx, ({ worklet }) => {
      node = worklet("latency-delay", { processorOptions: { samples }, outputChannelCount: [1] });
      return { latency: declared };
    });
    this.node = node;
  }
  override get input() {
    return this.node;
  }
  get output() {
    return this.node;
  }
}

const workletDelay = (samples: number, declared: number) => async (ctx: BaseAudioContext) => {
  await registerWorklet(ctx, "latency-delay", DELAY_SRC);
  return new WorkletDelay(ctx, samples, declared);
};

describe("a processor that owns a worklet", () => {
  it("measures when the build registers the module first and returns a promise", async () => {
    const report = await measureLatency(workletDelay(32, 32));
    expect(report.declared).toBe(32);
    expect(report.runs.map((run) => run.firstArrival)).toEqual([32, 32]);
  });

  it("passes a correct declaration and names the class in a wrong one", async () => {
    await assertLatency(workletDelay(32, 32));
    await expect(assertLatency(workletDelay(32, 0))).rejects.toThrow(/WorkletDelay latency mismatch[\s\S]*latency: 32/);
  });

  it("still measures a synchronous build", async () => {
    const report = await measureLatency(latent(40, 40));
    expect(report.runs.map((run) => run.firstArrival)).toEqual([40, 40]);
  });
});
