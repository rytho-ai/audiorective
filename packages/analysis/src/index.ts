/**
 * `@audiorective/analysis`: offline analysis of audio, organised by category. This root entry is the socket: the result types, `Analyzer`,
 * `normalizeAnalysis`, `httpAnalyzer`, `staticAnalyzer`, the errors, the `catalog` of analyzers per category, and `defineAnalyzer` and
 * `defineModelAnalyzer` for your own. The categories (`/onsets`, `/beats`, `/key`, `/loudness`) hold the built-in analyzers, `/live` the meters
 * that measure while audio plays, `/dsp` the parts analyzers are built from. Importing the root loads no model code and no `onnxruntime-web`.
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
  type ProgressAnalyzeOptions,
  type TempoCandidate,
} from "./socket";
export { catalog, defaultAnalyzerId } from "./catalog";
export {
  defineAnalyzer,
  defineModelAnalyzer,
  type AnalyzerInfoInput,
  type LoadContext,
  type ModelAnalyzer,
  type ModelOptions,
  type ModelRunOptions,
  type ModelSpec,
  type NativeArray,
  type NoncommercialAcknowledgement,
  type OrtModule,
  type OrtSession,
  type OrtTensor,
  type PreparedAudio,
  type RunOptions,
} from "./define";
