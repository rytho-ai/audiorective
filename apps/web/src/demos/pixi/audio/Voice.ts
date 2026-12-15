import { AudioProcessor, Param, SchedulableParam } from "@audiorective/core";

type VoiceParams = {
  frequency: Param<number>;
  cutoff: SchedulableParam;
  gate: SchedulableParam;
};

/**
 * One playable voice: two slightly detuned saws -> lowpass -> gate.
 * `frequency` and `cutoff` are written continuously from the pointer; `gate`
 * is only ever ramped by `press()` / `release()`, so nothing is driven twice.
 */
export class Voice extends AudioProcessor<VoiceParams> {
  private readonly oscs: OscillatorNode[];
  private readonly gate: GainNode;

  constructor(ctx: AudioContext) {
    const a = new OscillatorNode(ctx, { type: "sawtooth", frequency: 220, detune: -6 });
    const b = new OscillatorNode(ctx, { type: "sawtooth", frequency: 220, detune: 6 });
    const filter = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 1200, Q: 6 });
    const trim = new GainNode(ctx, { gain: 0.16 });
    const gate = new GainNode(ctx, { gain: 0 });
    a.connect(filter);
    b.connect(filter);
    filter.connect(trim).connect(gate);

    super(ctx, ({ param }) => ({
      params: {
        frequency: param({
          default: 220,
          label: "Frequency",
          min: 20,
          max: 2000,
          bind: {
            get: () => a.frequency.value,
            set: (v: number) => {
              const t = ctx.currentTime;
              a.frequency.setTargetAtTime(v, t, 0.012);
              b.frequency.setTargetAtTime(v, t, 0.012);
            },
          },
        }),
        cutoff: param({ default: 1200, label: "Cutoff", min: 100, max: 9000, bind: filter.frequency }),
        gate: param({ default: 0, label: "Gate", min: 0, max: 1, bind: gate.gain }),
      },
    }));

    this.oscs = [a, b];
    this.gate = gate;
    a.start();
    b.start();
  }

  get output(): AudioNode {
    return this.gate;
  }

  press(): void {
    this.ramp(1, 0.02);
  }

  release(): void {
    this.ramp(0, 0.35);
  }

  private ramp(to: number, seconds: number): void {
    const now = this.context.currentTime;
    this.params.gate.setValueAtTime(this.params.gate.value, now);
    this.params.gate.linearRampToValueAtTime(to, now + seconds);
  }

  override dispose(): void {
    super.dispose();
    for (const o of this.oscs) o.stop();
  }
}
