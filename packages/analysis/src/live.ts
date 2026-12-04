/**
 * `@audiorective/analysis/live`: meters that measure while audio plays (an `AudioNode` in, levels out). `LiveAnalyzer` gives the spectrum and
 * waveform for visuals; `LiveLoudness` is an EBU R 128 meter. They are `AudioProcessor`s, not analyzers: they have no socket and no catalog.
 */
export { LiveAnalyzer, type LiveAnalyzerOptions } from "./live-analyzer";
export { LiveLoudness, type LiveLoudnessLevels } from "./live-loudness";
