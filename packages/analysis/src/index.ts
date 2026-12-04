/**
 * `@audiorective/analysis`: offline analysis of audio, organised by category. This root entry is the socket: the result types, `Analyzer`,
 * `normalizeAnalysis`, `httpAnalyzer`, `staticAnalyzer`, the errors, the `catalog` of analyzers per category, `createAnalyzer` to make one by id, and `defineAnalyzer` and
 * `defineModelAnalyzer` for your own. The categories (`/onsets`, `/beats`, `/key`, `/loudness`) hold the built-in analyzers, `/live` the meters
 * that measure while audio plays, `/dsp` the parts analyzers are built from. Importing the root loads no model code and no `onnxruntime-web` (`createAnalyzer` loads a category entry only when called).
 */
export {
  AnalysisRequestError,
  AnalysisResultError,
  httpAnalyzer,
  normalizeAnalysis,
  staticAnalyzer,
  type AnalysisKind,
  type AnalysisResults,
  type AnalyzeOptions,
  type Analyzer,
  type AnalyzerInfo,
  type BeatsResult,
  type DescribedAnalyzer,
  type HttpAnalyzerOptions,
  type KeyCandidate,
  type KeyMode,
  type KeyResult,
  type KeyTonic,
  type LoudnessResult,
  type OnsetsResult,
  type PCMData,
  type TempoCandidate,
} from "./socket";
export { catalog, defaultAnalyzerId } from "./catalog";
export { createAnalyzer, type BuiltinAnalyzerId, type CreateAnalyzerOptions, type CreatedAnalyzer } from "./create";
export {
  defineAnalyzer,
  defineModelAnalyzer,
  type AnalyzerInfoInput,
  type LoadContext,
  type ModelOptions,
  type ModelSpec,
  type NativeArray,
  type NoncommercialAcknowledgement,
  type OrtModule,
  type OrtSession,
  type OrtTensor,
  type PreparedAudio,
  type RunOptions,
} from "./define";
