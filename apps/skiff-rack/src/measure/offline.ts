import { AudioProcessor, renderOffline } from "@audiorective/core";
import { RackEngine } from "../engine/rack-engine";
import { PatchStore, type PatchData } from "../patch/patch";

/** a jack to record: one channel of the render */
export interface Tap {
  module: string;
  jack: string;
  /** read this voice (channel) of a polyphonic jack instead of the first one */
  voice?: number;
}

/** Collects output jacks into the channels of the render (a merger inside a processor, like every raw node of the app). */
class Probe extends AudioProcessor<{}, {}> {
  private readonly merger: ChannelMergerNode;
  constructor(ctx: BaseAudioContext, n: number) {
    const merger = new ChannelMergerNode(ctx, { numberOfInputs: n });
    super(ctx, () => ({ params: {} }));
    this.merger = merger;
  }
  get output() {
    return this.merger;
  }
  tap(jack: AudioNode, k: number, voice?: number) {
    if (voice === undefined) jack.connect(this.merger, 0, k);
    else {
      // a merger input is one channel; a splitter picks the voice out of the jack's channels
      const split = new ChannelSplitterNode(this.context, { numberOfOutputs: 8 });
      jack.connect(split);
      split.connect(this.merger, voice, k);
    }
  }
}

export interface Rendered {
  sampleRate: number;
  channels: Float32Array[];
}

/**
 * Render a patch offline through the real module processors: an OfflineAudioContext, the same worklets, the same `RackEngine`
 * that runs live (without the speaker connection), and one channel of the result per tap. `before` runs once the engine exists and
 * before rendering starts (it can play MIDI·CV notes or dispatch commands at time 0).
 */
export async function renderPatch(
  patch: PatchData,
  seconds: number,
  taps: Tap[],
  opts: { sampleRate?: number; before?: (engine: RackEngine, store: PatchStore) => void } = {},
): Promise<Rendered> {
  const sampleRate = opts.sampleRate ?? 48000;
  const buf = await renderOffline({ seconds, channels: Math.max(1, taps.length), sampleRate }, async (ctx) => {
    const store = new PatchStore(patch);
    const engine = await RackEngine.create(store, ctx, { speakers: false });
    const probe = new Probe(ctx, Math.max(1, taps.length));
    taps.forEach((t, k) => probe.tap(engine.watch(t.module, t.jack), k, t.voice));
    probe.output.connect(ctx.destination);
    opts.before?.(engine, store);
    await engine.settled(); // a message to a worklet has no delivery time: without this, two renders of one patch can differ by a quantum
  });
  return { sampleRate: buf.sampleRate, channels: taps.map((_, k) => buf.getChannelData(k)) };
}
