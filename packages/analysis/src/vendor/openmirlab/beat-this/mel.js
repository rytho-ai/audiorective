/** Reference numeric implementation extracted from audiorective, MIT.
 * Source: 399872077ae2800f98a53885e8662cb24c38da12; see THIRD_PARTY_NOTICES.md.
 */
import { createStft, melFilters } from "./spectral.js";
const MODEL_SAMPLE_RATE = 22050;
const FRAMES_PER_SECOND = 50;
const MEL_BANDS = 128;
const N_FFT = 1024;
const HOP = 441;
const F_MIN = 30;
const F_MAX = 11e3;
const LOG_MULTIPLIER = 1e3;
const MAGNITUDE_SCALE = 1 / Math.sqrt(N_FFT);
let frontEnd;
function getFrontEnd() {
  if (frontEnd) return frontEnd;
  const stft = createStft(N_FFT, HOP, "hann");
  frontEnd = { stft, filters: melFilters(stft.bins, MEL_BANDS, MODEL_SAMPLE_RATE, F_MIN, F_MAX) };
  return frontEnd;
}
function melFrameCount(samples) {
  return samples === 0 ? 0 : 1 + Math.floor(samples / HOP);
}
function logMelFrames(signal, from, to) {
  const { stft, filters } = getFrontEnd();
  const frames = Math.max(0, to - from);
  const out = new Float32Array(frames * MEL_BANDS);
  if (signal.length === 0) return out;
  const magnitude = new Float64Array(stft.bins);
  for (let f = 0; f < frames; f++) {
    stft.magnitudes(signal, from + f, magnitude);
    for (let k = 0; k < stft.bins; k++) magnitude[k] *= MAGNITUDE_SCALE;
    for (let m = 0; m < MEL_BANDS; m++) {
      const { first, weights } = filters[m];
      let sum = 0;
      for (let k = 0; k < weights.length; k++) sum += weights[k] * magnitude[first + k];
      out[f * MEL_BANDS + m] = Math.log1p(LOG_MULTIPLIER * sum);
    }
  }
  return out;
}
function logMelSpectrogram(signal) {
  return logMelFrames(signal, 0, melFrameCount(signal.length));
}
export {
  FRAMES_PER_SECOND,
  MEL_BANDS,
  MODEL_SAMPLE_RATE,
  logMelFrames,
  logMelSpectrogram,
  melFrameCount
};
