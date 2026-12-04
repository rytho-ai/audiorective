/**
 * `@audiorective/analysis/dsp`: the parts analyzers are built from. The built-in analyzers use only these (plus the vendored OpenMIRLab
 * inference entries), so what they do, your own analyzer can do too. Pure and free of DOM, so it runs in a Worker.
 */
export {
  fft,
  createStft,
  melFilterbank,
  measureSpectrogram,
  windowFunction,
  SpectrumArgumentError,
  type FftResult,
  type MelFilterbank,
  type MelFilterbankOptions,
  type Spectrogram,
  type SpectrogramOptions,
  type Stft,
  type WindowKind,
} from "./spectral";
export { preparePCM, type PreparedPCM } from "./prepare";
export { fetchVerified, type FetchVerifiedOptions } from "./fetch-verified";
export { lazy, serialQueue } from "./queue";
