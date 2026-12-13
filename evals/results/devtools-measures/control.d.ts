// Existing relevant spectral primitive. No measurement package.
declare module "@audiorective/analysis/dsp" {
  /** Unscaled rectangular DFT, power-of-two length 2..65536. Bin k is k * sampleRate / length Hz. */
  export function fft(frame: ArrayLike<number>): { readonly real: Float32Array; readonly imag: Float32Array; readonly magnitude: Float32Array };
}
