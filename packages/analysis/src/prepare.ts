import { resamplePCM, type PCMData } from "@audiorective/core";

/** Mono audio at one sample rate, the form a model reads. */
export interface PreparedPCM {
  /** The mean of the channels. Do not write to it: it can be the source's own array or a cached copy shared by later calls. */
  readonly mono: Float32Array;
  /** The rate of `mono`: the requested one, or the source's own for `"native"`. */
  readonly sampleRate: number;
}

const cache = new WeakMap<PCMData, Map<number, Float32Array>>();

/**
 * Mono at a chosen rate: the mean of the channels, resampled with core's Kaiser-windowed sinc (`resamplePCM`), the same preparation the
 * built-in analyzers use. `sampleRate: "native"` only downmixes. The result is cached per source object and rate, so a second analyzer of the
 * same audio at the same rate does not resample again; pass a new `PCMData` object after changing the samples. Throws `RangeError` for a
 * rate that is not a positive finite number.
 */
export function preparePCM(audio: PCMData, options: { readonly sampleRate: number | "native" }): PreparedPCM {
  const target = options.sampleRate === "native" ? audio.sampleRate : options.sampleRate;
  if (typeof target !== "number" || !Number.isFinite(target) || target <= 0)
    throw new RangeError(`preparePCM: sampleRate must be a positive finite number or "native", got ${String(options.sampleRate)}`);
  let byRate = cache.get(audio);
  if (!byRate) cache.set(audio, (byRate = new Map()));
  let mono = byRate.get(target);
  if (!mono) {
    const { channels, sampleRate } = audio;
    const frames = channels[0]?.length ?? 0;
    let mixed: Float32Array;
    if (channels.length === 1) mixed = channels[0];
    else {
      mixed = new Float32Array(frames);
      for (const channel of channels) for (let i = 0; i < frames; i++) mixed[i] += channel[i];
      for (let i = 0; i < frames; i++) mixed[i] /= channels.length;
    }
    mono = sampleRate === target ? mixed : resamplePCM({ channels: [mixed], sampleRate }, target).channels[0];
    byRate.set(target, mono);
  }
  return { mono, sampleRate: target };
}
