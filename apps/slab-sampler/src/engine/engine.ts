import { AudioProcessor, createEngine, type SchedulableParam } from "@audiorective/core";
import { PadBank, type PadSpec } from "@audiorective/pads";
import { Limiter } from "@audiorective/effects";
import { Buses } from "./buses";
import { buildBanks } from "./material";
import { BANKS, padId } from "./types";

/** The master strip: the volume stage between the buses and the limiter. 1 is unity; the knob reaches +6 dB (gain 2) into the limiter. */
export class MasterOut extends AudioProcessor<{ volume: SchedulableParam }> {
  private readonly _gain: GainNode;
  constructor(ctx: BaseAudioContext) {
    // explicit stereo: a mono hit is upmixed here, so every tap after the master (recorder, buses) sees two equal channels
    const gain = new GainNode(ctx, { channelCount: 2, channelCountMode: "explicit", channelInterpretation: "speakers" });
    super(ctx, ({ param }) => ({ params: { volume: param({ default: 1, bind: gain.gain }) } }));
    this._gain = gain;
  }
  get input() {
    return this._gain;
  }
  get output() {
    return this._gain;
  }
}

export const VOICES = 32;

/** The graph on any context: a live engine builds it with `createSlab`, an offline render calls it directly. */
export function buildSlab(ctx: BaseAudioContext) {
  const seeds = buildBanks(ctx.sampleRate);
  // placeholder for pads whose stem is still decoding: one silent frame
  const silent = new AudioBuffer({ length: 1, sampleRate: ctx.sampleRate });
  const specs: PadSpec[] = BANKS.flatMap((b, bi) =>
    seeds[bi]!.map((s, i) => ({ id: padId(b, i + 1), sound: s.buffer ?? silent, group: s.group ?? undefined })),
  );
  const master = new MasterOut(ctx);
  const bank = new PadBank(ctx, specs, { voices: VOICES, release: 0.015 });
  // the buses end at the master, which feeds a limiter (the headroom for 32 voices) and the destination
  const limiter = new Limiter(ctx, { threshold: -1, lookAhead: 0.001, release: 0.08 });
  const buses = new Buses(ctx, bank, master.input);
  master.connect(limiter);
  limiter.connect(ctx.destination);
  return { master, bank, seeds, silent, buses, limiter };
}

export function createSlab() {
  return createEngine((ctx) => buildSlab(ctx));
}
export type Slab = ReturnType<typeof createSlab>;
