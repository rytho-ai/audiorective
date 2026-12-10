/**
 * `@audiorective/analysis`: offline analysis of audio, organised by category. This root entry is the socket: the result types, `Analyzer`,
 * `normalizeAnalysis`, `httpAnalyzer`, `staticAnalyzer`, the errors, the `catalog` of analyzers per category, `createAnalyzer` to make one by id, `registerAnalyzer` to add your own to the catalog, `defineAnalyzer` and
 * `defineModelAnalyzer` to write one, `defineAnalysisKind` to add a category, and `withOptions` and `fallbackAnalyzer` to compose them. The categories (`/onsets`, `/beats`, `/key`, `/loudness`, `/tags`, `/chords`, `/pitch`) hold the built-in analyzers, `/live` the meters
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
  type ChordSegment,
  type ChordsResult,
  type DescribedAnalyzer,
  type HttpAnalyzerOptions,
  type KeyCandidate,
  type KeyMode,
  type KeyResult,
  type KeyTonic,
  type LoudnessResult,
  type OnsetsResult,
  type PCMData,
  type PitchFrame,
  type PitchResult,
  type Tag,
  type TagsResult,
  type TempoCandidate,
} from "./socket";
export { defineAnalysisKind, type AnalysisKindHandle, type GateContext, type KindGate, type KindRef, type NumberRange, type Span } from "./kinds";
export { catalog, defaultAnalyzerId } from "./catalog";
export { GENERIC_TAG_LABELS, isGenericTag } from "./generic-tags";
export {
  createAnalyzer,
  type AnalyzerId,
  type BuiltinAnalyzerId,
  type CreatedAnalyzer,
  type DefaultAnalyzerId,
  type DefaultAnalyzerIds,
  type ModelFreeAnalyzerId,
  type NoncommercialAnalyzerId,
} from "./create";
export { fallbackAnalyzer, withOptions } from "./compose";
export {
  defineAnalyzer,
  defineModelAnalyzer,
  registerAnalyzer,
  type AnalyzerFactory,
  type AnalyzerInfoInput,
  type CreateAnalyzerOptions,
  type RegisterInfo,
  type LoadContext,
  type MadmomAssets,
  type MadmomOptions,
  type ModelOptions,
  type ModelSpec,
  type NativeArray,
  type NoncommercialAcknowledgement,
  type OrtModule,
  type OrtSession,
  type OrtTensor,
  type PreparedAudio,
  type RunOptions,
  type SoxrOptions,
} from "./define";
