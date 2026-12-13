/** Self-checks on known signals, independent of the verdict on the supplied audio. */
export interface MeasurementControls {
  /** The known tone or injected step was detected. */
  positive: boolean;
  /** Silence or an untouched signal was correctly rejected. */
  negative: boolean;
  /** Both checks succeeded. */
  passed: boolean;
}

export function controls(positive: boolean, negative: boolean): MeasurementControls {
  return { positive, negative, passed: positive && negative };
}

export function validate(samples: Float32Array, sampleRate: number) {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || samples.length < 3 || !samples.every(Number.isFinite))
    throw new RangeError("devtools: expected at least three finite samples and a positive finite sample rate");
}
