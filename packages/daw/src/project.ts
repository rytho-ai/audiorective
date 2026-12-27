/** The Project model and its pure helpers. Loads without a DOM or AudioContext. */
export { Project, MidiClip, audioClipTimeMap, instrumentDevice } from "./model";
export {
  normalizeClipWarp,
  placeClipWarp,
  shiftClipWarp,
  splitClipWarp,
  warpBeatToSource,
  warpChangePoints,
  warpContentBeat,
  warpedSourceAt,
  warpSourcePerBeat,
  warpSourceToBeat,
} from "./clip-warp";
export type { AudioClipWarp, WarpChangePoint, WarpLoop, WarpMarker } from "./clip-warp";
export { MAX_RATE, MIN_BEATS, MIN_RATE, MIN_REGULAR, MIN_SPAN, REGULAR_TOL, beatGridTempo, gridWeakness, warpFromBeats } from "./warp-from-beats";
export type { GridWeakness, WarpFromBeatsOptions, WarpFromBeatsRefusal, WarpFromBeatsResult } from "./warp-from-beats";
export { defineExtension, defineOperation } from "./extensions";
export type {
  ExtensionDefinition,
  ExtensionSummary,
  JsonSchema,
  JsonValue,
  Mutable,
  OperationInfo,
  ProjectExtension,
  ProjectOperation,
  ProjectOperations,
} from "./extensions";
export type {
  ProjectMidiData,
  MidiTimeBase,
  ProjectOptions,
  ProjectContent,
  ProjectTrack,
  ParameterLane,
  ProjectClip,
  ProjectAudio,
  ProjectMarker,
  ProjectMidiEvent,
  AudioClipBase,
  AudioClipOptions,
  AudioClip,
  AudioClipSource,
  AudioClipStretch,
  AudioClipStretchInit,
  ClipWarpInit,
  AudioSourceSpan,
  AudioClipGainAutomation,
  PcmAudioSource,
  MediaAudioSource,
  PcmAudioClip,
  MediaAudioClip,
  TrackKind,
  BusRole,
  TrackRouting,
  ProjectSend,
  NewDevice,
  DeviceRole,
  ProjectDevice,
  WebClapDevice,
} from "./model";
export type {
  AddMidiClipEdit,
  AddNotesEdit,
  AddSceneEdit,
  AddTrackEdit,
  BeatRange,
  ClearSlotEdit,
  ClipGainPointEdit,
  CopyRangeEdit,
  CopyToArrangementEdit,
  CopyToSlotEdit,
  DuplicateClipEdit,
  DuplicateSceneEdit,
  EditClipSelector,
  EditNotesEdit,
  EditPosition,
  EditSceneRef,
  EditSlotRef,
  EditTrackRef,
  MakeClipUniqueEdit,
  MarkerEdit,
  MoveClipEdit,
  MoveDeviceEdit,
  MoveSceneEdit,
  MoveSlotClipEdit,
  NewNoteEdit,
  ProjectClipQuery,
  HistoryEntrySummary,
  ProjectClipSummary,
  ProjectEditOperation,
  ProjectEditReceipt,
  ProjectEditSongPart,
  ProjectEditRejection,
  ProjectEditRequest,
  ProjectOverview,
  ProjectSlotClipSummary,
  ProjectVersion,
  RemoveClipEdit,
  RemoveDeviceEdit,
  RemoveNotesEdit,
  RemoveSceneEdit,
  RemoveTrackEdit,
  RenameSceneEdit,
  ResizeClipEdit,
  RippleDeleteEdit,
  SecondsRange,
  SetAudioClipEnvelopeEdit,
  SetAudioClipGainAutomationEdit,
  SetClipLoopEdit,
  SetClipNameEdit,
  SetClipWarpEdit,
  SetClipSourceRangeEdit,
  SetEffectSidechainEdit,
  SetMarkersEdit,
  SetMasterVolumeEdit,
  SetMidiClipEdit,
  SetTempoChangesEdit,
  SetTimeSignatureChangesEdit,
  SetTitleEdit,
  SetTrackEffectsEdit,
  SetTrackGeneratorEdit,
  SetTrackMacroValueEdit,
  SetTrackMutedEdit,
  SetTrackNameEdit,
  SetTrackColorEdit,
  MoveTrackEdit,
  SetTrackPanEdit,
  SetTrackEffectPresetEdit,
  SetTrackRoutingEdit,
  SetTrackSoloEdit,
  SetTrackTuningEdit,
  SetTrackSamplerEdit,
  SetTrackVolumeEdit,
  SetTuningEdit,
  SetVolumeAutomationEdit,
  SetParameterAutomationEdit,
  ParameterPointEdit,
  SetControllerLaneEdit,
  SetDeviceParameterEdit,
  ControllerPointEdit,
  SplitClipEdit,
  TimeRange,
  VolumePointEdit,
} from "./project-edits";
export type { SamplerZone, SamplerZoneInput, TrackSampler, TrackSamplerInput, TrackSamplerSummary } from "./track-sampler";
export type { ClipTimeMap, ClipStretchAnchor } from "./clip-time-map";
export { clipGainAt, normalizeClipEnvelope, unityClipEnvelope } from "./clip-envelope";
export type { ClipEnvelope } from "./clip-envelope";
export type {
  EffectSlot,
  FilterSlot,
  CompressorSlot,
  DelaySlot,
  LimiterSlot,
  ReverbSlot,
  EqSlot,
  CustomSlot,
  RackSlot,
  EffectDefinition,
  EffectInstance,
  EffectParameter,
  EffectSlotBase,
  EffectMacroMapping,
  EffectMacroParameter,
  EffectMacroSettings,
  EffectPreset,
} from "./effect-preset";
export { effectMacroRange, defineEffect, rackSlot } from "./effect-preset";
export {
  effectDeviceId,
  splitEffectDeviceId,
  mixerDeviceId,
  splitMixerDeviceId,
  generatorDeviceId,
  splitGeneratorDeviceId,
} from "./device-parameters";
export { SIDECHAIN_TAPS, checkTrackLoops } from "./sidechain";
export type {
  RoutingVerdict,
  SidechainChoice,
  SidechainInputs,
  SidechainRefusal,
  SidechainSource,
  SidechainSources,
  SidechainTap,
  TrackSidechain,
} from "./sidechain";
export { patchDeviceId, splitPatchDeviceId, DEFAULT_PATCH_VOICES, MAX_PATCH_VOICES } from "./rack-patch";
export { MAX_ROUTE_DEPTH, noModulation, splitRouteTarget } from "./modulation";
export type { ModulationRoute, TrackModulation } from "./modulation";
export type { PatchState, TrackPatch, TrackPatchInput } from "./rack-patch";
export { defineGenerator, GENERATOR_WINDOW_BEATS, GENERATOR_MAX_NOTE_BEATS } from "./generator";
export type {
  GeneratorDefinition,
  GeneratorParameter,
  GeneratorRequest,
  GeneratorSong,
  GeneratorSongNote,
  GeneratedNote,
  TrackGenerator,
} from "./generator";
export type { DeviceParameter, DeviceParameterRecord } from "./device-parameters";
export { tuningFrequency } from "./tuning";
export type { Tuning } from "./tuning";
export { TempoMap } from "./tempo-map";
export type { TempoChange } from "./tempo-map";
export { controllerMax, controllerSampleBeats, controllerExpressions } from "./controller-lane";
export { controllerRestValue } from "@audiorective/midi";
export type { ControllerLane, ControllerPoint, ControllerExpression } from "./controller-lane";
export { MeterMap } from "./meter-map";
export type { TimeSignatureChange } from "./meter-map";
export { AudioMedia, AudioMediaWriter } from "./media";
export type { AudioMediaStorage, AudioMediaChunk, AudioMediaSpan } from "./media";
export { ProjectSession, sessionFor } from "./session";
export type { SessionScene, SessionSlot } from "./session";
export { importMidiFile, exportMidiFile } from "./midi-file";
export type { MidiFileImport, MidiFileImportOptions, MidiFileExportOptions } from "./midi-file";
