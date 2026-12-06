import type { NumberParamSpec } from "@audiorective/core";

/**
 * The sample values a module reads and writes, for a rack whose cables use another convention than the library's. The library's
 * convention (every default here) is the one `MidiToCv` writes: pitch is 1 per octave with 0 at C4, a gate or trigger is 0 or 1,
 * an envelope or other unipolar control runs 0 to 1, audio and bipolar control (an LFO) run -1 to +1.
 */
export interface SignalScale {
  /** The sample value of one octave on a pitch input or a rate input (default 1). */
  octave?: number;
  /** The sample value of a high gate, a full envelope and a full control signal (default 1). A gate reads high above a tenth of it and low below a twentieth (a Schmitt trigger), so any source that crosses those levels triggers a module. */
  high?: number;
}

/** Fields of a number param a rack may restyle without touching the module's behaviour. */
export type ParamTuning = Partial<Pick<NumberParamSpec, "label" | "default" | "min" | "max" | "step" | "unit">>;

/** What every `createX` factory takes. */
export interface SynthOptions<K extends string = string> {
  /** The sample values of a rack that does not use the library's convention (see {@link SignalScale}). */
  scale?: SignalScale;
  /** Display name of the module type (the defaults are `"VCO"`, `"LFO"`, `"ENV"`, `"VCA"` and `"NOISE"`). */
  title?: string;
  /** Restyle a param: its label, range, default, step or unit. The param keys stay the same. */
  params?: { [P in K]?: ParamTuning };
}

export const resolveScale = (scale?: SignalScale) => ({ octave: scale?.octave ?? 1, high: scale?.high ?? 1 });

/** The constants of a scale as JavaScript that runs first in a worklet (worklets cannot import). */
export const preludeOf = (scale?: SignalScale, workletName = ""): string => {
  const { octave, high } = resolveScale(scale);
  return `const OCT=${octave},HIGH=${high},GATE_ON=${high * 0.1},GATE_OFF=${high * 0.05},WORKLET_NAME=${JSON.stringify(workletName)};\n`;
};

/** A worklet name that is the same for the same scale: a context registers one source per name, and two scales are two sources. */
export const workletNameOf = (base: string, scale?: SignalScale): string => {
  const { octave, high } = resolveScale(scale);
  return octave === 1 && high === 1 ? base : `${base}-${octave}-${high}`.replace(/[^a-z0-9-]/gi, "_");
};

/** A number param spec with the rack's restyling applied. */
export const tuned = (spec: Omit<NumberParamSpec, "kind">, tuning?: ParamTuning): NumberParamSpec => ({ ...spec, ...tuning, kind: "number" });
