// engine/strip.ts: one mixer channel. TRIM -> isolator (LOW / MID / HIGH, each down to a kill) -> colour filter -> pre-fader tap for the
// headphone cue -> `Channel` (fader and level cell). Parameters are plain `Param`s so a knob, a key or a MIDI control just sets `.value`.
import { AudioProcessor, untracked, type Param } from "@audiorective/core";
import { Channel, Filter } from "@audiorective/effects";
import { createIsolator } from "./isolator";

/** a band at or below this is a kill: gain 0, not -26 dB */
export const KILL_DB = -26;
export const BAND_MAX_DB = 6;
const bandGain = (db: number) => (db <= KILL_DB + 0.5 ? 0 : 10 ** (db / 20));

type StripParams = {
  trimDb: Param<number>;
  high: Param<number>;
  mid: Param<number>;
  low: Param<number>;
  /** -1 = low-pass fully closed, 0 = off, +1 = high-pass fully closed */
  color: Param<number>;
  /** headphone cue send on / off */
  cue: Param<boolean>;
};

export class Strip extends AudioProcessor<StripParams, {}> {
  readonly channel: Channel;
  /** pre-fader signal for the headphone cue (gain 1 when the cue is on) */
  readonly cueSend: GainNode;
  private readonly trim: GainNode;
  private readonly iso: ReturnType<typeof createIsolator>;

  constructor(ctx: BaseAudioContext) {
    const trim = new GainNode(ctx);
    const cueSend = new GainNode(ctx, { gain: 0 });
    const iso = createIsolator(ctx);
    const pre = new GainNode(ctx);
    const colorLp = new Filter(ctx, { type: "lowpass", frequency: 22000, rolloff: -24, Q: 2, bypass: true });
    const colorHp = new Filter(ctx, { type: "highpass", frequency: 10, rolloff: -24, Q: 2, bypass: true });
    const channel = new Channel(ctx, { gain: 1 });
    const ramp = (node: GainNode, v: number) => node.gain.setTargetAtTime(v, ctx.currentTime, 0.008);
    super(ctx, ({ param }) => ({
      params: {
        trimDb: param({ default: 0, min: -12, max: 12, bind: { set: (v: number) => ramp(trim, 10 ** (v / 20)) } }),
        low: param({ default: 0, min: KILL_DB, max: BAND_MAX_DB, bind: { set: (v: number) => ramp(iso.gains.low, bandGain(v)) } }),
        mid: param({ default: 0, min: KILL_DB, max: BAND_MAX_DB, bind: { set: (v: number) => ramp(iso.gains.mid, bandGain(v)) } }),
        high: param({ default: 0, min: KILL_DB, max: BAND_MAX_DB, bind: { set: (v: number) => ramp(iso.gains.high, bandGain(v)) } }),
        color: param({
          default: 0,
          min: -1,
          max: 1,
          bind: {
            set: (v: number) =>
              untracked(() => {
                const lpOn = v < -0.02;
                const hpOn = v > 0.02;
                colorLp.params.bypass.value = !lpOn;
                colorHp.params.bypass.value = !hpOn;
                // log sweeps: low-pass 22 kHz -> 150 Hz, high-pass 10 Hz -> 4 kHz
                if (lpOn) colorLp.params.frequency.value = 22000 * (150 / 22000) ** Math.min(1, -v);
                if (hpOn) colorHp.params.frequency.value = 10 * (4000 / 10) ** Math.min(1, v);
              }),
          },
        }),
        cue: param<boolean>({ default: false, bind: { set: (on: boolean) => cueSend.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.005) } }),
      },
      cells: {},
    }));
    this.trim = trim;
    this.cueSend = cueSend;
    this.channel = channel;
    this.iso = iso;
    trim.connect(iso.input);
    this.defineGraph(() => [
      [iso.output, colorLp],
      [colorLp, colorHp],
      [colorHp, pre],
      [pre, cueSend],
      [pre, channel],
    ]);
  }

  override get input(): GainNode {
    return this.trim;
  }
  get output(): GainNode {
    return this.channel.output;
  }

  override dispose() {
    this.iso.dispose();
    super.dispose();
  }
}
