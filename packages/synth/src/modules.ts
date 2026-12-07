import { createCatalog, defineModule, jack, type Catalog, type ModuleType } from "@audiorective/core";
import { envKernel, vcaKernel } from "./kernels";
import { LFO_WORKLET } from "./lfo-worklet";
import { buildNoise } from "./noise-build";
import { preludeOf, tuned, workletNameOf, type SynthOptions } from "./signal";
import { VCO_WORKLET } from "./vco-worklet";

const workletOptions = (options: SynthOptions): AudioWorkletNodeOptions => ({ channelInterpretation: "discrete", ...options.workletOptions });

/** The knobs of {@link Vco} that {@link SynthOptions.params} can restyle. */
export type VcoParams = "frequency" | "fine" | "fm" | "pw";

/** An oscillator instance: a module with the oscillator's own methods. */
export interface VcoModule extends InstanceType<VcoBase> {
  /**
   * Tells the oscillator which band-limited waves anyone listens to: the others are not computed and read 0 (each costs a 191-tap filter per voice and sample). All three are
   * computed until this is called. The sine always runs.
   */
  setWaves(waves: Partial<Record<"saw" | "sqr" | "tri", boolean>>): void;
  /**
   * Resolves when the oscillator's processor has taken the latest `setWaves` and `activeVoices`. A port message reaches a worklet at no fixed time, so a render that starts before it
   * can run a quantum or more with the old state; an offline render awaits this first so two renders of one patch are the same. Resolves after two seconds at the latest.
   */
  settled(): Promise<void>;
}
/** What `createVco` returns: the module class, with a `VcoModule` for instances. */
export type VcoType = Omit<VcoBase, never> & { new (...args: ConstructorParameters<VcoBase>): VcoModule };

function vcoBase(options: SynthOptions<VcoParams>) {
  const name = workletNameOf("synth-vco", options.scale, options.prelude);
  const tune = options.params ?? {};
  return defineModule({
    type: "vco",
    title: options.title ?? "VCO",
    description: "Band-limited oscillator with sine, triangle, saw and square outputs, 1 per octave pitch, FM and pulse-width modulation.",
    params: {
      frequency: tuned({ label: "Frequency", default: 261.6255653005986, min: 16.35, max: 4186, unit: "Hz", scale: "log" }, tune.frequency),
      fine: tuned({ label: "Fine", default: 0, min: -100, max: 100, unit: "cent" }, tune.fine),
      fm: tuned({ label: "FM", default: 0.15, min: 0, max: 1, unit: "normalized" }, tune.fm),
      pw: tuned({ label: "PW", default: 0.5, min: 0.05, max: 0.95, unit: "normalized" }, tune.pw),
    },
    jacks: {
      voct: jack.controlIn({
        kind: "pitch",
        label: "V/Oct",
        description: "Pitch: 1 per octave, added to the frequency param's pitch.",
        voices: true,
      }),
      fm: jack.controlIn({ label: "FM", description: "Exponential frequency modulation; audio rate works.", voices: true }),
      pwm: jack.controlIn({ label: "PWM", description: "Pulse-width modulation of the square output.", voices: true }),
      sin: jack.audioOut({ label: "Sin", voices: true }),
      tri: jack.audioOut({ label: "Tri", voices: true }),
      saw: jack.audioOut({ label: "Saw", voices: true }),
      sqr: jack.audioOut({ label: "Sqr", voices: true }),
    },
    worklet: { name, source: preludeOf(options.scale, name, options.prelude) + VCO_WORKLET, options: workletOptions(options) },
  });
}
type VcoBase = ReturnType<typeof vcoBase>;

/**
 * Makes an oscillator type. `Vco` is `createVco()`; a rack with another signal convention (see {@link SignalScale}) makes its own.
 *
 * Params: `frequency` is the pitch in Hz when the `voct` input is 0, which is C4 (261.63 Hz) so a `MidiToCv` plays the right notes; `fine` tunes in cents; `fm` is the
 * FM amount (an FM signal of 1 bends the pitch by 2 octaves at 1); `pw` is the pulse width of `sqr`. Jacks, one signal per voice on every one: `voct` is pitch,
 * 1 per octave; `fm` is exponential FM, `pwm` adds up to 0.4 per unit to the pulse width; `sin`, `tri`, `saw` and `sqr` are audio from -1 to +1. The saw, square and triangle
 * are band-limited (polyBLEP at 4 times the sample rate through a 191-tap filter); the sine is delayed by the filter's delay so the four line up.
 */
export function createVco(options: SynthOptions<VcoParams> = {}): VcoType {
  const Base = vcoBase(options);
  class Vco extends Base {
    private waves = { saw: true, sqr: true, tri: true };
    private sent = 0;
    private acked = 0;
    private waiting: Array<() => void> = [];
    constructor(...args: ConstructorParameters<VcoBase>) {
      super(...args);
      // a message posted right after the node is made can reach a processor that does not exist yet: the processor says when it is ready
      this.worklet!.port.addEventListener("message", (e: MessageEvent) => {
        if (e.data?.ready) this.sendState();
        if (e.data?.ack) {
          this.acked = Math.max(this.acked, e.data.ack);
          if (this.acked >= this.sent) for (const w of this.waiting.splice(0)) w();
        }
      });
      this.worklet!.port.start();
    }
    setWaves(waves: Partial<Record<"saw" | "sqr" | "tri", boolean>>): void {
      this.waves = { ...this.waves, ...waves };
      this.sendState();
    }
    override get activeVoices(): number {
      return super.activeVoices;
    }
    override set activeVoices(n: number) {
      super.activeVoices = n;
      this.sendState();
    }
    override async settled(): Promise<void> {
      await super.settled(); // the module's jack state
      if (this.acked >= this.sent) return;
      await new Promise<void>((resolve) => {
        this.waiting.push(resolve);
        setTimeout(resolve, 2000);
      });
    }
    private sendState(): void {
      this.worklet!.port.postMessage({ waves: this.waves, active: this.activeVoices, seq: ++this.sent });
    }
  }
  return Vco as unknown as VcoType;
}

/** The oscillator in the library's signal convention. See {@link createVco}. */
export const Vco = createVco();

/** The knobs of {@link Lfo} that {@link SynthOptions.params} can restyle. */
export type LfoParams = "rate" | "level" | "phase" | "sync";

/**
 * Makes a low frequency oscillator type. `Lfo` is `createLfo()`.
 *
 * Params: `rate` in Hz (the clock ratio when synchronised); `level` scales every output; `phase` offsets the wave in degrees; `sync` (0 or 1) follows the clock jack instead of
 * its own rate. Jacks: `rate` is 1 octave per unit on the rate; `reset` (a gate) restarts the cycle; `clock` (a gate) is the clock to follow. Outputs `sin`, `tri`, `saw` (rising)
 * and `sqr` run from -`level` to +`level`: a control signal, too slow to hear as a tone. Mono: one LFO modulates every voice alike.
 */
export function createLfo(options: SynthOptions<LfoParams> = {}) {
  const name = workletNameOf("synth-lfo", options.scale, options.prelude);
  const tune = options.params ?? {};
  return defineModule({
    type: "lfo",
    title: options.title ?? "LFO",
    description: "Low frequency oscillator with sine, triangle, saw and square outputs; free-running or synchronised to a clock.",
    params: {
      rate: tuned({ label: "Rate", default: 2, min: 0.05, max: 40, unit: "Hz", scale: "log" }, tune.rate),
      level: tuned({ label: "Level", default: 0.8, min: 0, max: 1, unit: "normalized" }, tune.level),
      phase: tuned({ label: "Phase", default: 0, min: 0, max: 360, unit: "°" }, tune.phase),
      sync: tuned({ label: "Free / Sync", default: 0, min: 0, max: 1, step: 1 }, tune.sync),
    },
    jacks: {
      rate: jack.controlIn({ label: "Rate", description: "1 octave per unit on the rate param (free-running only)." }),
      reset: jack.controlIn({ kind: "gate", label: "Reset", description: "A rising gate restarts the cycle." }),
      clock: jack.controlIn({ kind: "gate", label: "Clock", description: "Gate pulses to follow when sync is 1." }),
      sin: jack.controlOut({ label: "Sin", description: "Sine, -level to +level." }),
      tri: jack.controlOut({ label: "Tri", description: "Triangle, -level to +level." }),
      saw: jack.controlOut({ label: "Saw", description: "Rising saw, -level to +level." }),
      sqr: jack.controlOut({ label: "Sqr", description: "Square, -level or +level." }),
    },
    worklet: { name, source: preludeOf(options.scale, name, options.prelude) + LFO_WORKLET, options: workletOptions(options) },
  });
}
/** The LFO in the library's signal convention. See {@link createLfo}. */
export const Lfo = createLfo();

/** The knobs of {@link Env} that {@link SynthOptions.params} can restyle. */
export type EnvParams = "attack" | "decay" | "sustain" | "release";

/**
 * Makes an ADSR envelope type. `Env` is `createEnv()`.
 *
 * Params: `attack`, `decay` and `release` in seconds (decay and release are exponential and reach 1 % of their distance after that time; attack is linear); `sustain` 0 to 1.
 * Jacks, one signal per voice on every one: `gate` starts the attack on a rising edge and the release on a falling one; `retrig` restarts the attack on a rising edge without
 * a gate change; `env` runs 0 to 1 (times the scale's `high`), `inv` is the same, negated.
 */
export function createEnv(options: SynthOptions<EnvParams> = {}) {
  const tune = options.params ?? {};
  return defineModule({
    type: "env",
    title: options.title ?? "ENV",
    description: "ADSR envelope: a gate in, an envelope out.",
    params: {
      attack: tuned({ label: "Attack", default: 0.03, min: 0.001, max: 1, unit: "s", scale: "log" }, tune.attack),
      decay: tuned({ label: "Decay", default: 0.45, min: 0.02, max: 1.5, unit: "s", scale: "log" }, tune.decay),
      sustain: tuned({ label: "Sustain", default: 0.75, min: 0, max: 1, unit: "normalized" }, tune.sustain),
      release: tuned({ label: "Release", default: 0.35, min: 0.02, max: 2, unit: "s", scale: "log" }, tune.release),
    },
    jacks: {
      gate: jack.controlIn({
        kind: "gate",
        label: "Gate",
        description: "A rising edge starts the envelope; a falling edge releases it.",
        voices: true,
      }),
      retrig: jack.controlIn({ kind: "gate", label: "Retrig", description: "A rising edge restarts the attack.", voices: true }),
      env: jack.controlOut({ label: "Env", description: "The envelope, 0 to 1.", voices: true }),
      inv: jack.controlOut({ label: "Inv", description: "The envelope, negated.", voices: true }),
    },
    dsp: envKernel(options.scale, { prelude: options.prelude, options: options.workletOptions }),
  });
}
/** The envelope in the library's signal convention. See {@link createEnv}. */
export const Env = createEnv();

/** The knobs of {@link Vca} that {@link SynthOptions.params} can restyle. */
export type VcaParams = "level" | "cv";

/**
 * Makes an amplifier type. `Vca` is `createVca()`.
 *
 * `out = in x (level + cv x control)`, per voice, where `control` is the `cv` jack as a fraction of a full control signal: an envelope at its peak opens the VCA by `cv`.
 * Params: `level` is the gain with nothing on `cv`; `cv` is how far a full control signal opens it. Jacks: `cv`, `in` and `out`, one signal per voice on each.
 */
export function createVca(options: SynthOptions<VcaParams> = {}) {
  const tune = options.params ?? {};
  return defineModule({
    type: "vca",
    title: options.title ?? "VCA",
    description: "Voltage-controlled amplifier: in times (level plus a control signal).",
    params: {
      level: tuned({ label: "Level", default: 0, min: 0, max: 1, unit: "normalized" }, tune.level),
      cv: tuned({ label: "CV", default: 0.9, min: 0, max: 1, unit: "normalized" }, tune.cv),
    },
    jacks: {
      cv: jack.controlIn({ label: "CV", description: "Control signal; a full envelope opens the VCA by the cv param.", voices: true }),
      in: jack.audioIn({ label: "In", voices: true }),
      out: jack.audioOut({ label: "Out", voices: true }),
    },
    dsp: vcaKernel(options.scale, { prelude: options.prelude, options: options.workletOptions }),
  });
}
/** The amplifier in the library's signal convention. See {@link createVca}. */
export const Vca = createVca();

/** The knobs of {@link Noise} that {@link SynthOptions.params} can restyle. */
export type NoiseParams = "level" | "colour";

/**
 * Makes a noise source type. `Noise` is `createNoise()`.
 *
 * Params: `level` scales both outputs; `colour` crossfades the `pink` jack from pink (0) to brown (1). The `white` jack is white noise. Both are audio from -1 to +1, mono, seeded by the
 * module's `id` so a patch renders the same every time.
 */
export function createNoise(options: SynthOptions<NoiseParams> = {}) {
  const tune = options.params ?? {};
  return defineModule({
    type: "noise",
    title: options.title ?? "NOISE",
    description: "White noise, and a second output that fades from pink to brown.",
    params: {
      level: tuned({ label: "Level", default: 0.5, min: 0, max: 1, unit: "normalized" }, tune.level),
      colour: tuned({ label: "Colour", default: 0.3, min: 0, max: 1, unit: "normalized" }, tune.colour),
    },
    jacks: {
      white: jack.audioOut({ label: "White" }),
      pink: jack.audioOut({ label: "Pink", description: "Pink noise at colour 0, brown noise at colour 1." }),
    },
    build: buildNoise,
  });
}
/** The noise source in the library's signal convention. See {@link createNoise}. */
export const Noise = createNoise();

/** A catalog of the five modules in the library's signal convention; `catalog.load(context)` loads their worklets. */
export const synthCatalog: Catalog = createCatalog([Vco, Lfo, Env, Vca, Noise] as ModuleType[]);
