---
title: DAW project, runtime and DAWproject
---

`@audiorective/daw` owns a small audio/MIDI project and stores it as a `.dawproject` ZIP. It has four entries and a convenience root:

| Entry                          | Owns                                                                                                                                                                                                | Environment                            |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `@audiorective/daw/project`    | `Project`, `MidiClip`, `sessionFor` (the Session grid), tempo map, `AudioMedia`, clip envelope (`ClipEnvelope`, `normalizeClipEnvelope`, `unityClipEnvelope`, `clipGainAt`) and `ClipStretchAnchor` | Node.js and browser, no `AudioContext` |
| `@audiorective/daw/selection`  | `selectionFor`, `selectionsOf`, `releaseSelection`, `ProjectSelection`: the shared selection and one per named writer. Pure, outside the file and undo                                              |
| `@audiorective/daw/dawproject` | The `.dawproject` codec: `openDawProject`, `openDawProjectBlob`, `saveDawProject`, `saveDawProjectTo`                                                                                               | Node.js and browser, no `AudioContext` |
| `@audiorective/daw/runtime`    | `Workspace`, `scheduleClipEnvelope`; borrows a caller-owned `AudioContext`, schedules the project through Clock and hosts WebCLAP devices. It does not import the codec                             | Browser                                |
| `@audiorective/daw`            | Re-exports all four and adds `openWorkspace`, `saveWorkspace`, `saveWorkspaceTo`                                                                                                                    | Browser                                |

A project-file tool imports only `daw/project` and `daw/dawproject`; it loads no runtime, clock or host. Headless playback of a `Project` the caller already holds imports `daw/runtime` and never loads the codec. The root entry joins the two for apps that open and save files around a running `Workspace`. Widgets render the project and recorders capture takes; `daw` and `widgets` never import each other, so the app wires them.

## Method index

Signatures of the public methods, copied from the built `.d.ts` and grouped by job; the linked section explains each group. `Project`, `ProjectSession` and the helpers import from `@audiorective/daw` (Node-safe pure entries: `/project` and `/dawproject`; browser: `/runtime`). `clip.midi` is a MIDI clip's note list (`edit(draft => ...)`, `setNotes`, `notes.value`). `TimeRange` is `{ startBeat, endBeat }` or `{ startSeconds, endSeconds }`; options not spelled out are in the linked section. A `time` is project seconds for audio clips and beats for MIDI clips.

**Tracks and devices** ([Live browser workspace](#live-browser-workspace), [Page-made instruments](#page-made-instruments)). `Project`:

```ts fragment: signature listing copied from the declarations, not runnable code
new Project(options?: ProjectOptions)
tracks: readonly ProjectTrack[]                         // tracked
addTrack(name: string, kind: TrackKind, options?: { id?, volume?, muted?, solo?, pan?, busRole?, color? }): ProjectTrack
removeTrack(trackId: string): void                      // add and remove join project.edit history
setTrackName(trackId: string, name: string): void
setTrackColor(trackId: string, color: string | null): void  // "#rrggbb" or null
moveTrack(trackId: string, index: number): void             // position in project.tracks after the move
addDevice(trackId: string, device: { kind: "webclap", pluginId, name, vendor, version, bundleUrl, id?, state?, parameters? }): WebClapDevice
setDeviceState(deviceId: string, bytes: Uint8Array): void
setDeviceParameter(deviceId: string, parameterId: string, value: number): void  // joins project.edit history; a plug-in or a built-in effect
moveDevice(deviceId: string, index: number): void
removeDevice(deviceId: string): void
```

**Clips** ([Arrange clips](#arrange-clips-and-mix-tracks), [Linked clips](#linked-clips), [Loop a clip](#loop-a-clip)). `Project`:

```ts fragment: signature listing copied from the declarations, not runnable code
addAudioClip(trackId: string, audio: ProjectAudio, time: number, options?: AudioClipOptions): AudioClip
addAudioMediaClip(trackId: string, media: AudioMedia, time: number, options?: AudioClipOptions & { startFrame?, frameCount? }): MediaAudioClip
addMidiClip(trackId: string, data: ProjectMidiData, time: number, options?: { id?, name?, linkedTo? }): MidiClip
addMidiTake(trackId: string, take: MidiTake, time?: number): MidiClip
moveClip(clipId: string, trackId: string, time: number): void
duplicateClip(clipId: string, time: number, options?: { trackId?, linked? }): ProjectClip
resizeClip(clipId: string, edges: { start?: number; end?: number }): ProjectClip
splitClip(clipId: string, offset: number): readonly [ProjectClip, ProjectClip]
removeClip(clipId: string): void
rippleDelete(range: TimeRange, options?: { crossfade?: boolean | number }): void
setClipLoop(clipId: string, loop: BeatRange | SecondsRange | null): void
setClipSourceRange(clipId: string, range: { start: number; end: number }): ProjectClip
clipRecording(clipId: string): AudioClipSource & { duration: number }
clipName(clipId: string): string | undefined
setClipName(clipId: string, name: string): void
linkedClips(clipId: string): readonly ProjectClip[]
makeClipUnique(clipId: string): ProjectClip
findClips(query?: ProjectClipQuery): readonly ProjectClipSummary[]
```

`project.tracks[].clips` and `session.clipAt(slot)` are `ProjectClip = AudioClip | MidiClip`, discriminated by `clip.kind` (`"audio"` or `"midi"`). Narrow with `if (clip.kind === "midi")` on one variable (a second call such as `clipAt(slot)?.kind` does not narrow the first), or take the typed slot readers below.

**Clip audio** ([Clip volume and fades](#clip-volume-and-fades), [Pitch-preserving clip stretch](#pitch-preserving-clip-stretch)):

```ts fragment: signature listing copied from the declarations, not runnable code
project.setAudioClipEnvelope(clipId: string, settings: ClipEnvelope): AudioClip
project.setAudioClipGainAutomation(clipId: string, points: readonly AutomationPoint[]): AudioClip
project.applyAudioClipStretch(expected: AudioClip, ratio: number, rendered?: ProjectAudio, warp?: readonly ClipStretchAnchor[]): AudioClip
workspace.prepareAudioClipStretch(clipId: string, ratio: number, processor?, options?: { signal?, anchors? }): Promise<PreparedClipStretch>
workspace.auditionAudioClip(clipId: string, options?: { range?: { start: number; end: number } }): Promise<void>
workspace.stopClipAudition(): void
workspace.auditionRange(range: LoopRange, options?: { trackIds?: readonly string[] }): Promise<void> // audio and MIDI tracks
workspace.stopRangeAudition(): void
workspace.auditionPosition(): { kind: "range" | "clip"; seconds: number } | null // where the running audition is
```

**Session** ([Session scenes and clip slots](#session-scenes-and-clip-slots), [Clip Launcher](#clip-launcher)). `sessionFor(project: Project): ProjectSession`, then:

```ts fragment: signature listing copied from the declarations, not runnable code
scenes: readonly SessionScene[]                         // tracked; { id, name }
clipAt(slot: SessionSlot): ProjectClip | null           // slot = { trackId, sceneId }
midiClipAt(slot: SessionSlot): MidiClip | null          // null for empty, audio or unknown
audioClipAt(slot: SessionSlot): AudioClip | null
addScene(options?: { name?: string; afterSceneId?: string }): SessionScene
renameScene(sceneId: string, name: string): void
removeScene(sceneId: string): void
moveScene(sceneId: string, index: number): void
duplicateScene(sceneId: string, options?: { afterSceneId?: string }): SessionScene
setMidiClip(slot: SessionSlot, data: ProjectMidiData, options?: { name?: string }): MidiClip
setAudioClip(slot: SessionSlot, audio: ProjectAudio, options?: { name?: string }): AudioClip
moveClip(from: SessionSlot, to: SessionSlot): void
clearSlot(slot: SessionSlot): void
copyToSlot(clipId: string, slot: SessionSlot, options?: { linked?: boolean }): ProjectClip
copyToArrangement(slot: SessionSlot, options: { trackId?, atBeat?, atSeconds?, linked? }): ProjectClip
sceneBeats(sceneId: string, options?: { atBeat?: number }): number  // tracked; longest slot clip, a bar when empty
```

On `Workspace`: `session: ReadonlyCell<ClipLauncher>` and `sessionClip(trackId: string, clipId: string): Clip | null`.

**History** ([Edit a project as one undoable step](#edit-a-project-as-one-undoable-step)). `Project`:

```ts fragment: signature listing copied from the declarations, not runnable code
edit<T>(label: string, action: () => T, options?: { author?: string }): T
applyEdits(request: ProjectEditRequest): ProjectEditReceipt   // request.author?: string
undo(options?: { author?: string; expectedVersion?: ProjectVersion }): ProjectEditReceipt
redo(options?: { author?: string; expectedVersion?: ProjectVersion }): ProjectEditReceipt
clearHistory(): void
overview(): ProjectOverview
cells: { revision, version: ReadonlyCell<ProjectVersion>, history: ReadonlyCell<{ undo?, redo? }>, historyEntries: ReadonlyCell<readonly HistoryEntrySummary[]>, content }
snapshot(): Project
dispose(): void
```

**Tempo, meter and markers** ([Tempo and arrangement time](#tempo-and-arrangement-time)). `Project`:

```ts fragment: signature listing copied from the declarations, not runnable code
bpm: number                                             // tempo at beat 0
tempoMap: TempoMap
setTempoChanges(changes: readonly TempoChange[]): void  // { beat, bpm }
signature: readonly [number, number]                    // time signature at beat 0; tracked
meterMap: MeterMap                                      // bar arithmetic: beatToBar(beat), barToBeat(bar), ceilToBar(beat), barBeatsAt(beat), signatureAtBeat(beat)
setTimeSignatureChanges(changes: readonly TimeSignatureChange[]): void  // { beat, numerator, denominator }
clipTimeSeconds(clip: ProjectClip, localTime?: number): number
markers: readonly ProjectMarker[]
setMarkers(markers: readonly ProjectMarker[]): void
findMarker(query: { name: string; occurrence?: number }): ProjectMarker | undefined
title: string
setTitle(title: string): void
```

**Mixer** ([Mixer buses and sends](#mixer-buses-and-sends), [Effects](#effects), [Track and master levels](#track-and-master-levels)). On `Project`; a running `Workspace` plays every one of them:

```ts fragment: signature listing copied from the declarations, not runnable code
setTrackVolume(trackId: string, volume: number): void
setTrackMuted(trackId: string, muted: boolean): void
setTrackSolo(trackId: string, solo: boolean): void
setTrackPan(trackId: string, pan: number): void
setTrackRouting(trackId: string, routing: TrackRouting): void
setTrackSendGain(trackId: string, busId: string, gain: number): void   // a direct send-level write: no Undo step or version outside an edit
setTrackEffects(trackId: string, effects: readonly EffectSlot[]): void
setTrackGenerator(trackId: string, settings: TrackGenerator | null): void   // a generated MIDI track (Generated tracks)
setTrackMacroValue(trackId: string, macroId: string, value: number): void
setMasterVolume(volume: number): void
```

**Tuning** ([Tuning tables](#tuning-tables)). On `Project` and `ProjectTrack`; the function is pure:

```ts fragment: signature listing copied from the declarations, not runnable code
tuning: Tuning | null                                         // the song's table; null = 12-TET, A4 = 440 Hz; tracked
track.tuning: Tuning | null                                   // a track's own table; null = follow the song's
setTuning(tuning: Tuning | null): void                        // operation setTuning
setTrackTuning(trackId: string, tuning: Tuning | null): void  // operation setTrackTuning
tuningFrequency(tuning: Tuning | null, key: number): number   // the Hz playback gives a key
```

**Saved sampler** ([Sampler saved in the song](#sampler-saved-in-the-song)). On `Project` and `ProjectTrack`:

```ts fragment: signature listing copied from the declarations, not runnable code
track.sampler: TrackSampler | null                                       // { zones: SamplerZone[] }; null = none; tracked
setTrackSampler(trackId: string, sampler: TrackSamplerInput | null): void  // operation setTrackSampler
```

**Patches** ([Patches on tracks](#patches-on-tracks)). On `Project`, `ProjectTrack` and `Workspace`; `rackSlot` and `patchDeviceId` are pure, `moduleEffect` is runtime:

```ts fragment: signature listing copied from the declarations, not runnable code
track.patch: TrackPatch | null                                           // { patch, parameters, voices }; null = none; tracked
setTrackPatch(trackId: string, patch: TrackPatchInput | null): void      // a MIDI track's patch instrument
editPatch(target: { trackId: string; slotId?: string }, patch: Patch, parameters?: readonly DeviceParameterRecord[]): void  // a rack insert (slotId) or the instrument
rackSlot(options: { id: string; patch: Patch; parameters?: readonly DeviceParameterRecord[]; enabled?: boolean; wet?: number }): RackSlot
patchDeviceId(trackId: string): string                                   // the instrument's device ID, "<trackId>::patch"
moduleEffect(type: ModuleType, options?: ModuleEffectOptions): EffectDefinition
workspace.patchRack(target: { trackId: string; slotId?: string }): Rack | undefined
workspace.exposePatchParameter(target: { trackId: string; slotId?: string }, ref: string, exposed?: boolean): void
workspace.moduleCatalog: Catalog                                         // the module types a patch can name
```

**Modulation** ([Modulators on a track's effects](#modulators-on-a-tracks-effects)). On `Project`, `ProjectTrack` and `Workspace`:

```ts fragment: signature listing copied from the declarations, not runnable code
track.modulation: TrackModulation                                        // { patch: Patch, routes: ModulationRoute[] }; tracked
addTrackModulator(trackId: string, modulator: { type: string; id?: string; params?: Record<string, ParamValue> }): string
removeTrackModulator(trackId: string, modulatorId: string): void
setTrackModulatorParam(trackId: string, modulatorId: string, param: string, value: ParamValue): void
addTrackModulationRoute(trackId: string, route: { from: string; to: string; depth?: number }): void
removeTrackModulationRoute(trackId: string, from: string, to: string): void
setTrackModulationDepth(trackId: string, from: string, to: string, depth: number): void
editModulation(trackId: string, patch: Patch): void                      // what the modulators' rack hands over
setTrackModulation(trackId: string, modulation: TrackModulation): void
workspace.modulationRack(trackId: string): Rack | undefined
workspace.modulationProblems(trackId: string): readonly string[]
workspace.effectModulation(trackId: string, slotId: string, parameterId: string): EffectModulationReading | undefined
```

Volume, parameter, clip-gain and controller points take an optional `curve` from -1 to 1 on a `"linear"` point (0 is straight and is not stored, a `curve` on a `"hold"` point is dropped, a value outside the range throws `RangeError`): `apply_edits` accepts it, `read_automation` returns it only for a bent segment, and ripple delete and `copyRange` carry a cut bend on (within 1% of the range), playback follows it through seek, loop and live edits. `curve` is stored in the saved project JSON state like `shape`. `Project` only: `setVolumeAutomation(trackId: string, points: readonly AutomationPoint[]): void`, `setParameterAutomation(deviceId: string, parameterId: string, points: readonly AutomationPoint[]): void` ([parameter automation](#parameter-automation) of effects, plug-ins and the mixer), `setControllerLane(trackId: string, lane: ControllerLane): void` ([MIDI controller lanes](#midi-controller-lanes)), `setTrackEffectPreset(trackId: string, preset: EffectPreset): void`, `masterVolume: number`. `Workspace` only, to read and borrow: `trackMacroValue(trackId: string, macroId: string): Readable<number> | undefined`, `trackMacroAutomation(trackId: string, macroId: string): AutomationTarget | undefined`, `trackMixerOutput(trackId: string): AudioNode | undefined`, `trackEffectOutput(trackId: string): AudioNode | undefined`, `trackFilterResponse(...)`, `cells.levels: ReadonlyCell<WorkspaceLevels>`.

**Workspace: playback and sync** ([Live browser workspace](#live-browser-workspace), [Apply Project edits to the live graph](#apply-project-edits-to-the-live-graph), [Mount playback controls](#mount-playback-controls)):

```ts fragment: signature listing copied from the declarations, not runnable code
Workspace.create(context: AudioContext, project: Project, options?: WorkspaceOptions): Promise<Workspace>
workspace.project: Project                              // read-only; workspace.open replaces the song
workspace.play(): Promise<void>
workspace.pause(): void
workspace.stop(): void
workspace.seek(seconds: number): void
workspace.position: number                             // project seconds
workspace.duration: number                              // project seconds
workspace.transport: Clock                              // beats: transport.timeline, attach, refresh
workspace.loop: WorkspaceLoop                           // setRegion, setEnabled
workspace.arrangement: Cell<boolean>                    // false: Session only
workspace.player: WorkspacePlayer                       // for mountPlayer
workspace.flush(): Promise<void>
workspace.sync(): Promise<void>                         // structural rebuild; see cells.needsSync
workspace.editStatus(version: ProjectVersion): Promise<PlaybackEditStatus>
workspace.renderSettled(): Promise<void>
workspace.addWebClapDevice(trackId: string, bundleUrl: string, options?: { pluginId?: string }): Promise<WebClapDevice>
workspace.host(deviceId: string): WebClapHost | undefined
workspace.deviceParameters(deviceId: string): readonly DeviceParameter[]   // tracked; a plug-in, a built-in effect or a track's generator
workspace.generatedNotes(trackId: string, range: BeatRange): readonly GeneratedNote[]   // the notes a generated track plays in a range; see Generated tracks
workspace.suspendAutomation(target: { deviceId: string; parameterId: string }): () => void   // lets direct writes be heard over a lane; returns resume; see Parameter automation
workspace.open(source: Uint8Array | Blob | Project, options?: WorkspaceOpenOptions): Promise<void>
workspace.checkpoint(): Promise<Project>
workspace.setPitchMute(trackId: string, pitch: number, muted: boolean): void   // silence one pitch of a MIDI track in playback; see Mute and solo a pitch
workspace.setPitchSolo(trackId: string, pitch: number, solo: boolean): void
workspace.clearPitchFilters(trackId?: string): void
workspace.playNote(trackId: string, note: LiveNoteInput, options?: { when?: number }): LiveNote   // a live note through the track's strip; see Play a live note
workspace.releaseNotes(trackId: string): void           // release the live notes a track holds
workspace.resetLoudness(): void                                                 // start a new master loudness measurement; see Track and master levels
workspace.cells: { needsSync, error, warnings, latency, pitchFilters, session, auditioningClip, auditioningRange, levels }
```

**Save, open, render, exchange** ([Save and reopen a project](#save-and-reopen-a-project), [Render a session, export WAV](#render-a-session-export-wav), [Exchange with other DAWs](#exchange-with-other-daws)). Root functions:

```ts fragment: signature listing copied from the declarations, not runnable code
openWorkspace(context: AudioContext, source: Uint8Array | Blob, options?: WorkspaceOptions): Promise<Workspace>   // bytes, Blob or File
saveWorkspace(workspace: Workspace, options?: SaveWorkspaceOptions): Promise<Uint8Array>
saveWorkspaceTo(workspace: Workspace, destination: WritableStream<Uint8Array>, options?: SaveWorkspaceOptions): Promise<void>
saveDawProject(project: Project): Uint8Array            // pure, Node-safe
saveDawProjectTo(project: Project, destination: WritableStream<Uint8Array>): Promise<void>
openDawProject(bytes: Uint8Array): OpenDawProjectResult // { project, warnings }
openDawProjectBlob(blob: Blob): Promise<OpenDawProjectResult>
portabilityReport(project: Project, warnings?: readonly string[]): PortabilityReport
renderMixRange(workspace: Workspace, options: MixRangeOptions): Promise<MixRangeResult>
renderSession(workspace: Workspace, options: RenderSessionOptions): Promise<RenderSessionResult>
exportAudioFallbackTo(workspace: Workspace, destination: WritableStream<Uint8Array>, options?: AudioFallbackOptions): Promise<void>
importMidiFile(project: Project, bytes: Uint8Array, options?: { tempo?: "file" | "song" }): { tracks, tempoMapUsed: "file" | "song", warnings }   // pure, daw/project
exportMidiFile(project: Project, options?: { ppq?, runningStatus? }): Uint8Array                                                                  // pure, daw/project
importAudioFiles(workspace: Workspace, files: readonly (Blob | File | { name, bytes })[], options?: { atBeat? }): Promise<{ tracks, sampleRate }>   // daw/runtime
renderStems(workspace: Workspace, options?: { range?, tailSeconds?, includeMix?, includeMaster?, expectedVersion?, signal?, onProgress? }): Promise<StemsResult>                       // daw/runtime
sessionFor(project: Project): ProjectSession
selectionFor(project: Project, writer?: string): ProjectSelection
selectionsOf(project: Project): ReadonlyCell<Readonly<Record<string, ProjectSelectionState>>>
releaseSelection(project: Project, writer: string): boolean
defineExtension<T>(definition: { id, version?, defaultValue, validate?, summary? }): ExtensionDefinition<T>   // then project.extension(def)
defineOperation<Args, Result>(operation: ProjectOperation<Args, Result>): ProjectOperation<Args, Result>   // then project.operations
```

`renderMixRange` takes `{ expectedVersion, range: TimeRange, trackIds?, prerollSeconds?, seamBeats?, signal? }`; `renderSession` takes `{ scenes: readonly string[], expectedVersion?, tailSeconds?, signal? }`. Both resolve to `{ status: "rendered", audio: PCMData, durationSeconds, peakDbFS, loudnessLUFS, warnings, ... }` or a non-rendered status such as `conflict`; `warnings` lists the custom inserts that passed dry (see [A render passes a missing effect dry](#a-render-passes-a-missing-effect-dry)).

## Save and reopen a project

```typescript
import { Project } from "@audiorective/daw/project";
import { saveDawProject, openDawProject } from "@audiorective/daw/dawproject";

import type { MidiTake } from "@audiorective/midi";
import type { ProjectAudio } from "@audiorective/daw/project";

declare const take: MidiTake; // from @audiorective/midi/web MidiRecorder.stop()
declare const audioTake: ProjectAudio; // from @audiorective/recorder AudioRecorder.stop()
const project = new Project({ title: "Demo", bpm: 120, signature: [4, 4] });
const keys = project.addTrack("Keys", "midi");
const mic = project.addTrack("Mic", "audio");

// `take` comes from @audiorective/midi/web MidiRecorder.stop().
// `audioTake` comes from @audiorective/recorder AudioRecorder.stop().
const midiClip = project.addMidiTake(keys.id, take, 2); // placed at project beat 2
project.addAudioClip(mic.id, audioTake, 1); // placed at 1 second
midiClip.midi.edit((notes) => {
  notes[0].pitch = 65;
});

const bytes = saveDawProject(project);
const { project: reopened, warnings } = openDawProject(bytes);
const notes = reopened.tracks[0].clips[0];
if (notes.kind === "midi") {
  const events = notes.playbackEvents(); // `beat` from the clip's start, still needs your synth/Clock
}
project.dispose();
reopened.dispose();
```

A MIDI clip is always in **beats** (quarter notes): `MidiClip.time` is its position in project beats, `duration` is its length in beats, and note and event times are beats from the clip's start. Audio clips are placed in project seconds. `addMidiTake(trackId, take, time?)` takes the clip position in project beats and defaults to `take.startBeat` (0 when the recorder had no playing clock). A `MidiTake` already carries its notes, duration and non-note messages in beats from its start, so no tempo conversion happens; `RecordedAudio.startFrame/startTime` and `MidiTake.startTime` are absolute AudioContext capture positions, and Project does not infer arrangement placement from them. `MidiClip.midi` is the `MidiClip` of `@audiorective/midi` that owns the editable notes: read `clip.midi.notes.value`, change them with `clip.midi.edit(draft => ...)` or `setNotes(notes)` (selection belongs to the app, not the project). `MidiClip.duration` is the clip length in beats; it changes only through the project's clip operations (`resizeClip`, `splitClip`), which replace the clip, and notes that extend beyond it are cut at playback. `Project.tracks`, `tempoMap`, `markers` and `title` are tracked reads: an effect or `useValue` that reads one re-runs after every `Project` edit, and each read returns the current immutable snapshot. `MidiClip.time` is tracked as well.

`addAudioClip` copies the take's Float32 PCM. `saveDawProject` writes it as interleaved 32-bit float WAV in the ZIP, preserving sample values. The caller can use `Project.setVolumeAutomation(trackId, points)` for a track-volume curve; points use project seconds and `"linear"`/`"hold"` shapes: a point's `shape` is how the value goes on to the next point (`"linear"` ramps to it, `"hold"` keeps this value until it), so the last point has none and is stored as `"hold"`; a clip gain curve follows the same rule. In a `.dawproject` file the point after it carries that shape as its `interpolation` (the value arrives that way, as Bitwig Studio reads it), which the codec converts both ways. Workspace applies that curve on a separate gain stage so mute, solo and static track volume remain independent. In-memory clips reuse a cached `AudioBuffer` for the same PCM channel window. Moving a clip or changing its envelope retains that buffer. Treat in-memory `AudioClip.channels` as borrowed, read-only PCM: mutating its typed arrays in place bypasses Project revisions and the cache.

### Tempo and arrangement time

`Project.tempoMap` converts musical beats to project seconds and back. `Project.bpm` is the tempo at beat zero. `setTempoChanges` replaces the tempo map: an entry at beat 0 sets the starting tempo, and without one the starting tempo stays. The running Workspace automatically rebases Clock's absolute AudioContext tempo events. Await `workspace.flush()` when a following operation depends on the change. `Workspace.position`, `seek`, audio clips, markers and track-volume automation use **project seconds**. MIDI clips use **beats**, unless a clip is made `timeBase: "seconds"` (see [MIDI clips in seconds](#midi-clips-in-seconds)).

Time signatures work the same way in beats: `project.signature` is the one at beat 0 and `setTimeSignatureChanges([{ beat, numerator, denominator }])` replaces the list (an entry at beat 0 sets the starting signature; the denominator is a power of two). A change starts a new bar where it sits, so a change inside a bar cuts that bar short. `project.meterMap` does the bar arithmetic that does not depend on tempo: `beatToBar(beat)` returns `{ bar, beatInBar, barStart }` (bars count from 1, `beatInBar` in quarter-note beats), `barToBeat(bar)`, `ceilToBar(beat)` and `barBeatsAt(beat)`. Changes are saved as `Arrangement/TimeSignatureAutomation` and are part of `project.edit` history. The live Workspace's clock counts bars (`"1m"` quantization) in the starting signature; the later changes are in the Project, not the clock.

```typescript
project.setTempoChanges([{ beat: 4, bpm: 60 }]); // 120 BPM until beat 4, then 60 BPM
await workspace.flush();
project.tempoMap.beatToSeconds(8); // 6 seconds
project.tempoMap.secondsToBeat(4); // beat 6
project.tempoMap.snapSeconds(4.4); // 4 seconds, the nearest beat
```

Create MIDI material with `project.addMidiClip(trackId, { duration: 4, notes }, startBeat)` or `project.addMidiTake(trackId, take, startBeat)`. MIDI follows the tempo map: tempo edits stretch its placement, note endpoints and controllers together, while audio clips stay anchored in seconds. `project.clipTimeSeconds(clip, localTime?)` maps a clip's native position plus offset (seconds for audio, beats for MIDI) to project seconds for arrangement drawing and `workspace.duration`. `setTempoChanges` replaces the full list and requires unique positive beats and positive finite BPM values. `Project.snapshot()` carries the map. DAWproject stores audio in a seconds `Clips` lane and MIDI in a beats `Clips` lane with beat content (`vel` is the note velocity 0..1), plus beat-based `Arrangement/TempoAutomation` with `hold` points. The importer also accepts a seconds-unit MIDI lane from another application and converts it to beats through the file's tempo map. It rejects unsupported tempo curves rather than dropping them.

## Long audio takes and media ownership

For a long take, stream `AudioRecorder` chunks to `AudioMediaWriter` backed by browser OPFS (`createOpfsAudioMediaWriter`, exported from `daw/runtime` because it needs browser storage; `AudioMedia` and `AudioMediaWriter` stay in `daw/project`), then add the returned `AudioMedia` to `Project`. `createOpfsAudioMediaWriter(sampleRate, channelCount)` takes the context's sample rate in Hz and a `channelCount` that must equal the recorder's channel count (the file holds interleaved 32-bit floats, so another count reads back with the wrong length and layout). The project stores a frame window and leaves the File with the caller-owned media object. Splitting, trimming and duplicating these clips retain windows into the same file rather than copying the full PCM. This sharing applies while the project and its source media remain open. DAWproject export writes each clip's retained audio window to its WAV entry. After reopening, that entry is the clip's available source: audio outside the exported window is absent, and split clips do not retain a shared full-take asset. Keep the original recording separately if later untrimming beyond those exported windows is required. Playback reads two-second chunks and waveform views can use `await media.peaks(startFrame, frameCount)` for a bounded display summary.

```typescript
import type { AudioRecorder } from "@audiorective/recorder";
import type { ProjectTrack } from "@audiorective/daw/project";

declare const recorder: AudioRecorder;
declare const track: ProjectTrack;
declare const measuredInputLatencySeconds: number;
declare function showError(error: unknown): void;
import { createOpfsAudioMediaWriter } from "@audiorective/daw/runtime";

const writer = await createOpfsAudioMediaWriter(context.sampleRate, 1);
const anchor = workspace.takeAnchor();
try {
  const recording = recorder.record({ onChunk: (chunk) => writer.writeChunk(chunk) });
  void recording.catch(showError); // failures can arrive before the Stop click
  // Later, after the user stops recording:
  const span = await recorder.stop({ result: "span" }); // same span as recording
  const media = await writer.finish(span);
  project.addAudioMediaClip(track.id, media, workspace.takePosition(anchor, span, measuredInputLatencySeconds));
  await workspace.flush();
  // Keep `media` while clips or undo history refer to it. After closing that project:
  // await media.dispose(); // deletes this temporary OPFS take
} catch (error) {
  await writer.abort();
  throw error;
}
```

The completed span's `dropouts` field is optional: a healthy take omits it, so inspect `span.dropouts?.length` or `span.dropouts ?? []`.

`AudioMedia.pending` is `true` for the media of a clip read from a compressed file in an opened `.dawproject` that no decoder has read yet (see [Save and reopen a project](#save-and-reopen-a-project)); `readFrames` and `peaks` reject for it.

`AudioMedia.peaks(startFrame, frameCount)` resolves to `{ min: Float32Array, max: Float32Array, duration: number }`. Pass that complete summary directly to the waveform; its `peaks` alternative takes a `Float32Array`, not another summary object. The frame range comes from the current clip's retained media window. File-backed audio clips expose `clip.media`, `clip.startFrame` and `clip.frameCount` directly. They are not nested under a `source` field. Re-read the current clip from `project.tracks` after a split, trim or reopen:

```typescript
import { mountWaveform } from "@audiorective/widgets/waveform";

const clip = project.tracks.flatMap((track) => track.clips).find((clip) => clip.id === clipId);
if (clip?.kind === "audio" && clip.media) {
  const data = await clip.media.peaks(clip.startFrame, clip.frameCount);
  const waveform = mountWaveform(container, { data });
  // Dispose this view when removing it; it does not own clip.media.
}
```

When the app opens a microphone for this take, release that microphone if later setup (`connect` or `recorder.ready`) fails, as well as after completion. Keep a borrowed microphone alive; its creator handles final disposal.

`AudioMediaWriter` accepts a caller-owned `AudioMediaStorage` as an alternative to OPFS. The storage must write in order and return a readable `Blob` or `File` on finish. `AudioMedia` reads interleaved little-endian float32 frames; `dispose()` releases only storage made by its writer. The application retains `AudioMedia` while any clip or undo entry borrows it. The demo removes its temporary OPFS takes when a project closes; an interrupted browser session can leave temporary files in site storage.

`saveWorkspaceTo` stays a primitive because it owns the order checkpoint, then `expectedVersion` check, then stream, and aborts the destination when either of the first two fails; an app that skips the abort leaves the picked file's stream open. Use `await saveWorkspaceTo(workspace, writableStream)` or `saveDawProjectTo(project, writableStream)` to write a DAWproject ZIP without assembling the whole take or archive in a `Uint8Array`. This stream writes stored ZIP entries with CRC and size in every local header; it reads media twice and stops before classic ZIP's 4 GiB archive boundary. The demo uses a native save-file picker when the browser offers one; its download fallback and `saveWorkspace(workspace)` materialize the full ZIP in memory. Reopen from a `Blob` or `File` with `openWorkspace(context, blob, options)` for a running workspace, or `openDawProjectBlob(blob)` for a project alone, which retains WAV media as Blobs. The synchronous `saveDawProject(project)` accepts in-memory clips only and throws `Project file-backed audio needs saveDawProjectTo().` for a song that holds file-backed audio or archive entries (such as a file opened from a Blob), so no entry is ever dropped; `saveWorkspace(workspace)` streams such a song into memory itself. Each float WAV is limited by RIFF's 4 GiB length field. Both open paths verify the ZIP directory, entry sizes and CRCs before opening a project. The streaming import collects Blob parts under the browser's Blob storage policy, so actual disk versus memory use depends on the browser.

## Arrange clips and mix tracks

`Project.moveClip(clipId, trackId, time)` moves a clip on a matching track using that clip's unit (seconds for audio, beats for MIDI). MIDI moves retain the same `MidiClip.midi` for an open editor. `duplicateClip(clipId, time, trackIdOrOptions?)` takes a track ID or `{ trackId?, linked? }`, uses the source clip's unit and makes a new ID (an independent copy unless `linked`, see [Linked clips](#linked-clips)); `removeClip(clipId)` removes it. `splitClip(clipId, offset)` uses a **clip-local** position (seconds for audio, beats for MIDI). `resizeClip(clipId, { start?, end? })` moves a clip's edges to **absolute timeline positions** in the clip's unit, like `moveClip`; an omitted edge stays. Audio stays aligned in time, so moving the left edge earlier reveals earlier audio from the recording and moving it later trims. Both audio edges must stay inside the recording (`start >= clip.time - clip.sourceOffset`, `end <= clip.time - clip.sourceOffset + clip.sourceLength`), otherwise it throws and changes nothing. A MIDI clip stays aligned the same way and nothing is deleted: a start edge moves `time` and `sourceOffset` together, the end edge moves `duration`, and moving an edge back out reveals the same notes again (see [MIDI clip windows](#midi-clip-windows)); it may reach into empty content, and its `time` stays at or after 0. A moved edge has no fade; an unmoved edge keeps its fade. The clip keeps its ID and name and the edit is one `project.edit` step. `setClipSourceRange(clipId, { start, end })` instead points a clip at part of its content while `clip.time` stays: the duration becomes `end - start`. An audio clip takes recording seconds, the same fade rule applies (a fade survives only at an edge whose recording position did not move) and the range must lie inside the recording (`0 <= start < end <= clip.sourceLength`); a MIDI clip takes content beats, any finite `start < end`, and keeps its notes. On a looped clip the range is the new loop and the point the clip starts from, and the clip keeps its `time`, `duration` and fades; on a time-stretched clip it is in seconds of the stored (stretched) audio and keeps the ratio, so it can only narrow the clip (see [Edit a clip in detail](#edit-a-clip-in-detail)). A time-stretched clip may shrink, but extending it throws: set its ratio to 1 first. The left split clip keeps the original ID. Audio boundaries round to samples. `splitClip` on a MIDI clip makes two independent clips that each keep all the notes (the left keeps the original ID); `resizeClip` and `setClipSourceRange` keep the clip's `midi` object, so an open editor stays valid but must re-read the clip's `time`, `duration` and `sourceOffset`. These operations replace the clip object and do not rewrite stored note positions when tempo changes. Rename with `setTitle(title)` and `setTrackName(trackId, name)`, or remove a whole track with `removeTrack(trackId)`. Structural edits update `Project.cells.revision` (note edits through `MidiClip.midi` are in `Project.cells.content`); read `Project.tracks` again after an edit. `Project.setMarkers([{ time, name }, ...])` stores sorted, unique section markers in project seconds; `Project.markers` exposes the current snapshot. DAWproject stores these under standard arrangement `Markers`.

A track has a `color` (`#rrggbb`, stored lowercase, or `null` for none: the default) and a place in `project.tracks`. `project.setTrackColor(trackId, color | null)` sets or clears the colour; anything that is not `#rrggbb` throws a `RangeError` and changes nothing. `project.moveTrack(trackId, index)` puts the track at `index` of `project.tracks` as it stands after the move (0 is first; the others shift). The master is not in the list; audio, MIDI and bus tracks all move, and routing, sends and sidechains follow track IDs, so a move changes only the order. An `index` that is not an integer from 0 to `tracks.length - 1` throws a `RangeError` (it is refused, not clamped), and the same position is no change. Both are tracked, join the surrounding `project.edit` as one Undo step, and carry the author like `setTrackName`; Undo of a move puts the track back after its own neighbour and is refused (`conflict`) when someone else has reordered the tracks since. The agent operations are `setTrackColor { trackId, color }` and `moveTrack { trackId, index }`, and `addTrack` takes an optional `color`; `read_project` lists each track's `color` (empty for none).

```typescript
const lead = project.addTrack("Lead", "midi");
project.edit("Colour and reorder", () => {
  project.setTrackColor(lead.id, "#E5484D"); // stored as "#e5484d"
  project.moveTrack(lead.id, 0); // first in project.tracks
});
project.applyEdits({
  expectedVersion: project.cells.version.value,
  label: "Clear the colour",
  ops: [{ type: "setTrackColor", trackId: lead.id, color: null }],
});
```

The colour and the order are saved in the `.dawproject` file: `Track` `color` is written when set and read back, and the tracks are written in `project.tracks` order and read in file order. A file `color` that is not `#rrggbb` is not carried (the file keeps it) and is listed in the open warnings.

Tracks have `muted`, `solo` and `pan` (`-1` left, `0` center, `1` right), alongside linear `volume`. Use `Project.setTrackMuted`, `setTrackSolo` and `setTrackPan`; a running `Workspace` applies each in the task turn that made the edit (no `flush()` needed for the sound to change), and a burst of fader moves is applied in order without a click. Solo follows the graph to and from a bus, and mute wins over solo. Each track and bus is an `@audiorective/effects` `Channel` strip; the runtime writes `Project` values into its params and the project stays the only owner.

### Mute and solo a pitch

A drum track plays kick, snare and hat on one track, and the mixer's mute and solo silence all of it. `workspace.setPitchMute(trackId, pitch, muted)` and `workspace.setPitchSolo(trackId, pitch, solo)` silence single pitches of a MIDI track for playback (`pitch` is a MIDI key, 0 to 127). A muted pitch never sounds; while any pitch of the track is soloed, only the soloed pitches do; mute wins over solo, as it does on tracks. `workspace.clearPitchFilters(trackId?)` removes one track's pitches, or every track's.

```typescript
workspace.setPitchMute(trackId, 38, true); // the snare goes silent
workspace.setPitchSolo(trackId, 36, true); // only the kick sounds (the snare stays muted)
workspace.cells.pitchFilters.value; // { [trackId]: { muted: [38], solo: [36] } }, pitches ascending
```

It is a live mixer control, not song content, and is classified as `setTrackMuted` is when written directly: nothing is saved in the `.dawproject` file, no Undo step is made and `project.cells.version` and `cells.revision` do not move. `workspace.cells.pitchFilters` (tracked; `{}` while nothing is filtered, a new object each time a row changes) holds the state, `open()` replaces it with `{}`, and `WorkspaceOptions.pitchFilters` starts a Workspace with some. Track IDs that are not MIDI tracks throw.

The notes are dropped as they are scheduled, so the sound of the instrument is untouched: a note-on of a filtered pitch is never sent to the sampler or plug-in. It applies to Arrangement clips, a generator's notes, Session clips and the notes a clip edit starts under the playhead. Changing a filter while the song plays releases the notes of the pitches that just fell silent at once (note-offs on the track's instrument), and the look-ahead is asked again, so a note already queued is withdrawn and the change is heard within a tick. Unmuting is heard from the next note; a note that was dropped does not start late. With a tuning table, a pitch is matched to the semitone its key is sent at.

Offline renders follow the filter: `renderMixRange`, `renderStems` and `renderSession` render the live Workspace's current filters, so a render sounds what is heard. `exportAudioFallbackTo` is a copy of the song for another DAW and does not apply them. Pass a Workspace through [`stepGridModel`'s `filters` option](./widgets-advanced.md#step-grid-over-a-midi-clip) to drive the filter from a step grid's M and S buttons.

### Play a live note

An on-screen keyboard, Web MIDI input or a pad hit plays into a track with `workspace.playNote(trackId, note, options?)`. The note sounds on whatever the track plays, chosen as playback chooses (its first WebCLAP device, else its `WorkspaceOptions.instruments` entry, else its saved sampler), and so passes the track's inserts, pan, sends, group, mute and solo, moves `cells.levels.tracks[trackId]`, and follows the saved sampler's `chokeGroup`. It works while the song is stopped and while it plays, and nothing is recorded or saved: recording is the app's job.

```typescript
const held = workspace.playNote(trackId, { pitch: 60, velocity: 0.9 }); // now; { when } is an audio-context time
held.noteOff(); // release now; noteOff(when) schedules it
workspace.playNote(trackId, { pitch: 42 }).noteOff(workspace.context.currentTime + 0.05); // a pad hit
workspace.releaseNotes(trackId); // release every live note the track holds
```

`note` is `{ pitch (0 to 127), velocity? (0 to 1, default 0.8), detune? (cents), expression? (curves in seconds from the start), channel? (0 to 15 for a plain note) }`. The track's tuning table (`track.tuning ?? project.tuning`) is applied as playback applies it: the nearest semitone is sent and the remainder is added to `detune`. A sampler plays `detune` and `expression` itself; a plug-in receives them as MPE on a channel of its own, so several bent notes can sound together.

A pitch silenced by `setPitchMute` or `setPitchSolo` makes no sound, as in playback, and its returned note is inert. The track's mute and solo are not checked: they act on the strip, so a muted track plays silently and shows no level. Live notes are released by `noteOff`, `releaseNotes`, a transport stop, pause or seek, a change of the track's instrument (a device added or removed, a new saved sampler) and `dispose()`; calling `noteOff` after one of these does nothing. Throws for a disposed Workspace, an unknown or non-MIDI track, a track with no instrument, and a bad pitch, velocity, channel or time.

### Edit a clip in detail

To let a user choose which part of a recording a clip plays, show the clip's **whole recording** in the toolkit's selector with the current window selected, audition the selection, then apply. `project.clipRecording(clipId)` returns the whole recording in the shape clips use: in-memory `channels` or file-backed `media` (`startFrame` 0 and all `frameCount` frames), plus `sampleRate` and `duration` seconds. It works for timeline and Session slot clips, shares the clip's data (no copy) and is a tracked read. A MIDI clip or an unknown ID throws. A time-stretched clip's recording is the stretched audio it stores.

`workspace.auditionAudioClip(clipId, { range: { start, end } })` plays that part of the recording (recording seconds, the unit of `sourceOffset` and of the selector's selection) through the same audition path, replacing any running audition. The range plays raw: the clip's fades, gain automation, stretch and loop do not apply, and it may reach outside the clip's window. It must satisfy `0 <= start < end <= recording.duration`.

```typescript
import { WavePlayer } from "@audiorective/player";
import { mountWaveformSelector } from "@audiorective/widgets";
import type { AudioClip } from "@audiorective/daw";

// Double-click on a clip: open the editor on a dedicated player that only draws the recording.
async function openClipEditor(clip: AudioClip, root: HTMLElement) {
  const recording = project.clipRecording(clip.id);
  const channels = recording.media ? await recording.media.readFrames(0, recording.frameCount) : recording.channels;
  const buffer = new AudioBuffer({ length: channels[0].length, sampleRate: recording.sampleRate, numberOfChannels: channels.length });
  channels.forEach((channel, index) => buffer.copyToChannel(channel as Float32Array<ArrayBuffer>, index));
  const player = new WavePlayer(context);
  await player.load(buffer);
  // Recording seconds equal player seconds: the player loads the buffer unstretched.
  player.setSelection({ start: clip.sourceOffset, end: clip.sourceOffset + clip.duration });
  const selector = mountWaveformSelector(root, { player, controls: false });
  const close = () => {
    workspace.stopClipAudition();
    selector.dispose();
    player.dispose();
  };
  return {
    audition() {
      const range = player.cells.selection.value;
      if (range) void workspace.auditionAudioClip(clip.id, { range }); // the part of the recording, through master volume
    },
    apply() {
      const selection = player.cells.selection.value;
      if (selection) project.edit("Set clip range", () => void project.setClipSourceRange(clip.id, selection));
      close();
    },
    cancel: close,
  };
}
```

The player and selector are the editor's own; disposing them leaves the clip, the project and its media untouched. `setClipSourceRange` keeps `clip.time`, so the clip stays where it sits on the timeline and plays the chosen part of the recording from there.

### Linked clips

`project.duplicateClip(clipId, time, { trackId?, linked: true })` makes a MIDI clip that **shares the source's notes**. The copy has its own ID, position, length, window (`sourceOffset`), name and loop, but `clip.midi.edit` or `setNotes` on any clip of the group changes all of them, as one Undo step inside `project.edit`; playback and offline renders hear the edit on every placement without `needsSync`. The group shares the whole timeline content, notes and the clip's non-note MIDI events (as a DAWproject `reference` does), so `addMidiClip(trackId, data, time, { linkedTo })` ignores the `notes` and `events` in `data` and uses the source's; only `duration` and `sourceOffset` are its own. Undo or redo that would rewrite notes shared with a clip outside the step returns `conflict` and changes nothing when that clip was edited since. Only MIDI clips link (an audio clip cannot share content), and a copy made by `copyRange` or `duplicateScene` is always independent. A group can span the timeline and Session slots: `sessionFor(project).copyToArrangement(slot, { atBeat, linked: true })` places a slot clip on the timeline sharing its notes, and `copyToSlot(clipId, slot, { linked: true })` puts a linked copy of a timeline or slot clip in a slot (see [Session scenes and clip slots](#session-scenes-and-clip-slots)). A pattern stored in a scene and placed linked on the timeline is edited once; `renderSession`, live Session playback and the timeline all hear the edit. `addMidiClip(..., { linkedTo })` takes a slot clip's ID too.

- `project.linkedClips(clipId)` returns the other clips sharing this clip's notes (timeline clips first in track and time order, then Session slot clips in scene and track order), empty when it is not linked; the ID may be a timeline or slot clip. It is a tracked read. `overview()` shows the same as `linkedTo: string[]` on a clip in `tracks` and in `session`, and `findClips()` on timeline clips; it is omitted when the clip is not linked.
- `project.makeClipUnique(clipId)` (a timeline or slot clip) gives that clip its own copy of the notes it has now; the rest of its group stays linked. It does nothing for a clip that is not linked. The `applyEdits` operation is `{ type: "makeClipUnique", clip }`.
- `resizeClip` (either edge), `setClipSourceRange`, `setClipLoop`, `moveClip` and `removeClip` keep the clips linked: each member has its own `time`, `duration`, `sourceOffset` and loop over the shared content, so no edit of a window needs `makeClipUnique`. `splitClip` makes independent copies of the notes for both pieces; `rippleDelete` does the same wherever it splits a clip, and a `copyRange` copy is always independent. `editNotes` edits reach every placement.
- `.dawproject` saves write the group's notes once, in the first clip's `<Notes id>`, and every other clip as `<Clip reference="…"/>` with no content of its own (each keeps its own `playStart`, `playStop` and loop); opening resolves each `reference` back to one shared note list, so a reopened project keeps its groups. Files from other programs that use `reference` on beats-time MIDI clips open the same way.

### Edit a project as one undoable step

`project.overview()` returns a JSON-safe summary with the current `version`: the tracks with their timeline clips, and `session`, the scenes in order, each with the clips of its filled slots (`id`, `name?`, `kind`, `trackId`, `trackName`, `duration` and its `unit`, seconds for audio and beats for MIDI; a MIDI clip also lists `sourceOffset` and its `loop`). `project.findMarker({ name, occurrence })` and `project.findClips({ trackId, trackName, range, relation })` locate content; ranges are half-open beats. Pass the version you read to `applyEdits`:

```typescript
const { version } = project.overview();
const receipt = project.applyEdits({
  expectedVersion: version,
  label: "Repeat chorus, late vocal",
  ops: [
    { type: "copyRange", range: { startBeat: 32, endBeat: 48 }, atBeat: 48, placement: "insert", as: "chorus" },
    { type: "moveClip", clip: { fromCopy: "chorus", trackName: "Vocals" }, position: { byBeats: 1 } },
  ],
});
if (receipt.status === "applied") project.undo({ expectedVersion: receipt.version });
```

The request is plain JSON. Operations run in order and publish together. `status: "conflict"` means the Project changed since `expectedVersion`; `status: "rejected"` carries a `code` and the failing `opIndex`. Neither changes the Project. `copyRange` with `placement: "insert"` opens room at `atBeat` on every track: later clips, tempo changes, markers and volume automation move later and keep their musical position, and a clip crossing `atBeat` is split. `applyEdits` rejects a request whose final arrangement puts a clip it moved, resized or created (`moveClip`, `duplicateClip`, `addMidiClip`, `copyToArrangement`, the pieces of `copyRange`) on top of another clip, so adjacent clips can move together in any order; `rippleDelete` overlaps the pieces it joins for its crossfade on purpose. A position may give `atBeat`, `atSeconds` or both when they name the same moment at the tempo map as it is at that step (within 1e-6 s); both that disagree are rejected, so put tempo changes first in `ops`. The `applied` receipt also lists `changedTracks`, `removedTracks`, `changedScenes` (scenes that stay and were renamed or moved in the order, with the scenes beside the move; filling or clearing a slot is a clip in `created`, `changed` or `removed`), `removedScenes` and `song` (any of `"tempo"`, `"timeSignature"`, `"markers"`, `"title"`, `"masterVolume"`), each empty when nothing of that kind changed; a whole-list operation (`setTempoChanges`, `setTimeSignatureChanges`, `setMarkers`, `setVolumeAutomation`, `setTrackEffects`, `setTrackRouting`) that gets the list the Project already has changes nothing. A receipt's `copies[as]` maps each source clip to its copy. An operation with a field its type does not take (`{ type: "moveClip", clip, position, by: 2 }`) is rejected with `invalid-operation` naming the allowed fields, instead of being ignored.

**Notes.** Three operations change the notes of a MIDI clip (timeline or Session slot), in content beats (the beats of `clip.midi.notes`; see [MIDI clip windows](#midi-clip-windows)). They join the request's one undo step, and a stale `expectedVersion` is a `conflict` like any other:

- `{ type: "addNotes", clip, notes: [{ pitch, start, duration, velocity? }] }`: `pitch` is an integer 0 to 127, `start` is 0 or more, `duration` is more than 0, `velocity` is 0 to 1 (default 0.8). IDs are generated and reported in the receipt: `receipt.createdNotes` has one `{ clipId, ids }` per `addNotes` operation, with `ids` in the order of that operation's `notes` (empty when the request adds none).
- `{ type: "removeNotes", clip, noteIds }`: an ID the clip lacks rejects with `note-not-found`.
- `{ type: "editNotes", clip, notes: [{ id, pitch?, start?, duration?, velocity? }] }`: an omitted field stays; an entry that changes nothing is rejected.

Linked clips share notes, so an edit reaches every placement. A note outside the clip's window is still editable; it just does not play.

**Every edit has an operation.** Each public editing method of `Project` and `ProjectSession` has a JSON operation of the same name (`type` is the method name; fields are its parameters, with positions named `atBeat` or `atSeconds`): clips (`splitClip`, `duplicateClip`, `removeClip`, `moveClip`, `setClipLoop`, `addMidiClip`, `setClipName`, `setAudioClipEnvelope`, `setAudioClipGainAutomation`), tracks and mixer (`addTrack`, `removeTrack`, `setTrackName`, `setTrackVolume`, `setTrackMuted`, `setTrackSolo`, `setTrackPan`, `setTrackRouting`, `setTrackEffects`, `setTrackEffectPreset`, `setTrackMacroValue`, `setMasterVolume`, `setVolumeAutomation`, `setControllerLane`, `setTrackTuning`, `setTrackSampler`), the song (`setTitle`, `setTuning`, `setTempoChanges`, `setTimeSignatureChanges`, `setMarkers`), devices (`removeDevice`, `moveDevice`) and the Session grid (`addScene`, `renameScene`, `moveScene`, `removeScene`, `duplicateScene`, `setMidiClip`, `moveSlotClip`, `clearSlot`, `copyToSlot`, `copyToArrangement`). The methods that need PCM, plug-in bytes or are not edits have none; [MCP](./mcp.md#coverage-method-to-operation) lists each with its reason and every operation's fields.

**Clip selector.** The `clip` field of an operation is an object, never a bare ID string, and takes exactly one of two forms: `{ clipId: "<id>" }` for an existing timeline or slot clip, or `{ fromCopy: "<as name>", trackId?, trackName?, name? }` for the clips an earlier operation made with `as` (the optional fields narrow the match and are not allowed with `clipId`). Example: `{ type: "moveClip", clip: { clipId: "c1" }, position: { atBeat: 8 } }`. Anything else rejects with `Edit needs a clip selector such as { clipId: "…" }.`

**A request that changes nothing.** `applyEdits` returns `status: "applied"` with no `id`, empty change lists and the same `version`, and records no history entry: a volume set to its current value or a clip moved to its own position leaves `cells.version` and history as they were, so another writer holding that version is not in conflict. `apply_edits` reports it as `noop`.

**Naming what a request makes.** An operation that makes clips, tracks or scenes takes `as: "name"`. A later step selects the clips as `{ fromCopy: "name" }` in `clip`, and a track or scene as `{ fromCopy: "name" }` in `trackId` or `sceneId`, so one request can add a track, put a MIDI clip on it and add notes. The receipt has `createdTracks` and `createdScenes` (`[{ id, as? }]` in operation order) next to `created`, `createdNotes` and `copies`.

**Overlaps.** Clips on one track may overlap: `addAudioClip`, `addMidiClip`, `moveClip`, `duplicateClip`, `resizeClip` and `splitClip` never reject one, and playback and renders sound every clip (layered placements and `rippleDelete`'s `crossfade` rely on it). Only an `applyEdits` request rejects a clip it moved, resized or created that ends on another clip in the final arrangement (`code: "overlap"`), because an agent's JSON request is checked before it is published; audio positions that round to the same frame are not an overlap. A page that wants the same guard on direct calls checks the neighbours' `time` and `duration` (or `project.findClips({ trackId, range })`) before calling.

`{ type: "rippleDelete", range, crossfade? }` removes a time range from the whole song, where `range` is a `TimeRange`: `{ startBeat, endBeat }` or `{ startSeconds, endSeconds }`, half-open. Call it directly as `project.rippleDelete(range, { crossfade })`; unlike single-step Project methods it is always one step: on its own it records one Undo step labelled "Ripple delete" and a failure part-way changes nothing; inside an open `project.edit` it joins that step, and that edit rolls it back if the error leaves the callback. Every clip after the range moves earlier by its length, in the clip's own unit (audio by seconds, MIDI by beats; a range in one unit converts to the other through the tempo map as it was before the edit). A clip across the start keeps the part before it, a clip across the end keeps the part after it, a clip across both becomes two clips, and a clip inside it is removed, all through `splitClip`, `resizeClip` and `removeClip`, so ids, names, untouched fades and the whole recording behind each audio clip stay. Markers inside the range are removed and later ones move earlier. Tempo changes inside it are dropped, later ones move earlier by the beats, and the tempo in effect at the range's end applies from its start, so the music after the cut keeps its tempo and lands at exactly `oldSeconds - length`. Track volume automation drops the points inside the range, moves later ones earlier and adds a point at the range's start with the curve's value at its old end. Clip gain automation is source-relative and stays. `crossfade` (`true` for a short 5 ms crossfade, `false` or omitted for a hard cut, or a length in seconds) overlaps the audio pieces that meet at the range's start, centred on the join: the left piece's end extends by half and the right piece's start moves earlier by half into the real recording, and `fadeOut` and `fadeIn` are set to the overlap. A side with less hidden audio shrinks the overlap to twice what the smaller side can give. MIDI is not crossfaded. Inside `project.edit` the cut joins that Undo step; called alone it changes content without one, and through `applyEdits` it is one labelled step. An invalid range or crossfade throws and changes nothing (`applyEdits` rejects with `invalid-operation`).

`project.edit(label, () => { ... })` groups synchronous calls to the clip, note, tempo, marker, volume-automation and Session grid methods into one edit, and rolls them all back if the callback throws. It is the entry for gestures that need PCM or other non-JSON data. Project methods called outside `edit` or `applyEdits` apply immediately but are not recorded in undo. The mixer value setters (`setTrackVolume`, `setTrackPan`, `setTrackMuted`, `setTrackSolo`, `setTrackMacroValue`, `setDeviceParameter` and `setMasterVolume`) are the one case with a second rule: called directly, outside an edit, they make no Undo step and no new `project.cells.version` (a running Workspace still applies them and `cells.revision` still advances); inside `edit` or `applyEdits` they are part of that edit and the version advances. So an edit that sets the same value overwrites a direct move without a conflict. Everything the song holds joins the step: clips, notes, tempo, meter, markers, scenes, devices, volume automation, adding and removing tracks (with their clips, devices, volume automation and the routes that pointed at a removed bus), and the mixer (title, master volume, tuning tables, track name, volume, mute, solo, pan, routing, inserts and macros). Undo of a step returns `conflict` when a later change touched what the step edited (a clip, device or route on a track it would take away, an ID it would give back, or a mixer value it set).

`project.undo()` and `project.redo()` step through one history shared by every caller, up to 50 edits; `project.cells.history` holds the next labels. Undo returns `conflict` and leaves the Project alone when a later change touched what that edit changed. An unrelated change, such as a fader move, does not block it, and a mixer edit is judged per value: an edit that set a track's level conflicts with a later change to that level only, not with a later mute, macro or insert change on the same track, which Undo leaves in place (the same for the title and the master level). Passing `expectedVersion` makes any later change to the song a conflict. `project.cells.version` covers structure and note edits and every mixer change made inside an edit; a mixer value written directly (a fader, pan, mute, solo, macro, device parameter or master level moved outside `edit` and `applyEdits`) does not advance it, so a continuous fader sweep does not make another writer's `expectedVersion` stale. Capturing live plug-in state during a save does not advance it either.

### Several writers on one song

Several people and agents can work on one `Project` in one page. Each names itself as an `author`: `project.edit(label, action, { author })` and `applyEdits({ ..., author })` record it on the history entry (a non-empty string, trimmed; anything else is `invalid-request` from `applyEdits` and a `RangeError` from `edit`). An edit without an author is the person's, as before. Every applied receipt carries the entry's `id` (opaque, stable through undo and redo) and its `author`. `project.cells.historyEntries` is a tracked list of `{ id, label, author?, side }`, JSON-safe: the steps that can be undone, newest first, then the steps that can be redone, newest first (`side` is `"undo"` or `"redo"`). `cells.history` still holds only the next undo and redo labels. Authors are history only: they are not saved in the file, and not in `cells.version`.

`project.undo({ author })` and `project.redo({ author })` take that author's newest entry on the stack, wherever it sits, so one writer takes back its own work without touching the others' later edits. Without `author` they take the top entry as always. An entry undone out of order goes to the top of the redo stack. It follows the same conflict rule as the top entry: the step must still be the last word on everything it touched, so a later edit that touched the same clip, note list, mixer value, track or song setting makes it a `conflict` and nothing changes; edits above it that touched other things stay as they are and stay undoable. An author with no entry on that stack gets `nothing-to-undo` or `nothing-to-redo`. Two cases are refused with `conflict` instead of risking a wrong state: an out-of-order step that added or removed a track that an edit above it also used (it would take that edit's work with it or bring the track back without it), and one involving a file's kept content (a `rippleDelete` or inserting `copyRange` on a song opened from a `.dawproject` that keeps content the model does not carry), whose moves only compose in stack order; undo those from the top. A new edit clears the redo stack, as before.

The scope is one `Project` in one page. There is no merging across machines and no locking: writers share the history, the version and the conflict rules above.

### Loop a region

`workspace.loop` repeats a beat range on the audio clock:

```typescript
workspace.loop.setRegion({ startBeat: 16, endBeat: 32 }); // bars 5-8 in 4/4, half-open
workspace.loop.setEnabled(true);
workspace.loop.cells.enabled.subscribe((on) => button.setAttribute("aria-pressed", String(on)));
```

The wrap is sample-accurate and does not depend on the main thread. Audio clips and file-backed media are cut at the region's edges, tempo changes inside it repeat, volume automation restarts with it, and a MIDI note still held at the end gets its note-off, with changed controllers restored. A note that began before the region's start is not retriggered at a wrap. A controller with no value before the region keeps its last value across the wrap, except sustain and pitch bend, which reset. `setRegion` and `setEnabled` apply while playing without restarting what is sounding. Playback before the region runs into it, and a seek past its end plays on. `workspace.position` stays inside the region while it repeats. `takePosition` places a take by the loop that was playing when its anchor was captured. `workspace.transport` keeps counting continuous beats, so read `position` for the arrangement location.

The loop is playback state: it is not saved, not in undo, and not in exports or `renderMixRange`.

### Share what is selected

`selectionFor(project)` from `@audiorective/daw/selection` returns the one shared `ProjectSelection` of that Project, so separate views and agent tools share it by passing the Project; it is the person's. `selection.state` is a tracked cell of `{ trackId, clipIds, openClipId, noteIds, range, pointer }`, plain JSON. Change it with `selectClips`, `toggleClip`, `selectTrack`, `selectRange`, `openClip`, `selectNotes`, `point` and `clear`. It is outside the file, undo and `project.cells.version`. Deleted content leaves the selection by itself and stays out even if an undo restores it. Zoom, scroll and tools stay in the app, and the playhead stays on `Workspace`.

**One selection per writer.** `selectionFor(project, "ann")` returns the selection of the writer named `"ann"` (non-empty, trimmed; created on first use, the same object for the same name afterwards), with the same API, pruning and exclusions as the shared one, and `selection.writer` is that name (`null` on the shared one). Writers do not see each other's selections. `selectionsOf(project)` is a tracked cell of every named writer's state keyed by name; the shared selection is not in it. A writer stays listed, even with an empty selection, until `releaseSelection(project, "ann")` removes it (it returns `false` when that writer had none); a later `selectionFor` with that name starts empty. Deleted content leaves every writer's selection. An agent tool set built with `author` keeps its own selection here (see [MCP](./mcp.md)).

**A live pointer per writer.** `selection.point({ trackId, beat })` records where that writer is pointing on the timeline: a track lane, or the ruler with `trackId: null`, at a finite project beat >= 0. `point(null)` clears it. It lives in the same tracked `state` as `state.value.pointer` (`null` by default), so `selectionsOf` and every subscriber see it, and it is never saved, not undoable and not part of `project.cells.version`. It is independent of the selected content, and setting an equal pointer does not notify. `clear()` clears it too, and removing its track sets it to `null`. An unknown track ID or a beat that is not finite and >= 0 throws a `RangeError` and changes nothing. `point` is cheap (it checks the track ID and allocates one frozen value) but does not throttle: an app that updates it on every mouse move may throttle itself.

```ts fragment: app event wiring, with the app's own hit test and drawing
const mine = selectionFor(project, "ann");
lanes.addEventListener("pointermove", (event) => {
  const { trackId, beat } = laneAt(event); // the app's own hit test; trackId is null over the ruler
  mine.point({ trackId, beat });
});
lanes.addEventListener("pointerleave", () => mine.point(null));

// Draw everyone else's pointer.
effect(() => {
  for (const [name, { pointer }] of Object.entries(selectionsOf(project).value))
    if (name !== "ann" && pointer) drawCursor(name, pointer.trackId, pointer.beat);
});
```

### Check an edit before handing it back

Clips can have a non-unique name, saved as the standard DAWproject clip name. Read it with `project.clipName(clipId)`, set it with `project.setClipName(clipId, name)` or a `setClipName` operation, and filter with `findClips({ name })` or a `fromCopy` selector. Renaming never touches playback.

`renderMixRange(workspace, { expectedVersion, range, trackIds, prerollSeconds, seamBeats, includeMaster })` renders a range of the full mix (`{ startBeat, endBeat }` or `{ startSeconds, endSeconds }`; seconds convert to beats through the live tempo map) offline, through every device and effect, without interrupting playback. It returns stereo PCM with `peakDbFS`, BS.1770 `loudnessLUFS` and `loudness` (`{ integratedLUFS, truePeakDbTP, samplePeakDbFS }`, the [loudness measurement](./analysis.md#loudness) of that PCM; `peakDbFS` and `loudnessLUFS` equal its `samplePeakDbFS` and `integratedLUFS`), or `status: "conflict"` when the version moved. `prerollSeconds` warms delays and reverbs and is discarded. The default is 2 seconds, or back to the first MIDI clip when that is earlier, because held notes and controllers need their history. A shorter explicit value returns `historyTruncated: true`. Each entry of `seams` compares the step at a beat with the 50 ms around it; `hasClick` also fires for a hard attack placed exactly on that beat.

`includeMaster: false` returns the sum before the master stage (the master volume; the song has no master effects), default `true`. Use it for a bounce: render a track or a few with `trackIds`, add the PCM as an audio clip, and it plays at the level of its source through the master, instead of being attenuated by the master volume twice. Peak, loudness and seams measure the PCM returned.

`trackIds` renders only those tracks, to hear or measure one part alone. Each selected track sounds through its own devices, instruments, inserts, volume, pan and automation, the bus it outputs to and the master, so the PCM equals a live solo of the same tracks (within 1e-6 of the live capture). It follows the solo rule of the mixer: send returns (effect buses a selected track feeds) are included, selecting a bus also brings in the tracks that feed it, a muted track stays silent (mute wins over solo), and the project's own solo flags are ignored for that render. `peakDbFS`, `loudnessLUFS` and `seams` measure the sum of the tracks that sound. The live Project, its version and playback are untouched. A muted or soloed pitch of a MIDI track ([Mute and solo a pitch](#mute-and-solo-a-pitch)) is silent in the render as it is live. An empty list or an id that is not a track throws a `RangeError`.

### Render a session, export WAV

`renderSession(workspace, { scenes, expectedVersion?, tailSeconds?, signal? })` renders Session scenes offline, back to back, through the same mix as `renderMixRange` (track volume, pan, mute and solo, sends, effects, devices, instruments, master). `scenes` is a list of scene IDs in play order and may repeat (`[b, b, b, b]`, `[a, a, b, c]`). The Arrangement is not heard, the song is not changed and live playback is not interrupted; the render runs on a copy, so no second Project or Workspace is needed. It returns `{ status: "rendered", version, audio, durationSeconds, starts, peakDbFS, loudnessLUFS }`, where `audio` is stereo PCM from the first scene's start, `starts` holds the second where each entry of `scenes` begins, and `status: "conflict"` comes back when `expectedVersion` is given and the version moved. `tailSeconds` (default 2) lets reverbs and delays ring out after the last scene.

Scenes follow the rule of the live `playChain`, so an export equals what the chain plays: each scene starts where the previous one ends and lasts as long as its longest slot clip (a bar when no slot has a clip), which puts scenes on bar lines when the clips are whole bars. A clip shorter than its scene repeats until the scene ends, as a launched clip loops; an empty slot is silent for that scene. Track volume automation applies as under a live chain with `workspace.arrangement.value = false`: it follows the song time counted from 0, while the Arrangement's clips are not heard.

`encodeWav` (from `@audiorective/core`) turns any rendered PCM into a file; see [Encode WAV](./core-pcm.md#encode-wav).

```ts
import { sessionFor } from "@audiorective/daw/project";
import { encodeWav } from "@audiorective/core";
import { renderSession } from "@audiorective/daw/runtime";

const [verse, chorus] = sessionFor(project).scenes;
const result = await renderSession(workspace, { scenes: [verse.id, verse.id, chorus.id] });
if (result.status === "rendered") {
  const url = URL.createObjectURL(encodeWav(result.audio, { bitDepth: 24 }));
  const link = Object.assign(document.createElement("a"), { href: url, download: "song.wav" });
  link.click();
  URL.revokeObjectURL(url);
}
```

`renderMixRange` returns the same `audio`, so `encodeWav(result.audio)` bounces an arrangement range the same way.

### A render passes a missing effect dry

A render builds a Workspace of its own from the live one's `deviceOptions`, so it meets the same missing pieces live playback meets. Each case behaves as follows.

| Missing piece                                                                                                                                                 | Live playback                                                     | `renderMixRange`, `renderStems`, `renderSession`                                                                           | `exportAudioFallbackTo`                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| A custom effect with no definition in `WorkspaceOptions.effects`, a `create` that fails, an effect that fails to load, or an automation lane it cannot follow | The slot passes dry audio; one line in `workspace.cells.warnings` | Same: the slot passes dry, and the line comes back in the result's `warnings` (once, even when the render took two passes) | Refuses with `Workspace audio fallback has unresolved devices: …` |
| A WebCLAP device with no bundle, a different CLAP ID in its bundle, or a bundle that fails to load                                                            | The device is skipped; one line in `cells.warnings`               | Refuses with `… has unresolved devices: …`, because the audio would silently lack the plug-in                              | Refuses                                                           |
| A track's generator that `WorkspaceOptions.generators` does not list                                                                                          | The track plays its clips only; one line in `cells.warnings`      | Refuses with `… has unresolved devices: …`                                                                                 | Refuses                                                           |

`result.warnings` on `renderMixRange` and `renderSession` holds one sentence per dry slot, for example `Track "Lead" insert "fuzz": effect "myapp.fuzz" has no definition in this Workspace.`; on `renderStems` it follows the silent-stem sentences. The MCP `listen` tool and `export_stems` report them too. Tell the person: the render is the song without that effect. The audio fallback export promises a complete backup of what the song sounds like, so it keeps refusing instead of delivering a file that quietly lacks an effect; give the Workspace the definition and export again.

`await workspace.editStatus(version)` waits for queued edits and returns `"applied"`, `"needs-sync"`, `"failed"` or `"superseded"`. `saveWorkspace(workspace, { expectedVersion })` and `saveWorkspaceTo(workspace, destination, { expectedVersion })` refuse to write a Project that has moved on.

### Apply Project edits to the live graph

Workspace batches edits made directly to its Project and applies changes to clips, tempo, mixer settings, volume automation, routes, built-in inserts and hosted patch state. It can also add or remove a bus with no new hosted device while preserving other tracks and transport.

- Use `await workspace.flush()` when the caller must wait for application, such as before inspecting a new bus node or triggering a newly added clip. Observe `workspace.cells.error` for application errors. `flush()` rejects with the failed edit's cause.
- Observe `workspace.cells.needsSync.value` when adding or removing ordinary tracks. Call `await workspace.sync()` to rebuild the graph and stop transport at the current position. Existing audio nodes and hosts remain loaded until the rebuild. Changes to the hosted device list of tracks that stay do not need it (see [Editing a running project](#editing-a-running-project)).
- `workspace.checkpoint()` waits for light edits, folds live plug-in state into `Project` and returns it. `saveWorkspace()` and `saveWorkspaceTo()` call it before encoding.

`Project` keeps its content in one private store that only its methods write; a multi-field edit such as `setTempoChanges` commits once. `Project.title`, `tracks`, `tempoMap`, `markers`, `masterVolume` and `clipTimeSeconds()` are tracked reads of that store, and `project.cells.revision` counts its commits. A MIDI clip's notes belong to its `MidiClip.midi`, so a note edit does not advance `revision`; `project.cells.content` re-runs for structural commits and for note edits, and `content.value.midi.get(clipId)` holds that clip's current `notes` and `duration`. Read it from an effect that must notice every saved change, such as a dirty flag. Workspace playback and `.dawproject` saves read the note models directly, so they always see the current notes. Commands (`duplicateClip`, `resizeClip`, `splitClip`, `snapshot`, `MidiClip.playbackEvents`) and the `Workspace` commands read content untracked, so calling one inside an `effect` does not subscribe it. `MidiClip.time` is trackable on the clip. `workspace.cells.warnings` and `workspace.cells.warnings.value` expose the same read-only warning snapshot.

`Project.masterVolume` is a linear gain, initialized to `1`. Set it with `project.setMasterVolume(volume)`; a running Workspace applies it in the same task turn. DAWproject stores the value in its main channel. The companion audio export applies it to `mix.wav`. Track stems are tapped before master gain.

### Clip volume and fades

Call `Project.setAudioClipEnvelope(clipId, { gain, fadeIn, fadeOut })`; the running Workspace applies the edit. Read the result back from `clip.envelope` on the audio clip: a `ClipEnvelope` `{ gain, fadeIn, fadeOut }`, or `undefined` while the clip has unity gain and no fades (`clip.envelope ?? unityClipEnvelope` is always a full envelope). A MIDI clip has no envelope. The same envelope can be passed as `options.envelope` of `addAudioClip`. Use linear gain and clip-local seconds. Gain and fade edits share the original PCM. Trimming and splitting preserve fades on retained edges and start new edges with zero fade. PCM trims share their original backing allocation. File-backed clips continue to read only scheduled windows.

Playback applies the same envelope to in-memory clips and file-backed windows, including after a seek into a fade. Session PCM loops apply the envelope on each pass. Fades are written to DAWproject clip attributes in seconds. Audiorective keeps the constant gain in its project metadata, alongside the unmodified audio.

### Clip envelope helpers

`ClipEnvelope`, `normalizeClipEnvelope`, `unityClipEnvelope` and `clipGainAt` come from `@audiorective/daw/project`; `scheduleClipEnvelope` comes from `@audiorective/daw/runtime`. `ClipEnvelope` holds a linear `gain` and the edge fade lengths `fadeIn` and `fadeOut` in seconds. Validate values with `normalizeClipEnvelope(settings, duration)`. The unity default is `{ gain: 1, fadeIn: 0, fadeOut: 0 }`.

`clipGainAt(envelope, duration, seconds)` evaluates a clip-local position. `scheduleClipEnvelope(gainParam, envelope, duration, { when, offset, length })` installs the linear ramps on a borrowed gain parameter over a playback window. Supply absolute audio-clock seconds for `when` and clip-local seconds for `offset` and `length`. A window starting partway through a fade starts at that fade's existing level. The caller owns PCM, playback scheduling, and the temporary gain node.

### Clip gain automation

`project.setAudioClipGainAutomation(clipId, points)` edits a clip's own linear gain curve. Point times are seconds in the original source before stretch. The curve multiplies the clip's constant gain and fades, and track automation runs separately. A gain-only edit updates playing Arrangement voices at their current source position. Use `await workspace.flush()` when a following operation needs the applied change.

A point may carry `curve` (-1 to 1) to bend its linear segment, as for [`AutomationPoint`](./automation.md#curved-segments); it is kept by every automation kind below. Moving, stretching or warping a clip preserves its points. Trimming or splitting updates `clip.gainAutomation.sourceStart` to the first retained source frame in seconds. Points outside the visible window still guide interpolation. Use `audioClipTimeMap(clip)` to convert waveform seconds with `sourceStart + map.outputToSource(playbackTime)` and use `map.sourceToOutput(sourceTime - sourceStart)` for the inverse. Pass the clip's warp output times as the overlay's `viewBreakpoints` so the drawing follows the same slopes as playback. Pass an empty array to clear the curve.

PCM, file-backed playback, clip and range audition, and newly launched Session PCM apply the curve. An already launched Session clip uses the curve from its launch. Audiorective stores editable points in its DAWproject metadata. Use the rendered audio fallback for other DAWs that need the audible result.

### Audition an arranged audio clip

Call `await workspace.auditionAudioClip(clipId)` to play the current clip window from its start, including trims, stretch and its gain envelope. It works with in-memory and file-backed clips. The audition goes through master volume, bypasses track devices and mixer settings, and leaves the Arrangement playhead and transport alone. The clip may be on the timeline or in a Session slot. Observe `workspace.cells.auditioningClip` (also `workspace.auditioningClip`) for the active or loading clip ID. A new request replaces the old one. Use `stopClipAudition()` to cancel, or let the clip finish. Committing an edit that replaces the clip stops its audition. `auditionAudioClip(clipId, { range: { start, end } })` instead plays that part of the clip's whole recording (`project.clipRecording`), in recording seconds and raw: fades, gain automation, stretch and loop do not apply, and the range may lie outside the clip's window; it replaces and stops like a whole-clip audition. See [Edit a clip in detail](#edit-a-clip-in-detail).

For a standalone player over one source, use [WavePlayer](./player.md#waveplayer) and its source-local selection. Workspace resolves a project clip's current media window and streams file-backed audio in bounded reads.

### Audition a range across audio and MIDI tracks

Call `await workspace.auditionRange({ start, end }, { trackIds })` to repeat one project-second selection over audio tracks, MIDI tracks or both. Omit `trackIds` to include every audio and MIDI track. The same clock schedules the entire preview. Short tracks stay silent until the next common repeat, and the selected audio uses existing PCM and file chunk caches. It never starts, stops or moves the Arrangement transport, so a DAW can audition a MIDI clip while the playhead stays where it is.

**Signal path.** Audio clips play straight to master output, bypassing the track devices and mixer; clip gain and fades apply. MIDI clips are sent to the track's own instrument (the same one the Arrangement plays), so they sound through that track's device chain and mixer strip: inserts, volume, pan, mute, solo and sends apply, and so do the track's pitch mute and solo. A seconds MIDI clip and a beats MIDI clip are placed through the project tempo map, and a clip's window (`sourceOffset`, `duration`) and loop apply as in the Arrangement. The track's controller lanes play too; [generators](#generated-tracks) do not. If the Arrangement is playing at the same time, both reach the instrument and sound together.

**Looping.** At each repeat the audition first ends the notes still held at the range end, then sends the controller, program and bend state the range start needs. A note that began before the range start is not struck again, and a controller the audition moved that nothing at the start drives is put back to its rest value.

**Stopping.** `stopRangeAudition()`, a new clip or range audition replacing it, and `workspace.dispose()` withdraw what is not yet due and send a note-off now for each note the audition started and has not ended, then put back the controllers it moved. They do not call the instrument's all-notes-off, so notes the Arrangement or a live keyboard hold on the same instrument keep sounding.

**Position.** `workspace.auditionPosition()` says where the running audition is, for a playhead. It returns `{ kind: "range", seconds }` for a range audition (a project second inside the range, wrapping at each repeat) and `{ kind: "clip", seconds }` for `auditionAudioClip` (seconds into the clip, or into its `range` of the recording, up to the clip's duration). It reads the audio clock against the origin the audition actually scheduled its audio at, so it is `null` while the media loads (the cell is already on then, but nothing sounds), when nothing plays, and once a new audition replaced it. It is a plain reader, not a cell: call it each animation frame. It does not subtract output latency, so a playhead that must match what is heard subtracts it itself.

Observe `workspace.cells.auditioningRange` for the active or loading range. **Any edit to the clips of an auditioned track stops the preview**: adding, moving, trimming or removing a clip, or editing the notes inside a MIDI clip (`clip.midi.edit` or `setNotes`). A track rebuild (`sync()`, a device change) also ends a preview that plays a MIDI track, releasing its notes first.

### Clip windows over a recording

Every audio clip is a window over a longer recording. `clip.sourceOffset` is the seconds into the recording where the clip's audio begins and `clip.sourceLength` is the recording's total seconds, so `resizeClip` may reveal audio up to `clip.time - sourceOffset` and `clip.time - sourceOffset + sourceLength`. Splitting, resizing and moving keep the recording, and a PCM clip's samples after an extension equal the original take. A file-backed clip's recording is its `AudioMedia`, and its offset comes from `startFrame`. `duplicateClip` and `addAudioClip` start a new recording from the clip's current window. For a time-stretched clip `clip.stretch.source` carries the same two fields: the stretch source is a window of the original recording, so a save names the original file.

Saving writes each recording once, whole, as `audio/<clipId>.wav` named after the first clip that uses it, and gives each clip `playStart` and `playStop` (seconds in that file) when it shows only part of it. Pieces cut from one take therefore share one file. `openDawProject` decodes each file once and gives every clip using it the same recording, so a reopened piece can be extended into audio that a neighbour or a deleted clip hid. A time-stretched clip is saved as its original recording with warp markers, not as a render (see [Pitch-preserving clip stretch](#pitch-preserving-clip-stretch)). Files without `playStart` and `playStop` open as one whole-file clip.

### MIDI clip windows

A MIDI clip is a window over its content, like an audio clip over its recording. `clip.midi` holds all the notes and events in **content beats**, and `clip.sourceOffset` is the content beat where the clip's start sits: the clip plays content `[sourceOffset, sourceOffset + duration)`, or its loop (see [Loop a clip](#loop-a-clip)). A new clip has `sourceOffset` 0, so its content beat equals its clip-local beat. `sourceOffset` may be negative, which shows empty content before the first note (extending a clip's start edge past its first note does this).

- `resizeClip` moves the start edge by changing `time` and `sourceOffset` together, so the content stays where it is on the timeline, and the end edge by changing `duration`. No note is deleted or edited: trimming hides notes, moving the edge back reveals them unchanged.
- `splitClip(clipId, offset)` makes two independent clips that both keep the full content: the left keeps `sourceOffset` and gets `duration = offset`, the right starts `offset` later with `sourceOffset += offset`. A looped clip keeps its loop on both pieces and the right piece continues where the loop was.
- `setClipSourceRange(clipId, { start, end })` slides the window over the content in content beats and keeps `clip.time`: `sourceOffset = start`, `duration = end - start`. On a looped clip the range is the loop and the start instead (a slip): `loop = { startBeat: start, endBeat: end }`, `sourceOffset = start`, and `time` and `duration` stay, so the clip keeps filling the same stretch of the timeline and repeats the new part; `start` must be `>= 0` there, as for `setClipLoop`.
- Playback, offline renders and the Session play the window only. A note crossing a window edge is shortened at playback and the stored note is untouched; a note-off is sent at the window's end, the latest controller values before the window are applied at its start, and a sustain pedal still down at the window's end (or the clip's end) is released there, even when no later event follows.
- A `copyRange` copy and a `rippleDelete` piece are windows too, so they keep the content their source had behind the window.
- Note edits through `clip.midi` edit the content, wherever the window is. Show the window in the piano roll with `pianoRollModel(clip.midi, { duration, window: { start: clip.sourceOffset, end: clip.sourceOffset + clip.duration } })`: notes outside it are drawn dimmed and the rest is shaded (see [MIDI](./midi.md)).
- `project.overview()` and `findClips()` list `sourceOffset` (and `loop`) on every MIDI clip; `applyEdits` has `{ type: "resizeClip", clip, start?, end? }` (absolute project beats) and `{ type: "setClipSourceRange", clip, start, end }` (content beats for MIDI, recording seconds for audio, seconds of the stretched audio for a time-stretched clip). Both are one undo step and, on a timeline clip, reject a request that ends with the clip on top of another (`code: "overlap"`).
- **Add a note at a song beat.** `findClips()` returns `ProjectClipSummary` rows: `id`, `name?`, `kind` (`"audio"` or `"midi"`), `trackId`, `trackName`, `startBeat` and `durationBeats` (project beats), `startSeconds` and `durationSeconds`, and on MIDI clips `timeBase`, `sourceOffset`, `loop?` and `linkedTo?`. Note `start` is a content beat, so a song beat `b` inside a beats clip without a loop is content beat `b - startBeat + sourceOffset` (a looped clip repeats its loop; a seconds clip uses `startSeconds` and seconds):

  ```ts
  const b = 4;
  const clip = project.findClips({ trackId, range: { startBeat: b, endBeat: b + 1 } }).find((c) => c.kind === "midi");
  if (clip && !clip.loop) {
    project.applyEdits({
      expectedVersion: project.overview().version,
      label: "Add a note at beat 4",
      ops: [{ type: "addNotes", clip: { clipId: clip.id }, notes: [{ pitch: 67, start: b - clip.startBeat + clip.sourceOffset!, duration: 1 }] }],
    });
  } else if (!clip) project.addMidiClip(trackId, { duration: 1, notes: [{ pitch: 67, velocity: 0.8, start: 0, duration: 1 }] }, b);
  ```

- A `.dawproject` file stores a window that does not start at content beat 0 as `playStart` (the clip's `sourceOffset`) and `playStop` (`sourceOffset + duration`) on the `Clip`, in beats; a clip with `sourceOffset` 0 writes neither. Opening reads `playStart` (default 0, may be negative) and takes the length from `duration`; `playStop` only has to lie after `playStart`, so a file from another program that writes `playStart` on a `Notes` clip opens as a window over those notes.

### Notes beyond twelve tones

A note's `pitch` is a 12-TET integer (a MIDI semitone, 0-127). A note between the semitones, or a note that glides or swells, carries `detune` (cents added to the pitch, -1200 to 1200) and `expression` (`{ pitch?, gain? }`: curves of `{ time, value }` points, `time` from the note's start, `pitch` in cents on top of `detune`, `gain` a linear multiplier of the level; see [MIDI](./midi.md#notes-beyond-twelve-tones) for the rules and a tuning recipe for 19-EDO and just intonation). To make a whole track or song sound in another tuning without touching the notes, use a [tuning table](#tuning-tables). Everything that handles a note keeps them: `clip.midi.edit` and `setNotes`, `duplicateClip`, linked clips, `project.edit` and undo and redo, the `addNotes` and `editNotes` operations (`detune`, and `expression` with `null` to clear it), and a `.dawproject` file.

```typescript
// 19 equal steps per octave from step 0 = MIDI 60; a step's semitone and the cents left over
const edoNote = (step: number) => {
  const cents = 6000 + (step * 1200) / 19;
  const pitch = Math.round(cents / 100);
  return { pitch, detune: Math.round((cents - pitch * 100) * 100) / 100 };
};
const glide = {
  pitch: [
    { time: 0, value: 0 },
    { time: 1, value: -40 },
  ],
}; // a falling glide on the third note
const notes = [0, 4, 7, 11, 16].map((step, i) => ({
  ...edoNote(step),
  velocity: 0.8,
  start: i,
  duration: 1,
  ...(i === 2 ? { expression: glide } : {}),
}));
const clip = project.addMidiClip(trackId, { duration: 8, notes }, 0);
```

- **Split, trim, window.** A clip window cuts a note at playback only; the stored note keeps all its curve. The part that plays has the points outside it dropped and the curve value inserted at its new start, so the right half of a split glide starts where the glide had got to. Note edits that make a note shorter (the piano-roll resize, `editNotes` with a `duration`) do the same to the stored curve.
- **Playback.** The built-in sampler (`WorkspaceOptions.instruments`, a core `Sampler`) plays `detune` and both curves sample-accurately, live and offline. A WebCLAP plug-in or any device that takes MIDI receives **MPE-style messages**: each sounding note with `detune` or `expression` is sent on its own channel from 2 to 16 (when more than fifteen sound at once, the oldest note's channel is taken over), after the channel's pitch-bend range is set by RPN 0 to **48 semitones**, with a pitch bend for `detune` plus the pitch curve (a bend every 10 ms along a curve) before the note-on, and the note-off on the same channel. The `gain` curve is not sent to a device. Notes without `detune` or `expression` stay on their own channel and send the same messages as before; a run that starts after a channel was first used (a seek, a loop wrap) sends its bend range again first. The plug-in must honour RPN 0 and per-channel pitch bend (MPE mode); a plain mono-timbral synth bends every channel alike.
- **Files.** A `.dawproject` file stores them as standard note expression, which Bitwig Studio reads as note expressions: each `Note` holds a `Lanes` with a `Points` of `expression="transpose"` (`unit="semitones"`, the `detune` added to the pitch curve) and one of `expression="gain"` (`unit="linear"`), times from the note's start, linear. Audiorective's own details in `audiorective/` keep the exact `detune` and curves by note ID, which the standard points cannot separate; a file without them (or one another program wrote) reads the points back as pitch and gain curves, with the detune folded into the pitch curve. A `Note` with any other expression (`timbre`, `pressure`, ...), a step, or a point outside the note stays in the file as before. A Standard MIDI file export writes only the semitone `pitch`.

### Tuning tables

A tuning table says what each MIDI key sounds like. The notes keep their keys (`pitch` stays an integer 0-127); the table, on the song or on a track, decides the pitch each key plays. Changing a table changes the sound and no note. It is plain JSON, saved with the song:

```ts fragment: the type as declared, copied from the declarations
interface Tuning {
  /** `key` (integer 0-127) sounds at `hz` and is degree 0. */
  readonly reference: { readonly key: number; readonly hz: number };
  /** Cents of one repeat (1200 = an octave); > 0. */
  readonly period: number;
  /** Cents above degree 0 for each degree of one period: first 0, strictly ascending, each < period. */
  readonly degrees: readonly number[];
}
```

- **Where it lives.** `project.tuning` is the song's table and `track.tuning` is a track's own; both are `Tuning | null` and tracked. `project.setTuning(tuning | null)` and `project.setTrackTuning(trackId, tuning | null)` write them, with the operations `{ type: "setTuning", tuning }` and `{ type: "setTrackTuning", trackId, tuning }`. Each makes a new version; like every project method it is recorded for Undo only inside `project.edit(label, …)` or as an `applyEdits` operation (one Undo step there, taking an `author`), and it conflicts on Undo when a later change touched the same table. Writing the table a song or track already has changes nothing, so it makes no version and no history entry. An invalid table throws a `RangeError` (a rejection with `edit-failed` from `applyEdits`) and changes nothing: `reference.key` an integer 0-127, `reference.hz` and `period` finite and above 0, `degrees` finite, non-empty, starting at 0, strictly ascending, each below `period`.
- **Which table a track sounds.** A track's own table wins over the song's: the effective table is `track.tuning ?? project.tuning`. A track with `tuning: null` follows the song; a song with `tuning: null` is 12-TET with A4 (key 69) at 440 Hz, which is how every song sounds until a table is set.
- **The mapping.** With `n = degrees.length` and `d = key - reference.key`, a key plays period `floor(d / n)` and degree `((d mod n) + n) mod n` (the modulo is never negative), so its frequency is `reference.hz * 2^((index * period + degrees[degree]) / 1200)`. Key `reference.key + n` is therefore degree `n` for `n` below `degrees.length`, and the keys repeat every `degrees.length` keys, one `period` up. Keys below the reference wrap downward the same way: with seven degrees, key `reference.key - 1` is degree 6 of the period below. `tuningFrequency(tuning, key)` is that function, the one playback uses; call it for a check, a label or a test so it hears what the song plays. With `null` it returns `440 * 2^((key - 69) / 12)`. A note's own `detune` and `expression` add on top of the table.

```typescript
import { Project, tuningFrequency, type Tuning } from "@audiorective/daw/project";

// A seven-degree pelog scale from key 60 (middle C) at 261.63 Hz, in cents above degree 0.
const pelog: Tuning = { reference: { key: 60, hz: 261.63 }, period: 1200, degrees: [0, 120, 270, 540, 670, 785, 950] };

const song = new Project({ bpm: 100 });
const gamelan = song.addTrack("Gamelan", "midi");
const bass = song.addTrack("Bass", "midi");
song.setTuning(pelog); // every track without its own table plays pelog
tuningFrequency(song.tuning, 62); // 305.79 Hz: key 62 is degree 2 (270 cents above 261.63)
tuningFrequency(song.tuning, 67); // 523.26 Hz: key 67 is degree 0 of the next period
tuningFrequency(song.tuning, 59); // degree 6 of the period below: 950 - 1200 cents from the reference
song.setTrackTuning(bass.id, { reference: { key: 36, hz: 65.41 }, period: 1200, degrees: [0, 240, 490, 720, 970] }); // this track has its own
song.setTrackTuning(bass.id, null); // follow the song's again
const effective = (trackId: string) => song.tracks.find((track) => track.id === trackId)!.tuning ?? song.tuning;
effective(gamelan.id); // pelog
```

**Recipes.** The toolkit does not export table builders; copy and adapt these (they build a `Tuning` value):

```typescript
import type { Tuning } from "@audiorective/daw/project";

/** N equal divisions of a period (default an octave), with `reference.key` at `reference.hz` as degree 0. */
function edoTuning(divisions: number, reference: { key: number; hz: number }, period = 1200): Tuning {
  return { reference, period, degrees: Array.from({ length: divisions }, (_, i) => (i * period) / divisions) };
}

/** A scale from frequency ratios of one period above degree 0 (degree 0 = 1/1 may be included or left out). */
function ratioTuning(ratios: readonly number[], reference: { key: number; hz: number }, period = 1200): Tuning {
  const cents = ratios.map((r) => 1200 * Math.log2(r)).filter((c) => c > 1e-9 && c < period - 1e-9);
  return { reference, period, degrees: [0, ...cents].sort((a, b) => a - b) };
}

/** A Scala .scl file: comment lines start with "!", then a description line, a count, and one pitch per line (cents if it has a ".", else a ratio "a/b" or an integer). The last pitch is the period. */
function scalaTuning(text: string, reference: { key: number; hz: number }): Tuning {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => !l.startsWith("!"));
  const count = Number(lines[1]);
  const pitches = lines.slice(2, 2 + count).map((l) => {
    const v = l.split(/\s+/)[0]!;
    if (v.includes(".")) return Number(v);
    const [a, b = "1"] = v.split("/");
    return 1200 * Math.log2(Number(a) / Number(b));
  });
  const period = pitches[pitches.length - 1]!;
  return { reference, period, degrees: [0, ...pitches.slice(0, -1)] };
}

edoTuning(19, { key: 60, hz: 261.63 }); // 19 steps to the octave: key 60 + n is step n
ratioTuning([9 / 8, 5 / 4, 4 / 3, 3 / 2, 5 / 3, 15 / 8], { key: 60, hz: 261.63 }); // five-limit just major
```

- **Steps and keys.** Step `n` of a table is key `reference.key + n`: with 19 degrees, step 7 is key `reference.key + 7`, and step 19 is key `reference.key + 19`, degree 0 one period up. A note at a step is just a note whose `pitch` is that key.
- **Plain 12-TET on one track while the song has a table.** Give the track a 12-degree table at the standard pitch: `project.setTrackTuning(trackId, edoTuning(12, { key: 69, hz: 440 }))`. Clearing the track's table (`null`) would follow the song's instead. There is no separate "12-TET" value.
- **What an agent reads.** `project.overview()` and the MCP `read_project` show `tuning` on the song and on every track (its own table, or `null` when it follows the song's). The tables are the JSON above, for example:

```json
{
  "tuning": { "reference": { "key": 60, "hz": 261.63 }, "period": 1200, "degrees": [0, 120, 270, 540, 670, 785, 950] },
  "tracks": [
    { "id": "t1", "name": "Gamelan", "kind": "midi", "tuning": null },
    {
      "id": "t2",
      "name": "Bass",
      "kind": "midi",
      "tuning": { "reference": { "key": 36, "hz": 65.41 }, "period": 1200, "degrees": [0, 240, 490, 720, 970] }
    }
  ]
}
```

- **Playback.** Notes keep their key in the data; at play time the table's Hz for the key becomes the nearest 12-TET semitone plus the cents left over, the cents are added to the note's own `detune`, and the semitone is what the note-on and its note-off name. A large offset (a key a fifth away from its 12-TET self, a period of two octaves) therefore changes the sounding pitch and bends only by the remainder, so it does not depend on a device's pitch-bend range. The built-in sampler gets the remainder as the note's detune; a device that takes MIDI gets it as the MPE messages of [Notes beyond twelve tones](#notes-beyond-twelve-tones) (its own channel, a bend of the remainder), and a key whose remainder is 0 stays an ordinary note on its own channel. With no table anywhere playback sends exactly what it sent before: no detune, no MPE. This covers Arrangement and Session clips, generated notes (`WorkspaceOptions.generators`), and every offline render (`renderMixRange`, `renderSession`, `renderStems`, `exportAudioFallbackTo`). `workspace.generatedNotes` returns the generator's keys, as written; they sound through the table when written into a clip. Changing a table while the song plays ends the sounding notes of the tracks it affects and plays the next ones in the new tuning. A note-off names a semitone, so two overlapping notes that land on the same semitone on the built-in sampler end together at the first one's note-off, as two overlapping notes of one pitch always have; give such notes to different tracks.
- **Files.** A `.dawproject` file keeps the song's table and each track's own in Audiorective's own details (`audiorective/state.json`), exactly, with the notes as they are; another DAW plays the notes as 12-TET. A table that fails the rules above when a file opens is skipped with a warning. A Standard MIDI file export writes the keys only, as it does for `detune`.

### MIDI clips in seconds

A MIDI clip's `timeBase` is `"beats"` (default) or `"seconds"`. In a **seconds clip** the position (`time`), `duration`, `sourceOffset`, note starts and durations, events and note curves are all **project seconds**, so the clip stays where it is when `setTempoChanges` changes the tempo, like an audio clip, while a beats clip moves. Make one with `project.addMidiClip(trackId, { duration: 8, notes, timeBase: "seconds" }, startSeconds)` or the `addMidiClip` operation (`timeBase: "seconds"`, `atSeconds`).

```typescript
const clip = project.addMidiClip(
  trackId,
  { duration: 6, timeBase: "seconds", notes: [{ pitch: 60, velocity: 0.8, start: 0.5, duration: 0.25 }] },
  12,
);
project.setTempoChanges([{ beat: 4, bpm: 90 }]);
project.clipTimeSeconds(clip); // still 12
```

- Everything that moves or cuts clips works in the clip's unit: `moveClip`, `resizeClip`, `splitClip`, `duplicateClip`, `setClipSourceRange`, `copyRange` and `rippleDelete` read their beat or seconds position through the tempo map and write the clip's own unit; `project.overview()`, `findClips` and `read_project` list `timeBase`, with `startSeconds` and `startBeat` both filled.
- Playback, loop regions, seeks and offline renders place the clip through the tempo map (its notes land on the same seconds at any tempo), and `save`/`open` write it as a clip with `contentTimeUnit="seconds"` on the beats timeline, like an audio clip, and read it back as a seconds clip.
- **Refused, with an error:** a loop (`setClipLoop`), a link to another clip (`duplicateClip` with `linked`, `linkedTo`), a Session slot (`setMidiClip`, `copyToSlot`), and saving one into a file whose arrangement another application wrote in seconds. A seconds MIDI clip a file from another application holds in its own seconds lane reads as beats, as before. `exportMidiFile` converts the clip's place through the tempo map.

### Loop a clip

`project.setClipLoop(clipId, loop)` makes a clip repeat part of its content for as long as the clip lasts, in the Arrangement, in the Session and in offline renders; `setClipLoop(clipId, null)` removes it. `clip.loop` is `undefined` without one. A MIDI clip takes a `BeatRange`, `{ startBeat, endBeat }`, in content beats (the unit of its notes and of `sourceOffset`; with `sourceOffset` 0 clip-local beats equal content beats); any positive end is allowed. An audio clip takes a `SecondsRange`, `{ startSeconds, endSeconds }`, in seconds of its recording, the frame `sourceOffset` uses, and `endSeconds` may not pass `sourceLength`. `0 <= start < end` holds for both. It replaces the clip, so inside `project.edit` Undo and Redo restore it, and `duplicateClip` keeps it. A time-stretched clip cannot loop, and stretching a looped clip drops its loop. `setClipLoop(id, null)` on an audio clip plays the recording straight on from `sourceOffset`, so it cuts the clip to the audio the recording holds from there (`end <= sourceLength`) and drops a fade-out whose edge moved.

`setClipSourceRange(clipId, { start, end })` on a looped clip slips it: the range becomes the loop and the point the clip starts from (`sourceOffset = start`), and the clip keeps its `time` and `duration`, so it fills the same stretch of the timeline and repeats the new part. A MIDI `start` must be `>= 0`; an audio range must lie inside the recording. Fades and gain automation stay with the clip (the automation's `sourceStart` moves with the new start).

A looped clip plays its content from its start (`sourceOffset`) up to the loop end, then repeats `[start, end)` until the clip ends. A clip whose `sourceOffset` is at or past the loop end enters the loop at its start. `resizeClip` may then extend the right edge without limit; audio may pass the end of the recording. The left edge keeps its rules: a clip trimmed on the left starts where its playback was (its `sourceOffset` moves to the content beat or recording second being played), and extending it to the left moves `sourceOffset` earlier. The loop itself is in content units, so no edge move changes it. `splitClip` on a looped clip keeps the loop on both pieces.

Audio repeats play as one `AudioBufferSourceNode` with `loop`, `loopStart` and `loopEnd`, so the seams are sample-accurate for PCM and file-backed clips alike (a file-backed clip reads the frames from its entry point to the loop end once and loops that buffer). MIDI repeats the notes that start inside the loop on every pass and cuts each note at the loop end; the clip's own notes are the only copy, so a note changed through `clip.midi` changes in every repetition, and notes after the loop end never play. A note that began before the loop's start is not retriggered on the repeats. Offline renders (`renderMixRange`, `exportAudioFallbackTo`) use the same scheduler.

The Session launches a looped audio clip as a launcher buffer clip over the whole recording with `loop: { startBeat, endBeat }` set to the loop's seconds (`bpm: 60`, so one beat is one second of the recording) and `offsetBeats` at the entry point: the clip starts at its `sourceOffset` and then repeats the loop. Fades are not applied in the Session; the clip's gain and gain automation are, read at recording seconds. A clip shorter than its first pass loops only up to where the Arrangement stops (the same holds for a MIDI loop that ends after the clip). File-backed audio has no Session clip. A MIDI clip in the Session plays one stretch of its content on every pass: its window `[sourceOffset, sourceOffset + duration)`, or for a looped clip the loop alone, `[startBeat, startBeat + min(loop length, duration))`, so a pass never replays the notes before the loop. The lead-in before a loop and an entry inside it are Arrangement-only; `renderSession` renders the same stretch.

Gain automation repeats with the loop: its point times are seconds of the recording, and on every pass the curve is read at the position being played (the first pass from `sourceOffset` to the loop end, later passes from the loop start to its end). Edge fades set at the recording's start and end therefore smooth every seam, and the value steps from the curve at the loop's last frame to the curve at its first. A left trim moves `sourceStart` by the recording distance. Known limit: a file-backed clip whose first pass starts far before its loop decodes everything from the entry point to the loop end into memory as one buffer (a loop that contains the entry reads only the loop); a clip that enters at or inside the loop is the efficient case.

A `.dawproject` file stores the loop as `loopStart` and `loopEnd` on the `Clip`, in its `contentTimeUnit`: seconds of the recording for audio, beats for MIDI (a MIDI clip in a seconds lane reads back as beats). Audio clips also write `playStart`, the clip's `sourceOffset`, and `playStop` = `playStart` + the clip's duration, capped at the end of the recording: where the audio would stop if it did not loop. Audiorective reads the window from `playStart` to the end of the recording and the clip's length from `duration`; `playStop` is advisory and must only lie after `playStart` and inside the recording, so a file whose `playStop` marks the content or loop end opens. It requires `loopStart < loopEnd` with the loop inside the recording. Files without loop attributes open as before.

### Pitch-preserving clip stretch

`Workspace.prepareAudioClipStretch(clipId, ratio, processor, { anchors?, signal? })` borrows a `WaveStretchProcessor`. Pass the desired length divided by original length. Call `apply()` on the prepared result inside the app's undo transaction, then await `workspace.flush()` if the next action depends on the applied render. Preparation leaves Project unchanged. Moving, trimming, deleting or replacing the clip invalidates a prepared edit. Preparing a newer result for that clip, cancelling the supplied signal and disposing Workspace all cancel outstanding work. Apply a prepared result once.

The example borrows the app's existing `history` manager: its synchronous `record(label, apply)` captures Project state before and after `apply`. Finish asynchronous preparation before entering that transaction; record only the synchronous application, then flush outside it. `history` belongs to the app, rather than a Workspace export.

```ts
import { TimeStretch } from "@audiorective/effects/time-stretch";

declare const history: { record(label: string, apply: () => void): void }; // the app's undo manager
const processor = await TimeStretch.load(); // Signalsmith, no wasm; pass { wasmUrl } for Rubber Band
try {
  const edit = await workspace.prepareAudioClipStretch(clipId, 1.5, processor);
  history.record("Stretch audio clip", () => edit.apply());
  await workspace.flush();
} finally {
  processor.dispose();
}
```

A clip stores its rendered playback plus the original audio window. A later ratio always uses that original window. Pass ratio `1` without anchors to restore it without a processor. Clip position and ID stay in place. Fade lengths scale with the clip. Offline processing loads the selected source window into memory.

To warp a clip, pass strictly increasing interior `{ sourceFrame, outputFrame }` anchors and an anchor-capable processor. For 48 kHz PCM, `{ ratio: 1, anchors: [{ sourceFrame: 48000, outputFrame: 62400 }] }` moves the point from 1.0 to 1.3 seconds while holding total length. Trimming or splitting projects each cut back to a retained source frame and rebases interior anchors. `audioClipTimeMap(clip)` exposes `sourceDuration`, `outputDuration`, `sourceToOutput(seconds)` and `outputToSource(seconds)`. Its piecewise-linear conversion also projects source-relative gain into playback time.

A stretched clip is saved in the form Bitwig Studio writes: the outer clip's place and fades, and inside it one nested clip whose `Warps` play the **original** audio file (`Audio algorithm="stretch"`, written once, named after the first clip that uses it) through the clip's time map. The `Warp` points are the clip's ends and each anchor, plus a point wherever the song's tempo changes inside the clip, because a warp that is steady in beats is not steady in seconds across a tempo change. Another DAW stretches the clip with its own engine. The clip's pitch-correct render is stored beside this in the folder `audiorective/render/` (one float32 WAV for all clips cut from or copied from the same render) with a `render` record in `audiorective/state.json` that names the original file, the window, the clip's length, a hash of the window's samples, the ratio and the anchors. Another DAW ignores the folder, and Bitwig drops it when it saves. A reader opens the clip with that render, with no stretch processor and no warning, as long as the record still equals the file's `Warps`; if the warp points, the tempo or the audio file changed, or the folder is gone, it ignores the render and opens as described under "Stretched audio from another DAW". A clip that is only a varispeed placeholder (no processor was available) stores no render, and a clip rendered on open stores its render. A stretched clip therefore adds its rendered audio to the size of the file (the original window plus a render of the stretched length). A save of an opened clip that did not change leaves its XML untouched; an edit (move, trim, resize, split, duplicate, fades, gain, name) rewrites only the values that changed, keeps the nested form and the original file path, and regenerates the `Warps` from the time map only when the clip's window or speed changed. A file this package wrote before this form (the rendered WAV as the clip, the original in `audiorective/source/` and the ratio in the details entry) still opens with the render as playback and is saved in the new form. Use `project.hasFileBackedAudio` to choose a streaming save when a clip's recording is file-backed.

#### Stretched audio from another DAW

A `.dawproject` that another DAW wrote can hold audio of one tempo in a song of another (Bitwig Studio writes `Warps` with `Audio algorithm="stretch"` and `Warp` points). The reader turns such a clip into an audio clip with `stretch = { ratio, source, anchors? }`: `source` is the window of the original file the markers cover, `ratio` is timeline seconds over audio seconds through the tempo map (`round(frames * ratio)` is the clip's length in frames, so it is within 1/frames of the exact quotient), and each interior place where the speed changes becomes an anchor (a warp marker that changes the slope, or a tempo change inside the clip). Markers whose speed equals the tempo map's (a clip dropped in at its own tempo) stay ordinary clips. The clip's playable audio is a **varispeed placeholder** made with core `resamplePCM`: exactly `round(frames * ratio)` frames at the source's rate, every segment between anchors resampled to its own length, so the clip has the right length and each anchor lands on its frame while the pitch moves with the speed.

Pass a stretch engine to get the pitch back. `WorkspaceOptions.stretch` takes the same `WaveStretchProcessor` as `WavePlayerOptions.stretch`; `TimeStretch` from `@audiorective/effects/time-stretch` fits (see [Effects](./effects.md)). `openWorkspace`, `Workspace.create` over an opened project and `workspace.open` render every stretched clip with it, pitch preserved, before the song plays, through the path `prepareAudioClipStretch` uses. This is not an Undo step and does not change `project.cells.version`: the clip is the same clip with better audio.

```ts
import { openWorkspace } from "@audiorective/daw";
import { TimeStretch } from "@audiorective/effects/time-stretch";

declare const workletUrl: string; // your bundler's URL for the AudioWorklet module
const stretch = await TimeStretch.load(); // Signalsmith, no wasm; pass { wasmUrl } for Rubber Band
const workspace = await openWorkspace(context, bytes, { workletUrl, stretch });
```

| Situation                             | What plays                                                                           | `workspace.cells.warnings`                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `stretch` given                       | The engine's render, pitch preserved                                                 | Nothing                                                                                                                               |
| No `stretch`                          | The varispeed placeholder: right length and position, pitch moved by the ratio       | One message per opened song, naming how many clips and that passing a `stretch` processor (for example `TimeStretch`) fixes the pitch |
| The engine fails on one clip          | That clip's varispeed placeholder; the song still opens                              | `Audio clip "<name>" could not be stretched with the stretch processor (<error>); it plays with a changed pitch.`                     |
| The file's algorithm is not `stretch` | The varispeed audio is the final audio: the file asks for it, so nothing is rendered | Nothing                                                                                                                               |

Offline renders (`renderMixRange`, `renderSession`, `exportAudioFallbackTo`, `renderStems`) read the rendered audio from the Project the live workspace plays, so they never play a different pitch than the live song; `workspace.deviceOptions` carries `stretch` for a render workspace of your own. `openDawProject` alone (no Workspace) has no engine: the clip carries its ratio and its varispeed audio. A clip whose source the reader keeps file-backed or compressed (a WAV of a Blob archive, Ogg, MP3, FLAC) is decoded to PCM by `openWorkspace` / `openDawProjectBlob` first; read directly with `openDawProject`, a compressed one stays in the file unplayed with a warning.

**Tempo edits.** A clip stores seconds, a Bitwig `Warp` is in beats. When the song's tempo changes in the app, a stretched clip keeps its seconds and its ratio (it does not follow the beats, like every audio clip); on save the `Warp` times are written in beats from the current tempo map, with a point at each tempo change inside the clip, so the saved file reopens as the same clip in this reader. Bitwig, which derives the speed from the beats, plays it at the same speed over the clip's span.

## Mixer buses and sends

A track or bus whose WebCLAP devices or effects add latency is delayed against the others on every route and send; see [Latency compensation](#latency-compensation).

Use `Project.addTrack(name, "bus")` for a submix or pass `{ busRole: "effect" }` for a shared effects return. Both have the same effects, fader and automation as other tracks. Route a track's main output to one bus or to the master, then add separate post-fader, post-pan sends with linear gains. The model rejects unknown targets and feedback cycles before changing the graph.

```ts
const drums = project.addTrack("Drums", "midi");
const keys = project.addTrack("Keys", "midi");
const wet = project.addTrack("Echo return", "bus", { busRole: "effect" });
project.setTrackEffects(wet.id, [{ id: "echo", type: "delay", delayTime: 0.3, feedback: 0.35, enabled: true, wet: 1 }]);
await workspace.flush();

for (const [id, gain] of [
  [drums.id, 0.3],
  [keys.id, 0.15],
] as const) {
  project.setTrackRouting(id, { outputBusId: null, sends: [{ busId: wet.id, gain }] });
}
```

`Project.setTrackRouting()` works with or without a live Workspace; a running Workspace rewires in the task turn that made the edit, without replacing devices or stopping the transport (a track added or removed in the same change waits for `sync()`). Flush for a deterministic routing readback. Removing a destination restores incoming main outputs to master and drops sends to the removed bus. Soloing a return keeps its inputs and suppresses their parallel dry outputs. `workspace.trackMixerOutput(trackId)` borrows a post-fader node for a meter. Exported individual stems are taken there, before downstream bus processing, while the exported mix passes through all buses.

Routing saves to DAWproject channel destinations and post-fader sends. DAWproject files with pre-fader sends, extra send controls or other unsupported routing are rejected. The [DAWproject schema](https://github.com/bitwig/dawproject/blob/main/Project.xsd) defines those wire formats.

## Live browser workspace

```typescript
import { Project } from "@audiorective/daw/project";
import { Workspace } from "@audiorective/daw/runtime";
import { openWorkspace, saveWorkspace } from "@audiorective/daw";

const project = new Project({ bpm: 120 });
const track = project.addTrack("Synth", "midi");
const workspace = await Workspace.create(context, project, {
  destination: context.destination,
  workletUrl: "/assets/webclap-worklet.js",
});
// Reads the CLAP ID, name, vendor and version from the bundle and adds the device as one Undo step; playback keeps running.
const device = await workspace.addWebClapDevice(track.id, "/plugin/oxo-synth2.wclap");
const iframe = document.querySelector<HTMLIFrameElement>("#plugin-editor")!;
const host = workspace.host(device.id); // lookup by device ID, not track ID
const detachEditor = host?.hasEditor ? await host.mountEditor(iframe) : undefined;
await workspace.play();
workspace.seek(1.5);
project.setTrackVolume(track.id, 0.7);
project.setVolumeAutomation(track.id, [
  { time: 0, value: 1, shape: "linear" },
  { time: 2, value: 0.5, shape: "hold" },
]);
await workspace.flush();
const bytes = await saveWorkspace(workspace); // checkpoints live plug-in state, then encodes
detachEditor?.();
workspace.dispose();
project.dispose(); // `create` borrows the project, so the caller disposes it

const reopened = await openWorkspace(context, bytes, {
  destination: context.destination,
  workletUrl: "/assets/webclap-worklet.js",
  resolveBundle: ({ pluginId }) => (pluginId === device.pluginId ? device.bundleUrl : undefined),
});
// Inspect reopened.cells.warnings.value and reopened.project before playing.
```

A file written by another application may hold audio the reader does not decode itself (Ogg Vorbis, Opus, MP3, FLAC, AAC, AIFF: whatever the browser decodes). `openWorkspace` and `workspace.open` give each such file to the context's `decodeAudioData`, resample the result to the context's rate with core's `resamplePCM` as `importAudioFiles` does, and open the clips as ordinary in-memory clips, so a file plays the same imported or opened, and the offline renders (`renderMixRange`, `renderSession`, `renderStems`, `exportAudioFallbackTo`) hear it. This happens before the song starts, and a large file costs its decode time at open. A file the browser cannot decode is named in `workspace.cells.warnings`, and its clips stay in the file unchanged, silent. Saving writes every compressed file back with its original bytes and path, edited clips included. The decoded start is the browser's: an MP3 with the LAME/Xing gapless header starts exactly, and one without it plays its encoder delay (1105 samples) late, because nothing in the file says otherwise. With `openDawProject` alone (Node, no decoder) the clips still exist with their place, length and window, and their `clip.media.pending` is `true`: they can be moved, trimmed and saved, but not read or played. `Workspace.create` over such a Project cannot play them, so open the file with `openWorkspace` instead.

`workspace.addWebClapDevice(trackId, bundleUrl, { pluginId? })` is the way to put a plug-in on a track from a bundle URL alone: it loads the bundle once to read its identity, so no descriptor field is copied by hand and none can be guessed wrong, then adds the device with `project.addDevice` inside `project.edit("Add <name>")`, so `project.undo()` takes it away again, and waits until the running track has it. It returns the `WebClapDevice`. `pluginId` picks one plug-in of a bundle that holds several. A bundle that fails to load rejects with the host's error and leaves the Project unchanged; if the plug-in then fails to start, the step is undone. Playback does not stop: the new plug-in is loaded off to the side and spliced into that track's chain, and the other tracks play on. The edited track may glitch for a moment while its chain is rewired, and a MIDI track now plays through the plug-in (the track's `instruments` entry is used again when its last device goes). A pending track-list change (`cells.needsSync`) is applied first, by a `sync()`, which stops playback. Undo and Redo of a device step, `project.moveDevice(deviceId, index)` and `project.removeDevice(deviceId)` inside `project.edit` all apply the same way, and the plug-in's last state goes into the step, so Redo brings it back as it was. Use `project.addWebClapDevice` directly only when the Project is built without a browser (a server, a test) and the identity is known.

### File > Open in a running app

`openWorkspace` makes a **new** Workspace, so everything the page bound to the old one (mixer strips, `cells.error` and `cells.levels` subscriptions, the Loop button over `workspace.loop`, widgets over `workspace.project`) would have to be torn down and rebuilt. Use it for the first load, or when a second, separate engine should open the file (a render workspace on another context). For File > Open in an app that is already running, keep the Workspace and replace its song:

```typescript
import { Project } from "@audiorective/daw/project";
await workspace.open(bytes); // Uint8Array, Blob, File or a Project; options: { resolveBundle?, instruments?, stretch?, workletUrl?, warnings?, ownsProject? }
await workspace.open(new Project({ bpm: 120 })); // File > New: an empty or in-memory song
```

`open` reads the file (a `Project` you pass is used as it is) and fully loads the new song (plug-ins, restored device state, instruments) off to the side before it touches the running one. A bad file, or a plug-in load that throws, rejects with the same error `openWorkspace` throws and the current song keeps playing unchanged. On success, in one step: playback stops at 0; `workspace.project` becomes the opened Project (the Workspace owns a Project it read from a file and disposes the Project it replaces if it owned that one; a project you passed to `Workspace.create` or `open` stays yours unless you give `ownsProject: true`, the same option `Workspace.create` takes, and then the Workspace takes it over once `open` succeeds and disposes it when it is replaced; a call that rejects never disposes a `Project` you passed); `cells.warnings` hold the new file's notices; `cells.needsSync` and `cells.error` clear; `cells.session` yields a new launcher and `cells.levels` follows the new tracks. The Workspace, `cells`, `loop`, `player` and `output` are the same objects, so effects and subscriptions that read `workspace.project` or `workspace.cells.*` keep firing without rebinding. Edits you make to the passed `Project` while it loads are applied right after the swap: light edits (clips, mixer, tempo) play at once, a track added or removed sets `cells.needsSync`. Anything you derived from the old Project (track ids, clip ids, a mixer UI keyed by track id, an undo history) belongs to the old song and must be rebuilt from `workspace.project` inside an effect.

The loop is playback state, not file content, and its region is in the old song's beats, so `open` clears it: `loop.cells.region` becomes `null` and `loop.cells.enabled` becomes `false`, and a Loop button bound to those cells follows. Options you pass replace the workspace's own for this song and later `sync()`s; options you leave out stay. Opening while playing stops playback; call `play()` again for the new song.

`Workspace` owns runtime nodes and Clock. The caller owns its context and any `Project` passed to `Workspace.create`, and disposes that project separately. A disposed Project rejects edits and saves. A Workspace from `openWorkspace` owns the project it opened: `workspace.dispose()` disposes it (disposing it again is harmless). Pass `{ ownsProject: true }` to `Workspace.create` to hand a project over the same way; `workspace.open` ends that ownership by disposing the song it replaces. `workspace.host(device.id)` returns the loaded plug-in host, if available. `workspace.cells` holds every observable value as a read-only cell: `needsSync`, `error`, `warnings`, `latency`, `pitchFilters`, `session`, `auditioningClip`, `auditioningRange` and `levels`. `workspace.position` and `workspace.duration` are project seconds for external playheads and seek controls. For a MIDI piano roll, pass `project.tempoMap.secondsToBeat(workspace.position) - clip.time` as its playhead (beats from the clip's start). `sync()` rebuilds routing after changing tracks or devices (`cells.needsSync` reports when), preserving the playhead and stopping playback. MIDI note edits refresh Clock while playing. `pause`, `stop` and `seek` fade out active arrangement sources and release hosted instruments. Playback schedules a live start ahead on the audio clock. Play and seek wait for file-backed chunks at the target and request later chunks ahead of the playback window. A seek made while playing keeps `clock.state` and `player.isPlaying` at `playing` during that wait: the playhead holds at the target, nothing sounds, and audio resumes from the exact requested frame (a `play()` during the wait resolves when it has). A media read that fails is reported once in `cells.error` and its clip is skipped for the rest of that playback run; the next `play()` or `seek()` reads it again, and a successful read clears the error (a replaced or removed clip never inherits it). A missing or mismatched bundle yields a warning and leaves that track's device silent. `workspace.cells.warnings` (also `workspace.cells.warnings`) is a frozen array of these notices plus file-open notices passed through `WorkspaceOptions.warnings` (`openWorkspace` supplies them first); it is a tracked read, never mutated in place, and each new notice replaces it.

For recorded takes, capture `const anchor = workspace.takeAnchor()` before arming `AudioRecorder`; use `workspace.takePosition(anchor, take, measuredInputLatencySeconds)` when adding the result to `Project`. For `MidiRecorder`, capture the anchor the same way before `record()`; `takePosition` returns project seconds, so convert it with `project.tempoMap.secondsToBeat(...)` before `addMidiTake`, whose position is project beats. A recorder attached to the playing Workspace clock already carries `take.startBeat`, which `addMidiTake` uses by default. The order of the transport and the recorder does not matter: `workspace.stop()` or `pause()` before `recorder.stop()` still returns a `MidiTake` with its notes at the beats they were played and its real `duration`, and `takePosition` still places it, because the anchor and the recorder each keep the mapping they had when the take began. `takePosition` maps the actual take start to project seconds while transport plays; while transport is stopped, it keeps the anchor's project cursor. `takeAnchor(audioTime)` maps that audio time to project time, so an anchor taken in the short lead `play()` leaves before the audible start is exact too: a take that starts before the transport's start is placed earlier by the same offset (and throws below project zero, as with latency). An anchor captured while a seek waits for media cannot be placed, because the audible start is not known yet; capture it after the seek resumes. A positive measured input latency moves the placement earlier. If that would cross project zero, the method throws instead of silently losing timing; record with preroll or reduce the correction. The demo exposes a locally stored millisecond correction field in its browser panel and defaults to zero until the user measures their device.

### Track and master levels

`workspace.cells.levels` is a tracked `ReadonlyCell<{ master: number; tracks: Record<string, number>; loudness: LiveLoudnessLevels }>`. `master` and `tracks` are post-fader peaks in dBFS, `-Infinity` when silent, the convention of the effects `Channel` `cells.level` it reads for each track. `master` is measured after the master volume, and `tracks` holds one entry per live track ID, so a track added or removed (`sync()`) appears or leaves. The values refresh every animation frame while the context runs and fall to `-Infinity` when playback stops or the context is suspended. Sampling starts on the first read and ends on `dispose()`; an offline render workspace never reads it, so it never builds the analysers.

`loudness` is the BS.1770-4 loudness of the **master** (after the master volume), from a `LiveLoudness` worklet meter of `@audiorective/analysis/live` that updates about 10 times a second: `{ momentaryLUFS, shortTermLUFS, integratedLUFS, truePeakDbTP }`, each `number | null` (see [Live loudness](./analysis.md#live-loudness)). Momentary is the last 400 ms and short-term the last 3 s; both read `null` while the context is not running or the audio is silent. Integrated (gated) and the true peak run **since the last `play()` that started from a stop** or the last `workspace.resetLoudness()`; a `pause()` followed by `play()` keeps integrating, and `stop()` keeps the last integrated value on show until the next fresh `play()` clears it. The meter is built with the first read, like the peak analysers, and an offline render workspace never builds it (read the loudness of a render from `renderMixRange` and `renderStems`).

Loudness is measured on the master only. A K-weighted worklet meter costs about 0.7% of one CPU core, so one per track (a 32-track song would spend about a fifth of a core on meters) is not worth it for a number the master already answers; a track's own loudness comes from `renderStems`, and its live peak stays in `tracks`. A context without AudioWorklet keeps the peaks and reads `null` loudness.

```ts
import { effect } from "alien-signals";

effect(() => {
  const { integratedLUFS, momentaryLUFS, truePeakDbTP } = workspace.cells.levels.value.loudness;
  console.log(integratedLUFS, momentaryLUFS, truePeakDbTP);
});
workspace.resetLoudness(); // e.g. a Reset button on the meter
```

```ts
import { effect } from "alien-signals";
import type { ProjectTrack } from "@audiorective/daw/project";

declare const track: ProjectTrack;
declare const meter: { set(track: number, master: number): void }; // your meter view
effect(() => {
  const { master, tracks } = workspace.cells.levels.value;
  meter.set(tracks[track.id] ?? -Infinity, master);
});
```

The cell holds the instantaneous peak. Peak hold and fall-back ballistics belong to the view: `mountLevelMeter` takes this dBFS value as its `source` and draws it as given, with no hold of its own, so hold the maximum in your callback if the UI needs a hold marker.

### Extensions

An extension is app code that adds to a song what the DAWproject format has no place for: its own data, and named operations an app or an AI assistant can call. Music content (tracks, clips, notes, mix, devices, tempo, markers, scenes) stays in the Project itself; an extension is for the rest. It is not an audio plug-in.

```ts
import { defineExtension, defineOperation } from "@audiorective/daw";

const songChain = defineExtension({ id: "groovebox.chain", defaultValue: (): number[] => [] });
const chain = project.extension(songChain); // chain.value, chain.subscribe(...)
project.edit("Add scene B", () =>
  chain.update((scenes) => {
    scenes.push(1);
  }),
); // one Undo step, a new song version

const removeGap = defineOperation({
  name: "podcast.remove-gap",
  description: "Remove a time range from every track and close the gap.",
  input: { type: "object", properties: { start: { type: "number", minimum: 0 }, end: { type: "number", minimum: 0 } }, required: ["start", "end"] },
  run(project, { start, end }: { start: number; end: number }) {
    if (!(end > start)) throw new RangeError("Remove gap needs end after start.");
    // split, remove and move clips with Project methods
    return { removedSeconds: end - start };
  },
});
project.operations.register(removeGap);
project.operations.list(); // [{ name, description, input, readOnly }] for a menu or an AI tool list
project.operations.call("podcast.remove-gap", { start: 10, end: 20 }); // one Undo step

// Show agents what the data means, and offer a question that is not an edit:
const patterns = defineExtension({
  id: "patternbox.patterns",
  defaultValue: (): { name: string; bars: number[]; clipIds: string[] }[] => [],
  summary: (list) => list.map(({ name, bars, clipIds }) => ({ name, bars, clipIds })), // plain JSON for read_project
});
const listPatterns = defineOperation({
  name: "patterns.list",
  description: "List patterns with the bars where each is placed.",
  input: { type: "object", properties: {} },
  readOnly: true, // a query: no Undo step, cannot change the song
  run: (project) => project.extension(patterns).value,
});
project.extension(patterns).value; // open it once so project.extensionSummaries() includes it
project.extensionSummaries(); // [{ id: "patternbox.patterns", summary: [...] }]
```

- **Data.** `defineExtension({ id, version?, defaultValue, validate?, summary? })` describes JSON data; `project.extension(definition)` returns the song's data for it. `value` is tracked, `subscribe` reports every change including undo, redo and opening a file. `set` and `update` change it like any Project method: inside `project.edit` they join that Undo step, on their own they change the song version without an Undo step. `update` changes a mutable copy in place or takes the value the recipe returns (`count.update((n) => n + 1)`); data left equal is no change. Values are frozen JSON (no functions, dates, `undefined`, holes or non-finite numbers). Data saved by a newer `version` of the extension reads as `defaultValue()` and `set` refuses to overwrite it, so an older app cannot damage it.
- **Summary.** `summary(data)` is an optional, agent-facing view of the data: plain JSON (same rules as the data) that says what it means, such as `[{ name: "A", bars: [1, 3, 5], clipIds: [...] }]`, in the app's own words and ids the agent can use with the Project's clip operations. `project.extensionSummaries()` returns `[{ id, summary }]` for each extension that defines one and that this song has opened with `project.extension(definition)` (open each at startup); the MCP `read_project` shows the same list as `extensions`. An extension without `summary` is never shown, so raw data does not reach an agent unless the app chooses to. Keep it small: it is read on every `read_project`. It is not part of `overview()`, which describes the music only. A summary that is not JSON throws.
- **Files.** The data is saved as `extensions/<id>/data.json` inside the `.dawproject` archive with its `version`; other DAWs ignore it. Opening a file restores it; `validate(data, version)` checks or migrates it, and data it rejects reads as `defaultValue()` while staying in the file until the app changes it. An app that does not define an extension keeps its data unchanged when it opens, edits and saves the file. Any other archive file this codec does not use is kept and written back unchanged too; a file that this save writes itself takes precedence.
- **Operations.** `defineOperation({ name, description, input, run, label?, readOnly? })` takes its arguments as a JSON Schema object (the shape AI tool calls use). `project.operations.call(name, args)` checks types, required names, number ranges and field names (an object with `properties` rejects any other field unless its schema sets `additionalProperties: true`), then runs `run(project, args)` as one Undo step labelled `label` (default `description`); if `run` throws, nothing changes. Called inside `project.edit`, it joins that step, and `run` may itself use `project.edit` and `project.applyEdits`: inside an open edit both join its Undo step (`applyEdits` still rehearses first and changes nothing when it rejects, and its receipt then lists no clips). Operations belong to one Project object: register them again on a Project opened from a file. **Queries.** `readOnly: true` makes the operation a question: `call` returns the result of `run` with no Undo step and no version change, `list()` reports `readOnly`, and any Project method that changes the song inside `run` (including `set` on an extension and `project.edit`) throws and changes nothing; a note edit made directly on `clip.midi` (`edit` or `setNotes`) throws before it changes anything, so use a normal operation for writes. (A `MidiClip` from the midi package takes a write guard with `setWriteGuard`; the Project installs one on its clips while a query runs.) `run` must be synchronous, and its result should be JSON when an agent calls it.

### Page-made instruments

A MIDI track without a WebCLAP device can play a sound the page makes itself. `WorkspaceOptions.instruments` maps track IDs to core [`Sampler`](./core.md) options (`sound`, `rootNote`, `release`, `polyphony`, `volume`); the Workspace builds one `Sampler` per track and plays that track's notes into its mixer channel, so volume, pan, mute, solo, sends and inserts apply. It plays in Arrangement, Session, `renderMixRange` and the audio fallback export, which rebuild the sampler on their own context through `workspace.deviceOptions`.

```ts
import type { SoundFactory } from "@audiorective/core";
import type { ProjectTrack } from "@audiorective/daw/project";
import { Workspace } from "@audiorective/daw/runtime";

declare const kickTrack: ProjectTrack, keysTrack: ProjectTrack;
declare const pianoBuffer: AudioBuffer;
const kick: SoundFactory = (context, hit) => {
  const osc = new OscillatorNode(context);
  osc.frequency.setValueAtTime(150, hit.when);
  osc.frequency.exponentialRampToValueAtTime(50, hit.when + 0.1);
  const gain = new GainNode(context);
  gain.gain.setValueAtTime(1, hit.when);
  gain.gain.exponentialRampToValueAtTime(0.001, hit.when + 0.3);
  osc.connect(gain);
  return { output: gain, sources: [osc], duration: 0.3 };
};
const workspace = await Workspace.create(context, project, {
  instruments: { [kickTrack.id]: { sound: kick }, [keysTrack.id]: { sound: pianoBuffer, rootNote: 60, release: 0.2 } },
});
```

`instruments` can also be a function `(track) => TrackInstrument | undefined` that receives each MIDI track's `id`, `name` and `kind`. It runs for every MIDI track without a device, including tracks added before a `sync()`, so a saved song reopens without mapping names to ids first:

```ts
import { openWorkspace } from "@audiorective/daw";
import type { SoundFactory } from "@audiorective/core";

declare const kick: SoundFactory;
declare const pianoBuffer: AudioBuffer;
const sounds: Record<string, { sound: SoundFactory | AudioBuffer; rootNote?: number }> = {
  Drums: { sound: kick },
  Keys: { sound: pianoBuffer, rootNote: 60 },
};
const workspace = await openWorkspace(context, bytes, { instruments: (track) => sounds[track.name] });
```

A note starts a voice at its time with its velocity (0..1 scales the level; the sampler plays the level of the MIDI byte, `round(velocity * 127) / 127`, whether the note came from the Arrangement, a Session clip or `renderSession`, so a live Session and its render match) and is released at its end over `release`, so a one-shot sound longer than its note is cut there unless `release` is long enough. A `SoundFactory` returns the voice unstarted; the sampler starts and stops it. The instruments are code, not file content: pass the same option to `openWorkspace` or `Workspace.create` after opening (track IDs survive save and open); to put the sounds in the song file instead, use [a sampler saved in the song](#sampler-saved-in-the-song). A track with a device plays the device and ignores its entry.

The sampler plays what a sampler can: notes, and the **sustain pedal** (CC64, down from value 64, one pedal for every channel). A note-off that falls while the pedal is down releases at the next pedal-up (it keeps sounding until a pedal-up is scheduled); all-notes-off (CC120, CC123) releases at once. Everything else is ignored, so a track lane or a clip event for it has no sound on a sampler: pitch bend, mod wheel and every other controller, channel and polyphonic pressure, and program change. Use a WebCLAP device when those must be heard.

### Sampler saved in the song

A MIDI track can carry its own samples in the song file. `project.setTrackSampler(trackId, { zones })` gives the track a **saved sampler**: a list of zones, each with its own sample, the keys it answers to and how it plays. A song opened in a fresh `Workspace` with no `instruments` then sounds as it did when it was saved, which a `WorkspaceOptions.instruments` entry (code, not file content) cannot do. The saved sampler plays in the Arrangement, in Session clips, for generated notes, and in every offline render (`renderMixRange`, `renderStems`, `renderSession`, `exportAudioFallbackTo`), through the track's volume, pan, sends and inserts like any other instrument.

**Who plays a MIDI track.** The first of these that exists:

| Order | Source                               | Set by                         | In the file |
| ----- | ------------------------------------ | ------------------------------ | ----------- |
| 1     | The track's first WebCLAP device     | `project.addDevice`            | yes         |
| 2     | An `instruments` entry for the track | `WorkspaceOptions.instruments` | no          |
| 3     | The track's saved sampler            | `project.setTrackSampler`      | yes         |

A track with a device ignores its saved sampler and its entry; a track with an entry ignores its saved sampler (the sampler stays in the song, silent in that Workspace). An app that passes no `instruments` behaves exactly as before.

**Zones.** `SamplerZoneInput` mirrors the options of core [`Sampler`](./core.md), one zone per sampler:

| Field        | Meaning                                                                                                                                                                                                                                                                                                                      | Default                                             |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `id`         | Unique within the track's sampler: 1 to 64 letters, digits, `-` or `_`. Names the zone in the file and in later edits.                                                                                                                                                                                                       | `z1`, `z2`, ... the first free                      |
| `name`       | Display name such as `"Kick"`.                                                                                                                                                                                                                                                                                               | none                                                |
| `audio`      | `{ sampleRate, channels }`: 1 or 2 equal-length `Float32Array`s of finite samples, 8000 to 192000 Hz, at most 60 seconds. Copied, so later changes to your arrays do not reach the song.                                                                                                                                     | required, except for a zone the track already has   |
| `rootNote`   | MIDI note (integer 0-127) at which the sample plays at its natural pitch; other notes transpose by the difference in semitones.                                                                                                                                                                                              | 60; the zone's key when `lowNote` equals `highNote` |
| `lowNote`    | Lowest note (integer 0-127) the zone plays.                                                                                                                                                                                                                                                                                  | 0                                                   |
| `highNote`   | Highest note (integer 0-127, not below `lowNote`) the zone plays.                                                                                                                                                                                                                                                            | 127                                                 |
| `release`    | Seconds of fade-out when a voice is released (core `Sampler`'s `release`), 0 to 30.                                                                                                                                                                                                                                          | 0.005                                               |
| `volume`     | Zone level, 0 to 1 (core `Sampler`'s `volume`).                                                                                                                                                                                                                                                                              | 1                                                   |
| `chokeGroup` | Choke group: 1 to 64 letters, digits, `-` or `_`. A new note on a zone releases the sounding voices of every **other** zone with the same group, each with its own `release` fade, at the new note's start time (an open hat cut by a closed hat). A zone does not cut its own earlier notes; they layer as without a group. | none                                                |

A sampler has 1 to 128 zones; `setTrackSampler(trackId, null)` removes it. A **pitched** instrument is one zone over a key range; a **drum kit** is one zone per key (`lowNote` equal to `highNote`, so `rootNote` is that key and the sample plays unshifted). **Overlapping zones all sound**: a note plays every zone whose `lowNote`..`highNote` holds it, layered, each at its own level, so a key in two zones is two voices (a layered sound), and a key in no zone is silent. The model has no velocity layers and no round robin; to switch between sounds, give them separate ranges.

`setTrackSampler` replaces the whole sampler: a zone you leave out is removed, and a zone you give takes defaults for the fields you omit. The one thing kept is the sample: a zone whose `id` the track already has may leave `audio` out and keeps its sample, so moving a zone's range or changing its level does not resend the audio. The call throws and changes nothing for an unknown track, a track that is not a MIDI track, or an invalid zone (the message names the zone and the field); writing what the track already has changes nothing, so it makes no version and no history entry. Like every project method it makes a new version, but it is recorded for Undo only inside `project.edit(label, …)` or as an `applyEdits` operation (one Undo step there, taking an `author`); called alone it cannot be undone. It conflicts on Undo when a later change touched the track's sampler. The `applyEdits` operation `{ type: "setTrackSampler", trackId, sampler }` takes the same shape with `audio.channels` as plain arrays of numbers (suited to short sounds; set long ones through `project.setTrackSampler`).

```ts
import { Project } from "@audiorective/daw/project";

declare const project: Project;
declare const sampleRate: number;
declare const strings: Float32Array; // one note of a sampled instrument, played at C3

const keys = project.addTrack("Strings", "midi");
project.setTrackSampler(keys.id, {
  zones: [{ id: "strings", name: "Strings", audio: { sampleRate, channels: [strings] }, rootNote: 48, lowNote: 36, highNote: 84, release: 0.3 }],
});
```

**Make a drum kit.** One zone per key, from a sample for each drum. The kit below answers to the General MIDI keys for kick, snare and closed hat, so a standard drum clip plays it:

```ts
import { Project } from "@audiorective/daw/project";

declare const project: Project;
declare const sampleRate: number;
declare const samples: Readonly<{ kick: Float32Array; snare: Float32Array; hat: Float32Array }>;

const kit = [
  { key: 36, name: "Kick", pcm: samples.kick },
  { key: 38, name: "Snare", pcm: samples.snare },
  { key: 42, name: "Hat", pcm: samples.hat },
] as const;

const drums = project.addTrack("Drums", "midi");
project.addMidiClip(
  drums.id,
  { duration: 4, notes: [36, 42, 38, 42].map((pitch, beat) => ({ pitch, velocity: 0.9, start: beat, duration: 0.25 })) },
  0,
);
project.setTrackSampler(drums.id, {
  zones: kit.map(({ key, name, pcm }) => ({
    id: name.toLowerCase(),
    name,
    audio: { sampleRate, channels: [pcm] },
    lowNote: key,
    highNote: key, // one key, so rootNote is the key and the sample plays unshifted
  })),
});

// Louder kick, hat cut short: keep each sample by its id, change only the zone's fields.
project.setTrackSampler(drums.id, {
  zones: [
    { id: "kick", name: "Kick", lowNote: 36, highNote: 36, volume: 1 },
    { id: "snare", name: "Snare", lowNote: 38, highNote: 38, volume: 0.8 },
    { id: "hat", name: "Hat", lowNote: 42, highNote: 42, volume: 0.5, release: 0.02 },
  ],
});
```

Hear it with no `instruments`: `await Workspace.create(context, project)` or `openWorkspace(context, bytes)` plays the kit.

**Choke groups.** `chokeGroup` is the saved-sampler form of a pad bank's choke group (`PadBank`'s `group`): zones that share one cut each other, so an open hat (key 46) stops when a closed hat (key 42) plays. It applies to every way the track sounds: the Arrangement, Session clips, generated notes, `renderMixRange`, `renderStems`, `renderSession`, `exportAudioFallbackTo` and a reopened file. A cut starts at the new note's own start time, so a note scheduled ahead cuts at its time and one withdrawn before it starts cuts nothing; voices that start at or after that time are not touched. The group is a property of the zone: changing it is one Undo step and a new version, writing the same group again changes nothing, and it is saved in the file, listed in `overview()` and `read_project`, and accepted by `applyEdits` and the MCP operation.

```ts fragment: continues the drum-kit example above, where `drums` is its track
project.setTrackSampler(drums.id, {
zones: [
{ id: "closed", lowNote: 42, highNote: 42, chokeGroup: "hat" },
{ id: "open", lowNote: 46, highNote: 46, chokeGroup: "hat" },
],
});

````

**Tuning, detune and expression.** A saved sampler plays like the built-in sampler of [Page-made instruments](#page-made-instruments): a song or track [tuning table](#tuning-tables) moves each key's pitch, a note's `detune` and `expression` (pitch and gain curves) bend and shape it, velocity sets the level, and it plays the sustain pedal and all-notes-off and ignores the other controllers. Every zone gets the same note, so a layered key bends together.

**Live editing.** A running Workspace applies `setTrackSampler` as a light edit: notes already sounding on the old sampler end, and the next note plays the new one. Undo and Redo do the same.

**In the file.** Each zone's audio is a 32-bit float WAV entry of the `.dawproject`, `audiorective/sampler/<track ID>/<zone ID>.wav`, and the zone's keys, `release`, `volume`, `name` and `chokeGroup` are in `audiorective/state.json` under `samplers`, so the file holds the samples once, as audio, and not as text. A saved sampler survives `saveWorkspace` and `openWorkspace` sample for sample. Opening reads each WAV; a sample that is missing or cannot be decoded is skipped and `cells.warnings` (the `warnings` of `openDawProject`) says which zone of which track, while the track's other zones still play. `project.overview()` and `read_project` list each track's zones (`id`, `name`, `lowNote`, `highNote`, `rootNote`, `release`, `volume`, `sampleRate`, `channels`, `frames`, `seconds`) and never the samples.

**Other DAWs.** The standard DAWproject elements hold no sampler: another DAW opens the track with its notes and no sound unless it has an instrument of its own for them. `portabilityReport(project)` says so in its `limitations` when any track has a saved sampler; `exportAudioFallbackTo` renders the track's sound for those who need to hear it.

### Resolve saved plug-in bundles

Bundle URLs from project files are hints. An app approves a URL by returning it from `WorkspaceOptions.resolveBundle`, or returns `undefined` to decline. This applies to both workspace open functions and to `Workspace.create` with a project read by the codec.

To open a file saved from a running workspace with the same plug-ins, pass `workspace.deviceOptions`: it asks that workspace's `resolveBundle` first, then approves any bundle URL the workspace has already loaded for the same CLAP ID.

```ts
import { openWorkspace } from "@audiorective/daw";
const workspace = await openWorkspace(context, file, {
  resolveBundle: ({ pluginId }) => (pluginId === "com.oxo.music.oxosynth2" ? "/plugin/oxo-synth2.wclap" : undefined),
});
````

### Device parameters

One row shape lists the parameters of a WebCLAP plug-in and of a built-in effect, and one method changes either, so an agent or an app does not tell them apart.

```ts
const rows = workspace.deviceParameters(device.id); // { id, name, kind, min, max, default, value, step?, unit?, text? }[], tracked
const cutoff = rows.find(({ name }) => name === "filter freq")!;
project.edit("Darker", () => project.setDeviceParameter(device.id, cutoff.id, 20)); // heard at once, one Undo step, saved
const slot = effectDeviceId(track.id, "lp"); // a built-in effect is "trackId:slotId": slot IDs are unique only inside a track
project.edit("Open the filter", () => project.setDeviceParameter(slot, "frequency", 4000)); // the data setTrackEffects writes
```

- **Rows.** `id` is the CLAP parameter ID as a string (a plug-in) or `enabled`, `wet`, `mode`, `frequency`, `q` (filter), `delayTime`, `feedback` (delay), `band<i>.frequency|gain|q` (equalizer). `min`, `max`, `default` and `value` are in the row's own units: a plug-in's native scale (its `text` shows what it means, `"+15 ct"`), an effect's `unit` (`"hertz"`, `"seconds"`, `"decibel"`, `"normalized"`). `step: 1` means whole numbers only. A **choice row** (an effect's `enabled`, a filter's `mode`) also has `choices`, the labels in index order (`["off", "on"]`, `["lowpass", "highpass"]`): `value` is the index, `min` is 0, `max` the last index and `text` the current label; a numeric row has no `choices`. `text` is the plug-in's display string and appears while it describes `value`. `deviceParameters` is tracked: an effect that reads it re-runs on an edit and on a value the plug-in moves itself. It throws for an unknown device, and a plug-in no Workspace has loaded yet has no rows.
- **One authority.** A WebCLAP device's `parameters` table (`ProjectDevice.parameters`: id, name, range, default, value) holds the song's value of each parameter, and the table wins: after the Workspace loads the plug-in's `state` bytes it writes the table's values into the plug-in, so a value inside the bytes never disagrees with it. The table is filled from the plug-in's own report the first time a Workspace loads it (no Undo step, no new version) and again when the plug-in reports other parameters. `project.setDeviceState(id, bytes)` empties the table (the bytes carry their own values) and the Workspace refills it from what the plug-in then reports. `captureDeviceState` and the plug-in's own state refresh leave it alone.
- **Edits.** `project.setDeviceParameter` checks the value against the row (`min` to `max`; outside it throws, so a wrong unit stays visible) and, like a knob, snaps it to the nearest whole step counted from `min` when `step` is 1 (a tie goes up, so `53.9` applies as `54`); it returns the value applied (the index, on a choice row, which also takes its label: `setDeviceParameter(id, "mode", "highpass")`; another string throws a `RangeError` that lists the `choices`). It joins the Undo step and version of the surrounding `project.edit` or `applyEdits`, like every Project edit method. The running Workspace writes the value into the plug-in without a rebuild; while audio runs, the host moves a smooth parameter to the new value over 20 ms as value events 32 frames apart (Undo and Redo do the same), so a plug-in without parameter smoothing does not step its sound; a parameter that is an enum or a stepped one with fewer than 128 values (a switch, a mode) jumps at once, and a stopped or offline context takes every value at once. An effect smooths through its own Params. Undo puts back only the parameters the step set (a value the plug-in moved by itself meanwhile stays); if the person turned the same parameter since, Undo is a `conflict`.
- **Effects.** The method writes the same Project data as `setTrackEffects` and refuses a parameter a macro drives (set the macro with `setTrackMacroValue`). Its Undo step records the parameter, not the whole effect list: Undo puts back only that value and is a conflict only if that parameter changed since, not another parameter of the same track. A whole-chain `setTrackEffects` records the whole effect list.
- **Plug-in changes.** A value the plug-in changes itself (its own automation, the person turning its GUI) is stored in the table without an Undo step or a new version. It is what `deviceParameters` reports and what `expectedValue` is compared against.
- **Agents.** `applyEdits` has the operation `setDeviceParameter { deviceId, parameterId, value, expectedValue? }`; a stepped row snaps `value` and `receipt.deviceParameters` (`[{ deviceId, parameterId, value }]`, one per such operation in request order) holds the value applied; a different current value (beyond a relative 1e-6, absolute 1e-9 near 0) is `conflict` naming it, and the MCP tool `read_device_params` returns the rows ([MCP](./mcp.md)).
- **Files.** `saveDawProject` writes the table as the `ClapPlugin`'s `Parameters`: one `RealParameter` per row with `parameterID` (the CLAP ID), `name`, `min`, `max`, `value` and `unit="linear"`, so other DAWs can read the values; the default and `step` (which `RealParameter` has no field for) go to the `audiorective/host.json` sidecar. `openDawProject` reads `RealParameter`, `IntegerParameter` and `BoolParameter` with a `parameterID` (a row it cannot read is skipped with one warning; a `RealParameter` with `unit="normalized"` is a 0..1 fraction that the Workspace maps into the plug-in's range when it loads, `linear` or no unit is the plug-in's own value, any other unit is skipped with one warning); without the sidecar a default is the value. The plug-in's own report replaces a table that does not match it when it loads. A file saved from the Workspace reopens with the same values heard. Bitwig Studio drops a `ClapPlugin` and the sidecar, so it shows none of this.

### Editing a running project

`Workspace` watches `project.cells.revision` (and the `project` setter). Edit `Project` directly and the change is heard; there is no commit step.

```typescript
const track = project.tracks[0]!;
const clip = track.clips[0]!;
project.setTempoChanges([{ beat: 4, bpm: 60 }]); // light edit: applied automatically
project.moveClip(clip.id, track.id, 2.5); // light edit

const bass = project.addTrack("Bass", "midi"); // structural edit: topology differs
workspace.cells.needsSync.value; // true once the runtime has noticed; transport keeps playing
if (workspace.cells.needsSync.value) await workspace.sync(); // rebuild hosts and routing, clears needsSync

await workspace.flush(); // resolves when pending automatic application is done; rejects if it failed
workspace.cells.error.value; // message of the latest failed application, or null
workspace.cells.warnings.value; // frozen array of non-fatal notices (sentences), tracked
workspace.cells.warningEntries.value; // the same notices with a code, severity and time, tracked
```

**Light edits** keep the same tracks: tempo map, clips (including envelopes, fades, gain automation and warp or stretch), effect settings and macros, device state bytes, device parameter values, mixer (master volume, track volume, mute, solo, pan), volume automation, track routing and sends, adding or removing a bus track that hosts no device, and adding, removing or reordering the devices of a track that stays. They apply in place and hosts that stay stay loaded. A device change loads the new plug-ins off to the side, then rewires only that track's chain in one step while playback continues: the other tracks play on, the edited track crossfades from its old chain to the new one over 25 ms, and sounding notes on a MIDI track whose first device changed are ended. A removed plug-in's last state is kept in the Undo step that brings it back. A plug-in whose bundle cannot load is a warning and the track plays without it, as after `sync()`. Editing while playing is click-free: mixer, send and effect changes ramp over about 10 ms, and a clip edit under the playhead (move, trim, split, source range) crossfades over 12 ms from a shared cut time, so shifting audio by whole periods is inaudible. A clip trimmed to the playhead and a seek while playing fade the same way, and a device change on a playing track crossfades from the old chain to the new over 25 ms. A clip's own start and end stay hard cuts unless the clip has a fade. A channel pans a mono input with the equal-power law (about -3 dB per side at centre) and a stereo input with the stereo law, which plays the same signal 1.41 times louder at centre (2 times at the sides); the input follows the widest connection. When a device change turns a mono audio track stereo (its first plug-in, with only mono clips and no effects) or back, the track crosses between two ways into the strip, one per law, with gains scheduled ahead of time, so the level glides over the 25 ms crossfade and no graph edit is ever heard (the way is changed only while its gain is 0). The final level rule is the law's: a track with a plug-in, an effect or a stereo clip pans with the stereo law, a track of mono clips alone with the mono law. A track the project does not describe (an instrument sound, a bus) is asked what its sources carry (a probe in the audio graph) just before the swap and the last answer is kept, so the same switch applies; if nothing was sounding to measure, it plays the plain crossfade. Device changes made while a width switch is still under way (about 0.15 s) also play the plain crossfade. The timers that dispose a replaced plug-in or sampler wait on the audio clock, not the wall clock, so a busy machine cannot cut a note before its fade ends. Clip edits use a 40 ms lead before the cut (`playbackLead`), device changes 25 ms. Splitting a clip under the playhead crossfades like any other clip edit: the second half joins the 12 ms ramp at the level the seam is at, so the old source and the two halves always add up to one. Moving a playing MIDI clip keeps the notes that still sound at the playhead at the same pitch (they end where the moved note ends), ends the ones the new place no longer covers with their normal release, and starts notes the new place newly covers. A MIDI note edit ends only the sounding notes it changed or removed; a note it re-pitches or moves so that it still covers the playhead starts again at once at its new pitch with its own velocity and ends where the note ends. Clip edits stay click-free at any rate, such as a 60 Hz drag: a source cut while it is still fading in or out falls on from its current level instead of jumping. Edits coalesce: any number of edits in one synchronous burst cause one application in the next microtask. Applications never overlap. Device-state restore is asynchronous, so edits that arrive during one queue exactly one more application that reads the latest `Project`.

**Structural edits** add, remove or retype tracks (a bus without devices is a light edit). `sync()` stops transport, captures live plug-in state, reloads WebCLAP hosts and rebuilds routing; it is slow, asynchronous, can fail and interrupts sound. For that reason the workspace never runs it by itself. It sets the read-only `workspace.cells.needsSync` and leaves transport and hosts untouched, so the UI can offer a rebuild action at a moment the user accepts a glitch. `sync()` clears `needsSync` and applies everything in `Project`, including light edits made meanwhile. While `needsSync` is true the other light edits (clips, tempo, routing, devices) wait for `sync()`, or take effect if the topology is restored first; only the mixer (master volume, track volume, mute, solo, pan) and the effects and macros of tracks that are already loaded keep following the Project, so a fader never freezes while a rebuild is pending.

`workspace.cells.error` is a read-only cell holding the message of the latest failed automatic application (for example a plug-in rejecting saved state), or `null`. The next successful application or `sync()` clears it. Failures never become unhandled rejections. Edit again or call `sync()` to retry application. A media read failure publishes one error per clip in this cell. An audio fallback export rejects and aborts its destination when its render cannot read a clip's media.

`await workspace.flush()` resolves when all pending automatic application has finished and rejects with the latest failure. `checkpoint()` (and so `saveWorkspace()` and `saveWorkspaceTo()`) and `exportAudioFallbackTo(workspace, …)` wait for pending application first, but do not reject because of an earlier failure: `Project` is the document. After `dispose()` the watcher is disposed, pending applications are dropped, and `flush()` resolves without error.

Edits the runtime makes itself, such as capturing plug-in state into `Project` during `sync()` or `save()`, are marked as already applied, so they cause no second application. Callers never need to refresh the runtime after an edit: light edits propagate by themselves, and `sync()` is the one explicit operation, for a structural change reported by `cells.needsSync`.

### Warnings with a code

`workspace.cells.warnings` is the list of sentences. `workspace.cells.warningEntries` is the same list as objects, in the same order and count (`warningEntries.value[i].message === warnings.value[i]`), so an app can show a badge, filter by severity or react to one cause without matching text:

```ts
import { WORKSPACE_WARNING_CODES, type WorkspaceWarning, type Workspace } from "@audiorective/daw/runtime";

declare const workspace: Workspace;
const entries: readonly WorkspaceWarning[] = workspace.cells.warningEntries.value;
const errors = entries.filter((entry) => entry.severity === "error"); // a device that does not sound
const missing = entries.some((entry) => entry.code === "device.no-bundle");
const when = new Date(entries[0]?.time ?? 0); // time is Date.now() of the moment the Workspace recorded it
```

Each entry is frozen `{ code, severity, message, time }`. `code` names the cause and is stable: the sentence may be reworded, the code is not. `severity` is fixed per code (`WORKSPACE_WARNING_CODES` maps each code to it): `"error"` means audio is missing or wrong, `"warning"` means the song plays but differs from what the file or the caller asked for. `time` is milliseconds since the epoch when the Workspace recorded it (for a sentence that came with the file or from `WorkspaceOptions.warnings`, when the Workspace opened it). Like `warnings`, the cell is a snapshot replaced on every write, and `open` replaces it with the new file's. Offline renders (`renderMixRange`, `renderStems`, `renderSession`) return `warnings` as plain sentences and `warningEntries` as the same list with codes (the same order and count; for a dry insert the entry is the render workspace's own `effect.insert-dry`), and the MCP tools `listen` and `export_stems` pass both on.

| Code                       | Severity  | Cause                                                                                                                                                                 |
| -------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `device.no-bundle`         | `error`   | A WebCLAP device has no bundle URL and `resolveBundle` found none; it passes no audio.                                                                                |
| `device.clap-id-mismatch`  | `error`   | The bundle holds a plug-in with another CLAP ID than the device names.                                                                                                |
| `device.load-failed`       | `error`   | The bundle could not be fetched or started, or its saved state could not be restored. The sentence ends with the one-line load error.                                 |
| `device.state-not-stored`  | `warning` | A device's parameter values could not be written to the song.                                                                                                         |
| `effect.insert-dry`        | `warning` | A custom insert plays dry: no definition, a failing `create` or load, or an automation lane it cannot follow ([Custom effects](#custom-effects)).                     |
| `generator.not-defined`    | `warning` | A track's generator is not in `WorkspaceOptions.generators`; the track plays its clips only.                                                                          |
| `generator.failed`         | `warning` | A generator's `generate` threw, or returned notes that break its rules, for one window.                                                                               |
| `sidechain.source-missing` | `warning` | A sidechain's source track is gone; the insert's input is silent.                                                                                                     |
| `sidechain.input-missing`  | `warning` | A sidechain names an input the live insert does not have.                                                                                                             |
| `latency.clamped`          | `warning` | A track needs more than the 1 second of latency compensation and is clamped.                                                                                          |
| `stretch.varispeed`        | `warning` | Stretched clips of an opened file play varispeed: no `stretch` processor was given.                                                                                   |
| `stretch.render-failed`    | `warning` | The stretch processor failed on one clip; it plays varispeed.                                                                                                         |
| `stem.muted`               | `warning` | `renderStems` only: a muted track's stem is silent. Appears in a `StemsResult`, never in `cells.warningEntries`.                                                      |
| `stem.no-instrument`       | `warning` | `renderStems` only: a MIDI track with no device, `instruments` entry or saved sampler has a silent stem. Appears in a `StemsResult`, never in `cells.warningEntries`. |
| `file.read`                | `warning` | A sentence from the `.dawproject` reader, the audio decoder or the caller's `WorkspaceOptions.warnings`. Read `message`; these are not split further.                 |

### Mount playback controls

Pass `workspace.player` directly to `mountPlayer` for play, pause and seeking. Its seek bar follows the project duration in seconds, including clip and tempo edits. Programmatic seeks and stops update the view even while paused.

```typescript
import { openWorkspace } from "@audiorective/daw";
import { mountPlayer } from "@audiorective/widgets/player";

const options = { destination: context.destination }; // Route to speakers in this app.
const workspace = await openWorkspace(context, file, options);
const controls = mountPlayer(container, { player: workspace.player });

// On teardown or before mounting controls for another Workspace:
controls.dispose();
workspace.dispose(); // also disposes the project it opened
```

The same view works with `Workspace.create()` and `openWorkspace()`. Pass a `destination` in all three paths for audible output, or connect `workspace.output` to your own graph. The widget borrows the transport. Your app still decides when to stop playback at the end or loop a region.

## Runtime internals

`Workspace` is a facade over small internal modules; none is part of the `daw/runtime` surface except what `Workspace` re-exports. A collaborator receives a narrow handle (a function returning the current `Project`, the shared track-runtime map, an `isDisposed` check) and never imports `Workspace`. Project stays the only owner of persistent data. The only collaborator write is a prepared stretch the caller applies in its own undo transaction, and observable state stays in `Workspace.cells`.

| Module                                  | Owns                                                                                                                                                                             | Reads                                                     |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `runtime.ts` (`Workspace`)              | The public API, the `cells`, the track-runtime map, the graph build, transport (`play`, `pause`, `stop`, `seek`), and Project-edit reconciliation (`flush`, `sync`, light edits) | Everything below, through narrow handles                  |
| `mixer.ts` (`Mixer`)                    | The `Channel` and `SendBus` strips, send routing, and writing Project mixer values into them                                                                                     | The track map, the current Project, the master `GainNode` |
| `clip-scheduler.ts` (`ClipScheduler`)   | Scheduled audio handles, media chunk loading, decoded-buffer caches, one tick window of MIDI and audio clips                                                                     | Track runtimes and timing passed per call                 |
| `audition.ts` (`Audition`)              | The current clip or range audition cell and the clock or handle that plays it                                                                                                    | The current Project, the scheduler, the master output     |
| `clip-stretch.ts` (`ClipStretch`)       | One cancellable stretch job per clip and the prepared edit it returns                                                                                                            | The current Project                                       |
| `take-placement.ts`                     | Pure take-anchor validation and take-position maths                                                                                                                              | Nothing                                                   |
| `track-reconcile.ts`                    | Pure diffs between a live track and its Project track (effect settings, gain-automation-only edits, device keys)                                                                 | Nothing                                                   |
| `track-runtime.ts`, `project-lookup.ts` | The shared `TrackRuntime` type and a clip lookup by id                                                                                                                           | Nothing                                                   |

## Step Sequencer

`workspace.transport` is the Workspace's Clock: `transport.timeline`, `transport.attach(scheduler)` and `transport.refresh()` let any scheduler, such as an `@audiorective/sequencer` `Sequencer` created with `{ transport: workspace.transport, context: workspace.context }`, follow Workspace's beats and tempo. Pause, stop and seek reset attached schedulers; Workspace keeps play, pause, seek and tempo.

Attach a caller-owned `StepSequencer` with `workspace.transport.attach(seq)`. Route each lane's `output` (or your `onHit` voices) to a caller-selected mix path. The attached sequencer uses Workspace's Clock windows and tempo mapping. Edits to its lanes and steps re-queue pending hits, and transport pause, stop and seek reset its scheduled events. Call the returned detach function (or `seq.dispose()`) to remove only this sequencer. An attached live pattern belongs to the current app session. Saveable Arrangement clips belong to Project.

## Session scenes and clip slots

The Session grid is part of the song, apart from the Arrangement: an ordered list of scenes and, for each scene and track, a slot holding at most one clip that is not on the timeline. `sessionFor(project)` (from `@audiorective/daw/project` or the root) returns the one `ProjectSession` of a Project. Unlike `selectionFor`, it is song content: saved in the file, undoable inside `project.edit` and part of `project.cells.version`.

```ts
import { sessionFor } from "@audiorective/daw/project";

const keys = project.addTrack("Keys", "midi");
const vocal = project.addTrack("Vocal", "audio");
const sampleRate = 48000;
const pcm = new Float32Array(sampleRate);
const session = sessionFor(project);
const verse = session.addScene({ name: "Verse" });
const chorus = session.addScene({ name: "Chorus", afterSceneId: verse.id });
const slot = { trackId: keys.id, sceneId: verse.id };
const clip = session.setMidiClip(slot, { notes: [{ pitch: 60, velocity: 1, start: 0, duration: 1 }], duration: 4 }, { name: "Chords" });
session.setAudioClip({ trackId: vocal.id, sceneId: verse.id }, { sampleRate, channels: [pcm] });
session.duplicateScene(verse.id); // copies every slot clip, right after Verse
session.moveClip(slot, { trackId: keys.id, sceneId: chorus.id }); // same kind of track; replaces the target's clip
session.copyToArrangement(slot, { atBeat: 16 }); // a copy on the timeline; the slot keeps its clip
session.copyToArrangement(slot, { atBeat: 32, linked: true }); // same, but sharing the slot clip's notes
session.copyToSlot(clip.id, { trackId: keys.id, sceneId: chorus.id }, { linked: true }); // a linked copy of any timeline or slot clip, in a slot
```

- `session.scenes` (tracked) lists `{ id, name }` in order; `clipAt({ trackId, sceneId })` (tracked) returns the slot's clip or `null`, also for an unknown scene or track. `midiClipAt(slot)` and `audioClipAt(slot)` return the same clip already typed as `MidiClip` or `AudioClip`, and `null` when the slot is empty or holds the other kind, so `session.midiClipAt(slot)?.midi.edit(...)` needs no cast.
- `addScene({ name?, afterSceneId? })`, `renameScene`, `removeScene` (drops the scene's clips), `moveScene(sceneId, index)` (puts the scene at that position and keeps its clips; the same position is no change) and `duplicateScene(sceneId, { afterSceneId? })` (the copy is named "… copy" and has new clip ids).
- `setMidiClip(slot, data, { name? })` takes what `addMidiClip` takes; `setAudioClip(slot, audio, { name? })` what `addAudioClip` takes. Each replaces the slot's clip. `moveClip(from, to)` keeps the clip's id; `clearSlot(slot)` empties a slot.
- `copyToArrangement(slot, { trackId?, atBeat? | atSeconds?, linked? })` needs exactly one position, in the unit you prefer (the tempo map converts), and a track of the clip's kind (default: the slot's track). `linked: true` makes a MIDI copy that shares the slot clip's notes.
- `copyToSlot(clipId, slot, { linked? })` puts a copy of a timeline or slot clip in a slot of a track of the same kind, replacing what it held; the source stays. With `linked: true` a MIDI copy shares the source's notes and events, so an edit through any member (slot or timeline) changes all of them, live, as one Undo step. `makeClipUnique`, `clearSlot` and `removeScene` leave the rest of a group linked; `duplicateScene` copies are independent. Slot clips of a group on different tracks each play into their own track's instrument. See [Linked clips](#linked-clips).
- A slot clip is an ordinary `ProjectClip` whose `time` is 0. **Works on slot clips by id:** `setClipLoop`, `resizeClip` (the clip keeps `time` 0), `setClipSourceRange`, `setClipName` and `clipName`, `setAudioClipEnvelope`, `setAudioClipGainAutomation`, `applyAudioClipStretch`, `clip.midi.edit` and the `setClipName` and `editNotes` edits of `applyEdits`. **Timeline only, never touching slot clips:** `moveClip`, `duplicateClip`, `splitClip`, `removeClip` (use `clearSlot`), `rippleDelete`, `findClips`, `overview().tracks` (slot clips are in `overview().session`) and the `copyRange` and `moveClip` edits. `auditionAudioClip` takes slot clips too.
- Every session edit inside `project.edit` joins that Undo step, including note edits in a slot clip; each one advances `project.cells.version`. `project.snapshot()` copies the grid, and removing a track removes its slots.
- Errors: an unknown scene or track throws `RangeError("Project session has no scene or track with that id.")`; a clip that does not fit its track's kind (a MIDI clip on an audio or bus track, or `moveClip` and `copyToArrangement` across kinds) throws `RangeError("Project session slot clip must match its track kind.")`.

- `session.sceneBeats(sceneId, { atBeat? })` (tracked) is how long a scene lasts, in beats: its longest slot clip, or one bar of the song's meter when no slot has a clip. A MIDI clip counts one pass of its content (its window, or its loop alone), an audio clip its duration read through the tempo map from `atBeat`, the beat the scene starts at (default 0; it matters only when the tempo changes). `renderSession` uses this one function for every scene, and the live `playChain` applies the same rule (longest clip, a bar when empty), so a scene lasts the same in the export, under the chain and in the recipe below. It throws the unknown-scene `RangeError` for a scene that does not exist.

DAWproject saves it as `<Scenes>` after `<Arrangement>` (clips that share notes with another clip, on the timeline or in a slot, are written once and the others as `reference`): one `<Scene id name>` with a `<Lanes>` holding a `<ClipSlot track="…">` for each filled slot, whose `<Clip>` is written exactly like an arrangement clip (audio windows, loops and shared recordings included). An empty slot is no `ClipSlot`, so scenes without clips stay valid. A file without `<Scenes>` opens with no scenes.

### Capture a clip-grid performance into the arrangement

To keep what a Session performance plays as ordinary timeline clips, lay the scenes back to back and copy each slot clip to the scene's start. A clip shorter than its scene repeats until the scene ends, as a launched clip loops, so the last copy is cut to the scene's end. `sceneBeats` gives each length, so the result lands on the same bars `renderSession` renders; a looped MIDI clip is copied as its loop alone (the Session plays no lead-in). The recipe is one Undo step and leaves the grid untouched.

```ts
import { sessionFor, type Project } from "@audiorective/daw/project";

/** Place `sceneIds` on the timeline back to back from `startBeat`, as the Session plays them; returns the beat where the last scene ends. */
function captureScenes(project: Project, sceneIds: readonly string[], startBeat = 0): number {
  const session = sessionFor(project);
  const tempo = project.tempoMap;
  let cursor = startBeat;
  project.edit("Capture scenes", () => {
    for (const sceneId of sceneIds) {
      const end = cursor + session.sceneBeats(sceneId, { atBeat: cursor });
      const startSeconds = tempo.beatToSeconds(cursor);
      const endSeconds = tempo.beatToSeconds(end);
      for (const track of project.tracks) {
        const slot = { trackId: track.id, sceneId };
        const clip = session.clipAt(slot);
        if (!clip || !(clip.duration > 0)) continue;
        if (clip.kind === "midi") {
          const loop = clip.loop;
          const pass = loop ? Math.min(loop.endBeat - loop.startBeat, clip.duration) : clip.duration;
          for (let at = cursor; at < end - 1e-9; at += pass) {
            let copy = session.copyToArrangement(slot, { atBeat: at });
            if (loop) {
              project.setClipLoop(copy.id, null);
              copy = project.setClipSourceRange(copy.id, { start: loop.startBeat, end: loop.startBeat + pass });
            }
            if (at + pass > end + 1e-9) project.resizeClip(copy.id, { end });
          }
        } else {
          for (let at = startSeconds; at < endSeconds - 1e-9; at += clip.duration) {
            const copy = session.copyToArrangement(slot, { atSeconds: at });
            if (at + clip.duration > endSeconds + 1e-9) project.resizeClip(copy.id, { end: endSeconds });
          }
        }
      }
      cursor = end;
    }
  });
  return cursor;
}

const [verse, chorus] = sessionFor(project).scenes;
const endBeat = captureScenes(project, [verse.id, verse.id, chorus.id]);
```

Pass `linked: true` to `copyToArrangement` to keep each repeat of a MIDI pattern sharing its notes, so one edit changes every placement. `renderMixRange` over `{ startBeat: 0, endBeat }` then renders what `renderSession` rendered for the same scenes.

## Clip Launcher

`workspace.cells.session` is a [`ClipLauncher`](./launcher.md) over the Project's audio and MIDI tracks, built from `sessionFor(project)`, as a cell: `session.value.tracks[trackId].clips[i]` is the Session clip of scene `i` on that track, `null` for an empty slot, a file-backed audio clip or a MIDI clip on a track with neither a device nor an [`instruments`](#page-made-instruments) entry, and `session.value.launchScene(i)` launches scene `i`. The launcher is made with `emptySlots: "stop"`, so launching a scene (or each entry of `playChain`) stops the tracks whose slot in that scene is empty, on the scene's boundary; a `launchScene([clipA, clipB])` clip list leaves other tracks alone. Adding, duplicating, renaming, moving or removing a scene changes the launcher in place (`insertScene`, `removeScene`, `moveScene`, scene names): clips in other scenes keep playing, a launch already waiting keeps its clips and `clip.index` follows the move; only a clip in a removed scene stops. Other edits replace only the clips they change. A file-backed audio slot clip (what a file opened with `openWorkspace` from a Blob holds) has no launcher clip until its audio has been read into memory, then `session.value.tracks[t].clips[i]` and `sessionClip` fill in (tracked readers re-run). That copy costs memory: the clip's window, or the whole recording when the clip loops, as 32-bit floats per channel, plus the launcher's own buffer. A MIDI Session clip loops over its length through the track's first device or its instrument; notes still sounding are released when the track changes clip, stops or returns to Arrangement, and that track's Arrangement MIDI is not sent while a Session clip holds it. Non-note MIDI events in a clip are not sent from Session. `workspace.sessionClip(trackId, clipId)` finds the launcher clip of a slot clip by its ID (a tracked reader; a timeline clip has none, and a file-backed one has none until its audio is read). Launch with the launcher's own commands: `workspace.sessionClip(t, c).launch({ quantize: "4n" })`, `session.value.launchScene([clipA, clipB])` (one boundary for every listed track), `session.value.tracks[t].stop()` (back to Arrangement), `session.value.cancelQueued()`, and read `session.value.playing`, `queued` and each clip's cells. The launcher's [`quantize` cell](./launcher.md#layer-1-tracks-of-buffers) defaults to a bar of the Project's time signature; set it to `"4n"` for a beat or `"none"` for now.

A launched clip plays through the track's devices, inserts and mixer (it is the launcher track's output connected to the track input) and takes that track away from Arrangement until it is stopped or a one-shot ends. Tracks that are not launched keep playing as before. Audio Session clips loop at their original sample rate and length and keep their recorded speed (`warp: false`); `clip.configure({ loop: false })` makes one a one-shot that returns the track to Arrangement at its exact audio end. A Session clip sends its controllers, pitch bend, program changes and pressure as the Arrangement does for the same content: the values before the clip's window (its loop, for a looped clip) are carried to the start of every pass, and a pedal still down at a pass end is released there. When the clip stops, is replaced, or the transport stops or pauses, each performance controller it moved goes back to rest (pedal up, bend centre; the curated list in [MIDI](midi.md)), unless a later clip took it over; a seek chases the new position instead, so a pedal held on both sides is not lifted.

An app that only plays Session clips, such as a groovebox whose scenes are `sessionFor(project)` scenes, sets `workspace.arrangement.value = false` (or `arrangement: false` when creating or opening the Workspace): the timeline is not played, so a track with nothing launched is silent and clip positions are never heard. It can be switched while playing; off releases Arrangement sound at once. `session.value.playChain([0, 0, 1, 2])` plays scenes back to back for their lengths and then stops (see [Song chains](./launcher.md#song-chains)).

The launcher follows `workspace.transport`: a launch made while stopped waits for `play()`, Pause freezes it and Play starts fresh (clips are silent, waiting launches keep their place), Stop and Seek clear it, a tempo change moves waiting boundaries with the beat and keeps playing clips going. Session edits (and clip edits, which the running Workspace applies by itself) replace the Session clips to match, and a Session clip whose slot clip is replaced or cleared is stopped at once. `sync()` (a structural rebuild) replaces the launcher, so read `workspace.cells.session.value` inside the effect that uses it. The launcher is built the first time `session` or `sessionClip` is read (an app that never launches clips never copies their audio), and a clip's audio is read when the launcher is built or the clip is replaced. DAWproject stores the Arrangement, the scenes with their slot clips, and media; what is launched or queued is runtime state and is not saved. File-backed media plays only in the Arrangement.

```ts
import { mountClipGrid } from "@audiorective/widgets";

import type { ProjectClip, ProjectTrack } from "@audiorective/daw/project";

declare const drums: ProjectTrack, bass: ProjectTrack; // tracks that hold Session clips
declare const drumsClip: ProjectClip, bassClip: ProjectClip;
declare function showError(error: unknown): void;
const session = workspace.cells.session.value;
const verseDrums = workspace.sessionClip(drums.id, drumsClip.id)!;
const verseBass = workspace.sessionClip(bass.id, bassClip.id)!;
session.quantize.value = "4n";
const grid = mountClipGrid(root, {
  launcher: session,
  launch: async (command) => {
    try {
      await workspace.play(); // a launch made while stopped would wait for play
      command();
    } catch (error) {
      showError(error);
    }
  },
});
grid.setLayout({
  tracks: [
    { track: session.tracks[drums.id]!, label: "Drums" },
    { track: session.tracks[bass.id]!, label: "Bass" },
  ],
  scenes: [
    {
      label: "Verse",
      clips: [
        { track: session.tracks[drums.id]!, clip: verseDrums, label: "Drum loop" },
        { track: session.tracks[bass.id]!, clip: verseBass, label: "Bass loop" },
      ],
    },
  ],
});
// Tear down the DOM view while leaving the borrowed Workspace available.
grid.dispose();
```

## Effects

`ProjectTrack.effects` is the ordered snapshot of a track's inserts: the built-in kinds (Filter, PingPongDelay, Equalizer, Compressor, Limiter and Reverb slots), for an effect your own app defines [custom slots](#custom-effects), and [rack slots](#patches-on-tracks), a patch of wired modules as an insert. A bus track has the same effects. (In this guide "effects" are a track's own ordered inserts; a modular synth or user-routed graph is [`@audiorective/rack`](./rack.md).) The built-in kinds are filter, delay, EQ, compressor, limiter and reverb; nothing else is built in. The track's runtime effect chain is a data-driven layer over an [`EffectChain`](./effects.md#effectchain): it owns its effects, keeps processors with the same slot ID and type across edits, and reorders, adds and removes them with the chain's click-free crossfades. An empty chain passes audio through. Bypass (`enabled: false`) sets the effective mix to dry while preserving the configured mix. Filter accepts lowpass or highpass, 20–20,000 Hz and Q 0.1–20. Delay accepts 0.01–1 second and feedback 0–0.95. Both accept a mix from 0–1. An EQ slot is `{ id, type: "eq", enabled, wet, bands }`; each band uses `{ frequency, gain, q }` and follows the [Equalizer ranges](./effects.md#parametric-equalizer), and edits retain a slot's Equalizer when its band count stays the same.

A **compressor** slot is `{ id, type: "compressor", enabled, wet, threshold, ratio, knee, attack, release }` and wraps [`Compressor`](./effects.md#compressor-and-limiter): `threshold` -100 to 0 dBFS, `ratio` 1 to 20, `knee` 0 to 40 dB, `attack` 0 to 1 s and `release` 0.001 to 5 s. A new slot starts at -24 dB, 4:1, 6 dB, 3 ms and 250 ms; the effect's make-up gain stays at 0 dB and is not in the slot. A **limiter** slot is `{ id, type: "limiter", enabled, wet, threshold, release }` and wraps `Limiter`: `threshold` (the ceiling) -100 to 0 dBFS and `release` 0.001 to 5 s, starting at -1 dB and 50 ms. The limiter's 5 ms look-ahead is declared latency, so `effects.latency`, `workspace.cells.latency` and the mixer's compensation count it: the other tracks stay in time with a limited one, and offline renders drop the lag from the front. Both run in an AudioWorklet that loads asynchronously; the Workspace waits for it before it plays or renders, and a worklet that fails to load adds a line such as `Track "Lead" insert "comp": effect "compressor" could not load: …` to `workspace.cells.warnings` and leaves only the dry share (see [the effects guide](./effects.md#compressor-and-limiter)).

A **reverb** slot is `{ id, type: "reverb", enabled, wet, decay, preDelay }` and wraps [`Reverb`](./effects.md#reverb): `decay` 0.1 to 10 s (the time for the tail to fall 60 dB; default 1.5) and `preDelay` 0 to 1 s (silence before the tail; default 0.01). No audio is saved with the song: the impulse response is generated from `decay` and the context's sample rate with seeded noise, so the same slot sounds the same live, in an offline render and in a reopened file, and any app that calls `reverbImpulse(decay, sampleRate)` from `@audiorective/effects` gets the same samples. `wet` is the reverb's level against the dry signal.

Automation lanes and effect macros reach every audio-rate parameter of these kinds: `threshold`, `ratio`, `knee`, `attack` and `release` on a compressor, `threshold` and `release` on a limiter, `preDelay` on a reverb, and `wet` on all of them. A reverb's `decay` is not audio-rate: writing it builds a new impulse response and crossfades to it while the old tail rings out (see [Reverb](./effects.md#reverb)). It takes no lane and no macro target (`setParameterAutomation` throws); change it with `setDeviceParameter`.

```typescript
const track = project.addTrack("Lead", "midi");
project.setTrackEffects(track.id, [
  { id: "filter", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 1200, q: 0.7 },
  { id: "delay", type: "delay", enabled: true, wet: 0.35, delayTime: 0.25, feedback: 0.25 },
]);
```

Use `project.setTrackEffects(trackId, slots)` for headless project edits and await `workspace.flush()` when you need to wait for the effects to reflect that edit. A running Workspace applies the edit to the effects in the task turn that made it, preserving transport and loaded WebCLAP hosts. The signal runs from the track's source through its hosted devices, then the effects, then the mixer. A device or effect that adds latency is lined up with the other tracks (see [Latency compensation](#latency-compensation)). `workspace.trackEffectOutput(trackId)` borrows the effects' pre-mixer output for an analyser. Disconnect only the analyser you connected, or remount it if a structural edit rebuilt that track.

`project.setTrackEffectPreset(trackId, { effects, macros })` replaces a track's insert setup and macro settings in one edit. Macro settings are in `track.effectMacros` (see [Effect macros](#effect-macros)). Await `workspace.flush()` after structural effects edits. Bind a UI knob to `workspace.trackMacroValue(trackId, macroId)` for reads and `project.setTrackMacroValue(trackId, macroId, value)` for edits: a running Workspace moves the native macro timeline and every mapped parameter on the audio thread in the task turn that made the edit, without stopping transport. Project archives preserve mappings and positions in Audiorective metadata. The rendered audio fallback carries the audible settings to other DAWs.

The DAW's Devices panel inserts, adjusts, bypasses, reorders and removes Filter, Delay, EQ, Compressor, Limiter, Reverb and [Rack](#patches-on-tracks) slots (it does not insert custom ones, which come from `setTrackEffects`). DAWproject uses vendor-specific `BuiltinDevice` entries in order and versioned JSON settings in `plugins/`. Open the project in Audiorective to edit the inserts. Use the audio fallback when sharing the processed sound with another DAW.

Use `workspace.trackEffectOutput(trackId)` to connect a borrowed spectrum analyser. Use `workspace.trackFilterResponse(trackId, slotId, frequencies, magnitudes, phases)` to draw the live response for a Filter or Equalizer slot. Apply editor mutations with `setTrackEffects()` so the controls, audio and saved settings share one owner.

### Custom effects

An app puts its own effect on a track or bus by defining it, giving the definition to the Workspace, and adding a `custom` slot. The definition is a `defineEffect({ id, name, parameters, create })` from `@audiorective/daw/project` (no DOM needed). `parameters` lists the numeric parameters a slot carries (`{ id, name, min, max, default, step?, unit? }`); `create(context, slot)` returns an [`Effect`](./effects.md#writing-your-own-effect) (or a Promise of one) whose `params` has one numeric param per parameter `id`. `definition.slot({ id, enabled?, wet?, values? })` builds the slot, with the table filled from the defaults, so you never write it by hand.

For an effect backed by an AudioWorklet, see the worked [bit crusher](./effects.md#an-effect-that-runs-on-the-audio-thread).

```typescript
import type { SchedulableParam } from "@audiorective/core";
import { Project, defineEffect, effectDeviceId } from "@audiorective/daw/project";
import { Workspace } from "@audiorective/daw/runtime";
import { Effect, type EffectOptions } from "@audiorective/effects";

/** Soft-clipping fuzz: `drive` is the gain in front of a tanh waveshaper. */
class Fuzz extends Effect<{ drive: SchedulableParam }> {
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const pre = new GainNode(ctx);
    const curve = new Float32Array(1025);
    curve.forEach((_, i) => (curve[i] = Math.tanh((i / 512 - 1) * 3)));
    const shaper = new WaveShaperNode(ctx, { curve });
    pre.connect(shaper);
    super(
      ctx,
      { input: pre, output: shaper },
      ({ param }) => ({ params: { drive: param({ default: 4, bind: pre.gain, min: 1, max: 20 }) }, cells: {} }),
      opts,
    );
  }
}

const fuzz = defineEffect({
  id: "myapp.fuzz",
  name: "Fuzz",
  parameters: [{ id: "drive", name: "Drive", min: 1, max: 20, default: 4 }],
  create: (context) => new Fuzz(context),
});

const song = new Project({ bpm: 120 });
const lead = song.addTrack("Lead", "audio");
song.setTrackEffects(lead.id, [fuzz.slot({ id: "fuzz", wet: 0.8, values: { drive: 8 } })]);

const audioContext = new AudioContext();
const live = await Workspace.create(audioContext, song, { effects: [fuzz] });
song.edit("More drive", () => song.setDeviceParameter(effectDeviceId(lead.id, "fuzz"), "drive", 12)); // heard at once, one Undo step, saved
await live.flush();
```

- **Definitions are not saved.** The song stores the slot (`effect` ID, `enabled`, `wet`, and the table with each parameter's range, default and value); the code lives in the app, so pass `effects` again when you open a file (`Workspace.create`, `openWorkspace`, `workspace.open`). `WorkspaceOptions.effects` IDs must be unique.
- **Parameters.** The Workspace writes every table value into `effect.params[id]` when it builds the effect and again on every edit (`setDeviceParameter`, `setTrackEffects`, Undo), without rebuilding it, so `create` runs once per slot. A table parameter the created effect does not expose as a numeric `param` is ignored with one warning. `create` may be asynchronous, and the Workspace also waits for the created effect's `ready` (an effect that loads an AudioWorklet or another resource) before `Workspace.create`, `sync()` or a light edit resolves, so the song never plays or renders through a slot that is still loading. There is no timeout: a `create` or `ready` that never settles keeps those calls pending. Slots are listed by `workspace.deviceParameters(effectDeviceId(trackId, slotId))` as `enabled`, `wet`, then the table, and set like any effect parameter, including through `applyEdits` with `expectedValue` and the MCP tools.
- **`enabled` and `wet`** work as on the built-in kinds: a bypassed slot or `wet: 0` passes dry audio. Reordering, bypassing and removing slots keeps the chain click-free, and a removed slot's effect is disposed, as is every effect when the Workspace is.
- **A slot it cannot build passes dry audio.** When the Workspace has no definition with the slot's `effect` ID, or `create` throws, rejects or does not return an `Effect`, or the effect's loading fails (its `ready` rejects; the warning reads `effect "myapp.fuzz" could not load: <message>.` and the effect is disposed), the chain stays intact and `workspace.cells.warnings` gets one line such as `Track "Lead" insert "fuzz": effect "myapp.fuzz" has no definition in this Workspace.` The slot stays in the song, so a later Workspace that has the definition plays it.
- **Renders and files.** `renderMixRange`, `renderStems`, `renderSession` and `exportAudioFallbackTo` build the same effects on their offline contexts, so a render includes them. A slot that cannot be built passes dry in a render exactly as it does live, and the sentence comes back in the result's `warnings` (`exportAudioFallbackTo` refuses instead; see [A render passes a missing effect dry](#a-render-passes-a-missing-effect-dry)). `saveDawProject` writes the slot as a `BuiltinDevice` with `deviceID="audiorective.insert.custom"` and `deviceName` the effect ID, in the same JSON state entry as the built-in inserts, and `openDawProject` restores order, `enabled`, `wet`, effect ID and table. Other DAWs do not play it; use the audio fallback to share the sound.
- **Latency.** An effect that declares `latency` in its build callback delays the track, and the Workspace aligns the other tracks to it ([Latency compensation](#latency-compensation)).
- **Limits.** Parameters are numbers, there is no effect state beyond the table, and no custom slot on the master. Parameter IDs cannot be `wet` or `enabled` or contain `:`. A custom effect's parameters (and its `wet`) take [parameter automation](#parameter-automation) and [macro targets](#effect-macros) when the created effect has a schedulable param (`param({ bind })`) of that ID; a parameter a macro drives cannot take a lane, and a macro target on a plain `Param` or a slot that passes dry drives nothing.

### Patches on tracks

A module ([`defineModule`](./modules.md)) is a processor declared as data, and a [rack](./rack.md) keeps wired modules equal to a patch of plain JSON. A track uses them in three ways, and in each the patch is part of the song: saved with it, edited as one Undo step and played the same live and in every offline render. Give the Workspace the module types a patch may name (`WorkspaceOptions.modules`, each a type or a `catalogEntry(Type, options)` that builds with construction options such as a `MidiToCv` `scale`; `audio-in`, `audio-out` and `midi-to-cv` are always there), and pass them again when opening a file.

**A module as an insert.** `moduleEffect(Type, options?)` from `@audiorective/daw/runtime` makes an `EffectDefinition` from a module type with an audio input and an audio output (`options.input` and `options.output` pick other jacks): every number param of the module is a parameter of the effect with the module's range, unit and step, and the track's stereo audio runs through the module. Pass it in `WorkspaceOptions.effects` and use it like any [custom effect](#custom-effects); its params take lanes and macros.

**A patch as an insert.** A `rack` slot holds a whole patch: `rackSlot({ id, patch, parameters? })` builds one (`enabled` true and `wet` 1 unless given). The track's audio enters the patch through its `audio-in` modules and leaves through its `audio-out` modules to the next insert, in stereo; modules with `voices` jacks do not fit an insert (a `voices` jack of one voice is mono). The patch's latency (the sum of the `latency` of the modules on the longest path from an `audio-in` to an `audio-out`) is the insert's latency, so the track lines up with the others and `wet` and bypass keep the dry signal in time. The rack is built from the slot on every context, so an offline render has the same patch, latency and sound as the live Workspace.

```typescript
import { defineModule, jack, param } from "@audiorective/core";
import type { Patch } from "@audiorective/rack";
import { Project, effectDeviceId, rackSlot } from "@audiorective/daw/project";
import { Workspace } from "@audiorective/daw/runtime";

const Amp = defineModule({
  type: "amp",
  title: "Amp",
  params: { gain: param.number({ default: 1, min: 0, max: 4, label: "Gain" }) },
  jacks: { in: jack.audioIn(), out: jack.audioOut() },
  build: ({ context, signals, jacks }) => {
    const gain = new GainNode(context, { gain: 0 });
    signals.gain.connect(gain.gain);
    jacks.in.connect(gain).connect(jacks.out);
  },
});
const patch: Patch = {
  version: 1,
  modules: [
    { id: "in", type: "audio-in" },
    { id: "amp", type: "amp", params: { gain: 0.5 } },
    { id: "out", type: "audio-out" },
  ],
  cables: [
    { from: "in.out", to: "amp.in" },
    { from: "amp.out", to: "out.in" },
  ],
};

const song = new Project({ bpm: 120 });
const track = song.addTrack("Pad", "audio");
// `parameters` lists what the insert exposes: one row per "moduleId.paramName", with the range the module type gives it.
song.setTrackEffects(track.id, [
  rackSlot({ id: "rack", patch, parameters: [{ id: "amp.gain", name: "Gain", min: 0, max: 4, default: 1, value: 0.5 }] }),
]);

const audioContext = new AudioContext();
const live = await Workspace.create(audioContext, song, { modules: [Amp] });
song.edit("Quieter", () => song.setDeviceParameter(effectDeviceId(track.id, "rack"), "amp.gain", 0.25)); // heard at once, one Undo step
await live.flush();
```

**A patch as an instrument.** `project.setTrackPatch(trackId, { patch, parameters?, voices? })` gives a MIDI track a patch to play (`null` removes it; `voices` is how many voices the modules carry, 1 to 16, default 8). A `midi-to-cv` module ([`MidiToCv`](./midi.md)) takes the track's notes (clips, a generator, `workspace.playNote` and Session clips all play into it: note on and off, pitch bend, the mod wheel, two controllers, the sustain pedal and all-notes-off) and an `audio-out` module sends the sound into the track's inserts (its `voices` jack sums the voices). The track plays its first WebCLAP device, else its `WorkspaceOptions.instruments` entry, else its patch, else its [saved sampler](#sampler-saved-in-the-song). Detune and expression curves of a note are not applied (the sampler's `appliesExpression`), and the patch's own latency is not added to the track's.

**Exposed parameters.** A patch lists the params it exposes as device parameters (`parameters`, one row `{ id: "moduleId.paramName", name, min, max, default, value, step?, unit? }` each; only number params). A row's `value` is always the patch's value (the patch is the one place a value is stored; a param the patch leaves out takes the row's `default`). The rows are listed by `workspace.deviceParameters(deviceId)` (`kind: "effect"` for a rack insert at `effectDeviceId(trackId, slotId)`, `kind: "patch"` for an instrument at `patchDeviceId(trackId)`), set with `project.setDeviceParameter`, automated with `project.setParameterAutomation(deviceId, "moduleId.paramName", points)` and driven by [macros](#effect-macros) (insert only), like any effect parameter; a running rack follows them without being rebuilt. `workspace.exposePatchParameter(target, ref, exposed = true)` adds or drops one row from the module type's description as one Undo step, and a lane on a row that goes goes with it.

**Editing a patch.** The patch's `layout` (where each module sits on an editor's canvas, see [Rack](./rack.md)) is saved with it and moved with `rack.move(id, x, y)`, one Undo step. The patch's `app` data (and a module's and a cable's, [App data](./rack.md#app-data): cable colours, a nickname) is saved with it too, set with `rack.setApp(target, app)` or in the cable passed to `connect`, and undone with the edit that changed it. `workspace.patchRack(target)` is the live rack of an insert (`{ trackId, slotId }`) or an instrument (`{ trackId }`): a [hosted rack](./rack.md#under-a-host), so `add`, `remove`, `connect`, `disconnect`, `setParam`, `check` and `problems` work, each verb is checked against the catalog like any rack's and each accepted one is one Undo step of the song, labelled with what it did (`Connect osc.saw to amp.in`); a refusal comes back as the verb's verdict and changes nothing. Undo and redo move the cables, modules and params and the rack follows. A rack is rebuilt when its insert is added again or its instrument changes its voices, so read it from the Workspace again instead of keeping it. `project.editPatch(target, patch, parameters?)` is what the rack calls: it replaces the patch data like `setTrackEffects` does, joins the surrounding `project.edit`, and called alone writes the song with no Undo step (how a knob follows the pointer). The agent tools of `@audiorective/rack/mcp` (`rackTools`) work on the rack `patchRack` returns.

**Files.** `saveDawProject` writes a rack slot as a `BuiltinDevice` with `deviceID="audiorective.insert.rack"` in the same JSON state entry as the other inserts, and a patch instrument under `patches` of `audiorective/state.json`, which is **version 6**; a file written before it (version 5 and earlier) opens with no patch instrument, and a reader of version 5 refuses a version 6 file. Other DAWs do not play a patch: the portability report says so and the rendered audio fallback carries the sound. A patch that names a module type the Workspace lacks still opens and keeps its data; the module is missing (`rack.problems` says why) and the insert is silent.

### Parameter automation

Every value a person can move can follow a curve over the song, the way a track's volume does: a built-in or custom effect's parameter, a WebCLAP plug-in's parameter, and a track's pan and send levels. `track.parameterAutomation` holds one lane per automated parameter on the track that owns it, `{ deviceId, parameterId, points }`, and `points` are `AutomationPoint`s in project seconds with the volume curve's rules (finite, 0 or more, unique times; `shape` `"linear"` ramps to the next point and `"hold"` keeps the value until it; the last point is stored as `"hold"`). A track without lanes has `[]`, and a file without lanes opens with none.

| Target          | `deviceId`                        | `parameterId`                                                                                                                                                                                                 | `value` range                   |
| --------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Built-in effect | `effectDeviceId(trackId, slotId)` | `wet`; `frequency`, `q` (filter); `delayTime`, `feedback` (delay); `band<i>.frequency`, `band<i>.gain`, `band<i>.q` (equalizer). Not the choice rows `enabled` and a filter's `mode` (a lane is numeric only) | the row's `min` to `max`        |
| Custom effect   | `effectDeviceId(trackId, slotId)` | `wet` and a row of the effect's table                                                                                                                                                                         | the row's `min` to `max`        |
| WebCLAP plug-in | the device's ID                   | a row of its parameter table (`workspace.deviceParameters(deviceId)`), once the plug-in has loaded                                                                                                            | the row's `min` to `max`        |
| Track mixer     | `mixerDeviceId(trackId)`          | `pan`, or `send:<busId>` for the level of one of the track's sends                                                                                                                                            | -1 to 1; a send level 0 or more |

A track's volume keeps its own curve, `setVolumeAutomation`; a lane on `volume` is refused with a pointer to it.

```typescript
import { mixerDeviceId, effectDeviceId } from "@audiorective/daw/project";

project.edit("Sweep the sound", () => {
  // A built-in filter opens over eight seconds, the track pans left to right, and a plug-in parameter steps up.
  project.setParameterAutomation(effectDeviceId(track.id, "lp"), "frequency", [
    { time: 0, value: 300, shape: "linear" },
    { time: 8, value: 8000, shape: "hold" },
  ]);
  project.setParameterAutomation(mixerDeviceId(track.id), "pan", [
    { time: 0, value: -1, shape: "linear" },
    { time: 8, value: 1, shape: "hold" },
  ]);
  project.setParameterAutomation(device.id, "29", [{ time: 4, value: 90, shape: "hold" }]);
});
project.setParameterAutomation(mixerDeviceId(track.id), "pan", []); // an empty list removes the lane
```

- **Editing.** `project.setParameterAutomation(deviceId, parameterId, points)` replaces one lane, adds it when it does not exist and removes it for an empty list. It is a song edit: it joins the surrounding `project.edit` or `applyEdits` as one Undo step and gives a new `cells.version`. The same lane again changes nothing. The `applyEdits` and MCP operation `setParameterAutomation { deviceId, parameterId, points }` takes the volume points' shape (`atBeat` and/or `atSeconds`, `value`, `shape?`). It throws or rejects for an unknown device, a parameter the device does not have, a choice row (`enabled`, a filter's `mode`), a parameter a macro drives, a plug-in whose parameter table is still empty and an invalid point. `project.parameterAutomationTarget(deviceId, parameterId)` returns the track and the value range a lane would have, or the same error, without changing anything.
- **A lane follows its target.** Removing a slot, a WebCLAP device or a send (`setTrackRouting`, or removing the bus with `removeTrack`) removes that target's lanes in the same edit, and Undo restores them with it. `setTrackEffects` and `setTrackEffectPreset` also remove the lanes of a slot they give another effect and of a parameter the new slot no longer has (an equalizer with fewer bands). A table whose new range excludes a point of an existing lane is refused instead of clamping it: change or remove the lane first. `setTrackEffectPreset` refuses a macro that would drive a parameter that has a lane, as a lane on a macro's parameter is refused. `setDeviceParameter` keeps the lane. `rippleDelete` and an inserting `copyRange` move lane points exactly like the volume curve, and a lane is recorded per parameter, so Undo of one lane conflicts only with a later change to that lane.
- **Playing.** For each lane a running Workspace starts, stops, seeks and loops an `AutomationCurve` with the transport, like the volume curve; offline renders and `renderStems` build the same lanes. While a lane exists it wins over the stored value (the table value, `track.pan`, the send's `gain`), which is written again when the lane is removed. A pan, a send level and an effect parameter are **audio-rate**: the lane is scheduled on the parameter's `AudioParam`, sample-accurate. A **WebCLAP** parameter is a value event, not a signal, so the lane gives the plug-in timed values: one at each point, and along a linear segment one every 10 ms (`WEBCLAP_LANE_STEP_SECONDS`, a staircase finer than a control is heard to move; a stepped parameter is rounded to its grid and repeats nothing). Each value reaches the plug-in as a CLAP parameter event whose time is the sample of its moment inside the render quantum, so a live page and an offline render program the same events (`host.scheduleParam(id, value, when)` is the host call). While a plug-in lane plays, the plug-in's reported value is not copied into `host.params` or the table: they keep the stored value, which the plug-in takes again when the lane goes. A custom effect's lane needs the parameter to be a `SchedulableParam` (`param({ bind: audioParam })` or `schedulableParam`); on a plain `Param`, or a parameter the effect does not expose, the lane stays in the song, is not played, and `workspace.cells.warnings` gets one line such as `Track "Lead" insert "fuzz": effect "myapp.fuzz" has no schedulable parameter "drive" (it is not bound to an AudioParam); its automation lane is not played.` A lane on a slot that passes dry (no definition) or on a plug-in that is not loaded is kept and ignored. A `wet` lane plays whatever the slot's `enabled` says: it overrides the bypass until the lane is removed.
- **File.** `saveDawProject` keeps the lanes of every target in Audiorective's own project details beside the slots (by track, in project seconds), and `openDawProject` restores them once the sends and the plug-in tables are in; a file without lanes opens with none. Other DAWs do not play them.
- **Agents.** `read_project` lists a lane under `parameterAutomation` (a lane of more than 32 points as its `count` and ends), and `read_automation({ deviceId, parameterId, range? })` returns its rows in the shape `setParameterAutomation` takes, for an effect (`trackId:slotId`), a plug-in (its device ID) and a mixer (`trackId::mixer`). See [MCP](./mcp.md).

#### Keep a knob movement as automation

A knob that should leave automation behind is app code over three public pieces: `workspace.suspendAutomation({ deviceId, parameterId })` so the lane does not overrule the value you write, the direct setter (`project.setTrackVolume`, `setTrackPan`, `setTrackSendGain`, `setDeviceParameter`) so the move is heard at once, and `project.edit` to write the result into the lane as one Undo step.

`suspendAutomation` takes the same `deviceId` and `parameterId` as a lane, plus `{ deviceId: mixerDeviceId(trackId), parameterId: "volume" }` for a track's volume curve. While it is suspended that lane (or the volume curve) does not drive the parameter, so direct writes are heard; the lane stays in the song. It returns a function that resumes the lane, safe to call twice; two suspensions of one value hold it until both have resumed, and `workspace.dispose()` ends them all. It throws what `setParameterAutomation` would for an unknown device or parameter, a switch or a macro-driven parameter. Always resume (in a `finally`), or the lane stays silent.

The recipe: on pointer down suspend and start a list; on input write the value and push `{ time: workspace.position, value }` (project seconds); on pointer up merge the list into the lane and write it. Merging replaces the lane's points from the first to the last recorded time and keeps the rest, so a take over part of a lane leaves the remainder; points at one time collapse to the last.

```typescript
import type { AutomationPoint } from "@audiorective/core/automation";
import { mixerDeviceId } from "@audiorective/daw/project";

type Recorded = { time: number; value: number };

/** `existing` with `recorded` written over its span: points from the first to the last recorded time are replaced, the others stay. */
function mergeSpan(existing: readonly AutomationPoint[], recorded: readonly Recorded[]): AutomationPoint[] {
  const byTime = new Map<number, number>();
  for (const { time, value } of recorded) byTime.set(time, value); // points at one time collapse to the last
  const times = [...byTime.keys()].sort((a, b) => a - b);
  if (!times.length) return [...existing];
  const kept = existing.filter(({ time }) => time < times[0]! || time > times[times.length - 1]!);
  return [...kept, ...times.map((time) => ({ time, value: byTime.get(time)!, shape: "linear" as const }))].sort((a, b) => a.time - b.time);
}

/** A pan slider (-1 to 1) that is heard while it moves and kept as one Undo step when released. */
function keepPanGestures(slider: HTMLInputElement, trackId: string, author: string) {
  const deviceId = mixerDeviceId(trackId);
  let resume: (() => void) | undefined;
  let recorded: Recorded[] = [];
  slider.addEventListener("pointerdown", () => {
    recorded = [];
    resume = workspace.suspendAutomation({ deviceId, parameterId: "pan" });
  });
  slider.addEventListener("input", () => {
    project.setTrackPan(trackId, slider.valueAsNumber); // a direct write: heard at once, no Undo step
    recorded.push({ time: workspace.position, value: slider.valueAsNumber });
  });
  slider.addEventListener("pointerup", () => {
    try {
      const lane = project.tracks
        .find((item) => item.id === trackId)
        ?.parameterAutomation.find((item) => item.deviceId === deviceId && item.parameterId === "pan");
      if (recorded.length)
        project.edit("Keep pan gesture", () => project.setParameterAutomation(deviceId, "pan", mergeSpan(lane?.points ?? [], recorded)), { author });
    } finally {
      resume?.();
      resume = undefined;
    }
  });
}

/**
 * A track's volume curve multiplies the fader, so a kept movement is the fader's values relative to where it began, and the fader goes back there in the same edit.
 * `recorded` holds the values written with `project.setTrackVolume` while the volume curve was suspended; a fader that began at 0 cannot be kept.
 */
function keepVolumeGesture(trackId: string, recorded: readonly Recorded[], faderAtStart: number, author: string) {
  const track = project.tracks.find((item) => item.id === trackId)!;
  const relative = recorded.map(({ time, value }) => ({ time, value: value / faderAtStart }));
  project.edit(
    "Keep volume gesture",
    () => {
      project.setVolumeAutomation(trackId, mergeSpan(track.volumeAutomation, relative));
      project.setTrackVolume(trackId, faderAtStart);
    },
    { author },
  );
}
```

Other targets differ in the setter and the lane. An effect or plug-in parameter uses `project.setDeviceParameter(deviceId, parameterId, value)` (it returns the value the parameter took: push that one) and `setParameterAutomation(deviceId, parameterId, ...)`; a send uses `project.setTrackSendGain(trackId, busId, value)` with `parameterId: "send:" + busId`.

A track's **volume** needs one more step in the last function above, because its curve multiplies the fader: suspend `{ deviceId: mixerDeviceId(trackId), parameterId: "volume" }`, write with `project.setTrackVolume(trackId, value)`, and keep it as the movement relative to the fader's value at pointer down, then put the fader back, in the same edit:

`project.undo({ author })` picks the step out of a shared history by its author.

### Latency compensation

A WebCLAP device or an effect can delay its own signal (plug-in lookahead, a convolver, an effect that declares `latency`). The Workspace lines the tracks up so they still play together: each track's own latency is the sum of its WebCLAP hosts' `latency` and its effects's latency, bypassed or not, and every path that meets another (a track's output into a bus or the master, a send into a bus) is delayed by a `DelayNode` so it arrives with the slowest one. It follows buses, sends, added or removed devices and effects, and a plug-in that reports a new latency. Solo, mute and `outputEnabled` do not change it.

- **`workspace.cells.latency`** is how many samples the audible output lags the transport position (0 when nothing is latent). `position` and the transport are not shifted: an app that draws a playhead against the sound subtracts `cells.latency / context.sampleRate` seconds.
- **No cost without latency.** A track gets a delay on an edge only when that edge first needs more than 0 samples, so a project with no latent processing has the same graph and the same samples as before.
- **Offline renders stay on the timeline.** `renderMixRange`, `renderStems`, `renderSession` and `exportAudioFallbackTo` render `cells.latency` extra frames and drop them from the front, so frame 0 is the requested start and the length is the requested length. A render whose song reports more latency than the live Workspace did (a rebuild is still pending: call `sync()`) stops with `… frames of latency compensation but the workspace reported …`. The per-track stems of `exportAudioFallbackTo` and `trackMixerOutput` are pre-compensation taps, cut at the same frame as the mix.
- **Meters and taps** (`cells.levels`, `trackMixerOutput`, `trackEffectOutput`) read before the compensation delays, so a meter moves with the track's own sound, not with the aligned mix.
- **Limit.** One edge compensates up to 1 second. A track that would need more is clamped and adds one line to `cells.warnings`: `Track "…" needs … samples of latency compensation, more than the 1 second limit: its compensation is clamped to 1 second.` An offline render stops on that warning like any other.
- **Not compensated.** The live playhead and widgets, recording-take placement (`takePosition` keeps its own input-latency correction), per-clip alignment, and latency from outside the Workspace.

### Sidechains between tracks

An insert can take a second signal that steers it without passing through it: a `Ducker` (`sidechain`), a `Compressor` (its `external` switch makes the detector follow the key), a rack insert with a Sidechain In module, or a module effect's other audio input jacks. Feed one from another track with `project.setEffectSidechain(trackId, slotId, jack, source)`, where `source` is `{ trackId, tap }` or `null` to clear:

```ts fragment: duckerDefinition is the app's own EffectDefinition of a Ducker
const kick = project.addTrack("Kick", "audio");
const pad = project.addTrack("Pad", "midi");
project.setTrackEffects(pad.id, [duckerDefinition.slot({ id: "duck" })]); // an app-defined Ducker insert
project.edit("Duck the pad", () => project.setEffectSidechain(pad.id, "duck", "sidechain", { trackId: kick.id, tap: "pre-fader" }));
```

- **Saved on the slot, by input name.** The slot carries `sidechain: { sidechain: { trackId, tap } }` and nothing else, in the song's insert state. The key follows the track's ID, so a rename changes nothing about the sound; the entry also keeps the source's name as `label` (set with the source, refreshed by `setTrackName` in the same edit) so a view can say which track a deleted source was. `project.sidechainSources(trackId, slotId, jack)` lists the tracks an input can take (`available`) and the ones it cannot with the reason (`refused`); `project.trackSidechains(trackId)` lists a track's sidechains; the `setEffectSidechain` operation does the same for an agent.
- **Taps.** `"pre-fader"` is after the source's devices and inserts and before its volume (and volume automation), pan, mute and solo, so a muted or pulled-down kick still keys; `"post-fader"` is the strip's tap, after them, so it follows the fader and the mute. A tap before the source's inserts is not offered.
- **Compressor key.** A built-in compressor slot detects from its key while the slot names a `sidechain` source, and from its own audio otherwise; with a source that is gone the key is silence, so it does not compress. `Limiter` takes no key.
- **No loops.** The outputs, sends and sidechains of the tracks may not form a delay-free loop. `setEffectSidechain`, `setTrackRouting` and `setTrackEffects` refuse one and the message names the tracks in order, such as `"Pad" sends to "Bus", "Bus" keys "Pad"`; a later send cannot close a loop through an existing sidechain. `checkTrackLoops(tracks)` is the same check as a verdict (`{ ok: true }` or `{ ok: false, reason: "delay-free-loop", message, loop }`).
- **A deleted source.** Deleting the track leaves the entry: the input goes silent, `workspace.sidechainProblems()` lists it (`reason: "source-missing"`) and one warning with the code `sidechain.source-missing` is added; Undo of the delete brings the key back. An input the live insert does not have (`"input-missing"`) is reported the same way and connects nothing. `workspace.sidechainInputs(trackId, slotId)` lists the inputs a live insert has.
- **Latency.** The key lines up with the audio it steers and is never late. A key from a faster source than the audio at the insert (an insert before it that reports latency) is delayed to match. A key from a slower source (a kick track that reports latency) would arrive late, so the keyed track's audio is held back just enough before its inserts (a delay ahead of the chain, like the compensation delays: made only when needed), and the mix lags by that much like any latency; `cells.latency` includes it. Key delays and leads count against the 1 second limit of [Latency compensation](#latency-compensation).
- **Live edits.** Connecting or clearing a key fades it over 15 ms; the key never reaches an output, so no click comes from the edit itself. A change that makes a track newly need compensation (a source that gains latency) steps its delay like any compensation edit. Offline renders wire the keys the same way, and a render does not refuse a song whose sidechain has no source: it renders the silent key.

### Modulators on a track's effects

A track can hold modulators beside its inserts: modules of the Workspace's catalog (a synth `Lfo` or `Env`, or the Workspace's own `song-clock`) that move insert parameters. A parameter has three values: its **base** (the song's value, the knob, a macro or an automation lane), a **modulation range** (what its routes can sweep), and the **heard value** (the base plus what the routes add now, kept inside the parameter's range). A route never writes the base: it adds to the `AudioParam`'s sum on the audio thread, so automation and `setDeviceParameter` keep writing the base and Undo never has a modulated value to restore.

`track.modulation` is `{ patch, routes }`. `patch` is a rack `Patch` of the modulators and the cables between them (a `song-clock`'s `x1` into an `Lfo`'s `clock` jack, with the `Lfo` set to Sync, keeps it on the beat across a tempo change). `routes` are `{ from: "modulatorId.jack", to: "effectId.parameterId", depth }`: the parameter ID is the one `effectSlotParameters` lists (a rack insert's exposed parameter is `"fx.vcf1.cutoff"`, an EQ band `"eq.band0.gain"`), and `depth` (-4 to 4) is how far a signal of +1 moves the parameter as a share of half its range, so 0.25 on a cutoff from 20 to 20000 Hz sweeps +-2500 Hz; a negative depth inverts. A switch (`enabled`, a filter's `mode`) and a reverb's `decay` cannot be routed.

```ts fragment: Project verbs, each part of the surrounding project.edit (one Undo step)
const lfo = song.addTrackModulator(track.id, { type: "lfo", params: { rate: 4 } }); // "lfo1"
song.addTrackModulationRoute(track.id, { from: `${lfo}.sin`, to: "lp.frequency", depth: 0.25 });
song.setTrackModulationDepth(track.id, `${lfo}.sin`, "lp.frequency", 0.5); // a knob drag: no step outside project.edit
song.removeTrackModulationRoute(track.id, `${lfo}.sin`, "lp.frequency");
```

The Project holds no module catalog, so its verbs check structure only (the modulator exists, the effect parameter exists and can move). The Workspace checks the rest: `workspace.modulationRack(trackId)` is a hosted rack of the modulators whose verbs (`add("lfo")`, `connect`, `setParam`, `remove`) check against the catalog and refuse a delay-free loop between modulators with `check`, and hand each edit to the Project as one Undo step. `workspace.modulationProblems(trackId)` lists the routes it could not wire (a modulator type the catalog lacks, a jack that is not an output, an insert that passes dry). `workspace.effectModulation(trackId, slotId, parameterId)` reads `{ base, heard, low, high }` of a parameter, untracked and cheap: read it once per frame for a meter.

Adding or removing a modulator, a cable or a route while playing fades like a rack's cable (8 ms), and an offline render builds the same modulators on its own transport, so a render and the live sound agree. Routes follow their effects: removing an insert, or a rack insert's exposed parameter, removes its routes in the same edit. The song file keeps them under `modulation` in `audiorective/state.json` (state version 7). Another DAW does not play them.

### Effect macros

Each macro owns one normalized control and one or more built-in parameter targets. Set its mappings in a complete preset.

```typescript
const track = project.tracks[0]!;
project.setTrackEffectPreset(track.id, {
  effects: track.effects,
  macros: [
    {
      id: "tone",
      label: "Tone",
      value: 0.5,
      targets: [
        { slotId: "filter", parameter: "frequency", min: 200, max: 8000, scale: "exponential" },
        { slotId: "delay", parameter: "feedback", min: 0.05, max: 0.65 },
      ],
    },
  ],
});
await workspace.flush();
workspace.trackMacroValue(track.id, "tone")!.value; // bind a knob here
project.setTrackMacroValue(track.id, "tone", 0.7);
```

Writing a macro moves the native macro timeline and every mapped target together, and its value is what the Project keeps. The control stays valid across `setTrackEffects`. For audio-clock automation, pass `workspace.trackMacroAutomation(trackId, macroId)` to [AutomationBinding](./automation.md). Linear or hold segments in the normalized curve produce native ramps or steps on the mapped parameters. Exponential targets require positive endpoints. Stop a running binding before taking manual control so subsequent curve edits do not reprogram the target.

Only one macro can own a given slot parameter. Use `effectMacroRange(slot, parameter)` (from `@audiorective/daw/project`) for ranges. A custom or rack slot's own parameter (the `id` of a row of its table, such as `"amp.gain"`) is a target too, with the range of its row, when the effect has a schedulable param of that ID. Supported targets of the built-in kinds are mix (`wet`) on every insert, Filter `frequency` and `q`, Delay `delayTime` and `feedback`, Compressor `threshold`, `ratio`, `knee`, `attack` and `release`, Limiter `threshold` and `release`, and Reverb `preDelay` (its `decay` is not audio-rate and has no macro range). Removing a slot drops its mappings. Bypassing a slot keeps its macro phase and makes that insert dry.

A preset carries version 1, the ordered slots, mappings and current macro positions. Authored curves belong to their caller. A successful recall resets the recalled positions and cancels their old schedules. Existing controls retain identity when their IDs and labels match.

### MIDI controller lanes

A MIDI track can carry controller movement of its own, beside its clips: `track.controllerLanes` is a list of `ControllerLane`, one per `(expression, channel, controller)`, and it plays in Arrangement (a Session clip sends its own clip events, not the track's lanes). Use a lane for what changes over the song (a sustain pedal, a mod wheel, pitch bend, channel pressure) and clip `events` for what belongs to one clip.

```typescript
const track = project.addTrack("Piano", "midi");
project.setControllerLane(track.id, {
  expression: "channelController", // or "pitchBend", "channelPressure", "polyPressure", "programChange"
  channel: 0, // 0 to 15
  controller: 64, // the controller number; the key for polyPressure; 0 otherwise
  points: [
    { time: 0, value: 0, shape: "hold" }, // beats from the start of the song
    { time: 4, value: 127, shape: "hold" }, // pedal down at beat 4
    { time: 8, value: 0, shape: "hold" },
  ],
});
```

- **Units.** `time` is in project beats (0 or more). `value` is an integer in the controller's own range: 0 to 127 for a controller number, channel pressure, poly pressure and program number, and 0 to 16383 for `pitchBend` (centre 8192). `shape` is how the value goes on to the next point: `"linear"` moves toward it, `"hold"` keeps this value until it. Two points at one time are a step (every one is sent, in order); a program-change lane always steps. A controller number from 120 up (channel-mode messages) is not a lane.
- **`setControllerLane(trackId, lane)`** replaces one lane; an empty `points` removes it. It is an undoable edit like `setVolumeAutomation`, part of the Project version, and `applyEdits` has the same operation (`setControllerLane`, positions as `atBeat` or `atSeconds`). `read_project` lists each lane and `read_automation` returns one in the rows the operation takes ([MCP](./mcp.md)). `rippleDelete` and an inserting `copyRange` move lanes with the song.
- **Playback.** A running Workspace sends each lane to the track's first device or `instruments` sampler as MIDI messages: a message at every point, and along a linear segment one at each 1/32 beat (15.6 ms at 120 BPM) where the rounded value differs from the last one sent, so a ramp of 127 steps over four beats is at most 127 messages. A hold segment sends nothing between its points. A run that **begins** (a start, a seek, a loop wrap, the arrangement switched back on, a loop edit) **chases the position**: for each device it works out the state the beat needs from every source (the clips' events before it within each clip's window and loop, with the values before the window carried to its start, the track lanes (a lane's value in force at that beat, or, before its first point, the controller's **rest value**), program changes and bank select (CC0, CC32)), and sends the controllers that differ from what the device was last sent: the value the position needs for every controller something set, and the rest value for a performance controller playback had moved that nothing at the position drives. A controller the device already holds at that value is not sent again, so a pedal held on both sides of a seek does not dip (a sampler lifts its pedal on all-notes-off, so it is pressed again, never lifted). The messages go before the segment's own at that time, a bank select before its program change, and live, `renderMixRange`, `renderStems` and `exportAudioFallbackTo` send the same list for the same start position (a fresh device gets every needed value), so a seek to bar 9 sounds the volume and pan the song set at bar 1, as the offline render does. **Only a curated list of performance controllers rests** (`controllerRestValue`): 8192 for pitch bend, 0 for pressure, 100 for volume (7), 64 for pan (10), balance (8) and the sound controllers 71 to 74, 127 for expression (11), 0 for modulation (1), breath (2), foot (4) and the pedals 64 to 69; nothing for a program lane. Bank select (0, 32), data entry (6, 38), data increment and decrement (96, 97), NRPN and RPN selectors (98 to 101) and every other controller are never reset and are chased by their own value only, so a stop does not turn a file's pitch-bend range of 12 semitones into 0. **Stop and pause** put back every performance controller playback moved off rest, from lanes and from clip events alike: the pedal up, pitch bend at centre, pressure and the others at their rest value; a **seek** does not reset first, because the run it starts chases the new position (a program change has no rest and stays). **At one time** a track's messages play in this order: note-offs, program changes, controllers and pitch bend, note-ons. `renderMixRange`, `renderStems` and `exportAudioFallbackTo` send the same messages as the live transport. An edit to a lane while playing refills the look-ahead from the new lane; a value already sent stays until the next message.
- **Lane over clip.** A track lane replaces the clips' own events for the same `(expression, channel, controller)` in Arrangement playback, offline renders and `exportMidiFile` (the rule a DAW applies to an automation lane over clip content): while the lane exists, those clip events are not played or exported. Clip events for a controller with no lane play as before. While a Session clip holds the track, the track's lanes and the Arrangement clips' events do not reach the device; the Session clip sends its own controllers, and a pedal or bend the Arrangement had moved is put back at rest when playback stops or pauses.
- **Reading lanes.** `read_project` and `read_automation` show `controller` only for `channelController` (the controller number) and `polyPressure` (the key); for the other expressions it is left out, as `setControllerLane` takes none there, so the rows read can be sent back unchanged. Undo of a lane edit is recorded per lane: a later change to another lane of the track does not block it, a later change to the same lane does (`conflict`). `rippleDelete` and an inserting `copyRange` keep each ramp's values outside the range.
- **MIDI file.** `exportMidiFile` writes the sampled messages into the track, merged with the clip events by beat, the lane's messages first at one beat. `importMidiFile` keeps controllers as clip events.
- **`.dawproject`.** A lane is a `Points` with `unit="normalized"` beside the track's `Clips`, in beats, the form Bitwig Studio writes; values are `value / 127` (or `/ 16383` for pitch bend) and read back with `round(normalized × max)`, exact for every integer. A point's `interpolation` in the file says how the value arrives there from the previous point, so the codec shifts the model's `shape` by one point. Clip events are written inside the MIDI clip as `RealPoint` with `unit="normalized"` and `interpolation="hold"`. See [DAWproject support](./dawproject-support.md).

### Generated tracks

A MIDI track can make its notes while the song plays instead of holding them in clips: its `generator` names an app-defined **generator**, the Workspace asks it for the notes of each beat as the Arrangement reaches it, and plays them on the track's instrument (an `instruments` sampler or a WebCLAP plug-in) beside the track's clips. The same notes are heard live, in every offline render and after a save and reopen, because they come from one pure function of the song's beats, never from the transport.

A generator is a `defineGenerator({ id, name, parameters, generate })` from `@audiorective/daw/project` (no DOM needed). `parameters` lists the numeric parameters the track carries (`{ id, name, min, max, default, step?, unit? }`, as for [custom effects](#custom-effects)); `generate(request)` returns the notes that start in one window. `definition.settings({ seed?, values? })` builds the track's settings, and `project.setTrackGenerator(trackId, settings | null)` puts them on a MIDI track, as one Undo step and a new version like any song edit.

```typescript
import { Project, defineGenerator, generatorDeviceId } from "@audiorective/daw/project";
import { Workspace, renderMixRange } from "@audiorective/daw/runtime";

/** A seeded melody that follows the chords of the other tracks: on each beat it rests or plays a random tone of the chord sounding then. */
const melody = defineGenerator({
  id: "myapp.melody",
  name: "Melody",
  parameters: [
    { id: "density", name: "Density", min: 0, max: 1, default: 0.7 },
    { id: "octave", name: "Octave", min: -1, max: 2, default: 1, step: 1 },
  ],
  generate: ({ fromBeat, values, random, song }) => {
    if (random(`rest:${fromBeat}`) >= values.density) return [];
    const chord = song.notes.filter((note) => note.start <= fromBeat && note.start + note.duration > fromBeat);
    if (!chord.length) return [];
    const tone = chord[Math.floor(random(`tone:${fromBeat}`) * chord.length)];
    return [
      {
        pitch: Math.min(127, (tone.pitch % 12) + 12 * (5 + values.octave)),
        velocity: 0.6 + 0.3 * random(`velocity:${fromBeat}`),
        start: fromBeat, // from fromBeat up to but not including toBeat
        duration: 0.75,
      },
    ];
  },
});

const song = new Project({ bpm: 120 });
const chords = song.addTrack("Chords", "midi");
song.addMidiClip(
  chords.id,
  {
    duration: 8,
    notes: [
      { pitch: 60, velocity: 0.5, start: 0, duration: 4 },
      { pitch: 64, velocity: 0.5, start: 0, duration: 4 },
      { pitch: 67, velocity: 0.5, start: 0, duration: 4 },
      { pitch: 57, velocity: 0.5, start: 4, duration: 4 },
      { pitch: 60, velocity: 0.5, start: 4, duration: 4 },
      { pitch: 64, velocity: 0.5, start: 4, duration: 4 },
    ],
  },
  0,
);
const lead = song.addTrack("Lead", "midi");
song.edit("Add melody", () => song.setTrackGenerator(lead.id, melody.settings({ seed: 42, values: { density: 0.8 } })));
// The lead's density follows a curve over the song, sampled at the start of each beat.
song.setParameterAutomation(generatorDeviceId(lead.id), "density", [
  { time: 0, value: 0.3, shape: "linear" },
  { time: 8, value: 1, shape: "hold" },
]);

const instruments = { [chords.id]: { sound: "C4" as const }, [lead.id]: { sound: "C4" as const } };
const live = await Workspace.create(new AudioContext(), song, { generators: [melody], instruments });
await live.play(); // the lead plays its generated notes with the chords
const heard = await renderMixRange(live, { expectedVersion: song.cells.version.value, range: { startBeat: 0, endBeat: 8 } });
song.setDeviceParameter(generatorDeviceId(lead.id), "octave", 2); // a direct write: no Undo step, heard from the next beat
const first = live.generatedNotes(lead.id, { startBeat: 0, endBeat: 8 }); // the notes the lead plays in the first eight beats; the Freeze recipe below writes them into a clip
```

- **Windows.** The Workspace asks `generate` for whole beats of the Arrangement: `{ fromBeat: k, toBeat: k + 1 }` for each whole `k`, in **arrangement beats**. The transport never reaches the generator: a loop wrap asks again for the loop's beats, a seek asks for the beats of its new position, and a tick that spans two beats asks for both. A window is asked once and kept until playback jumps (a start or a seek), so the same window gives the same notes however many ticks or loop passes reach it.
- **The request.** `fromBeat`, `toBeat`, `seed`, `values` (each parameter's value by ID at `fromBeat`), `random(key)` and `song`. `values` is the stored value, or the parameter's automation lane sampled at the start of the window (a stepped parameter snapped to its step; a lane suspended with `workspace.suspendAutomation` steps aside). `song` is read-only: `trackId`, the `tempoMap` (and `bpmAt(beat)`) and `notes`, the notes of the Arrangement MIDI clips of the song's other tracks that sound at any time in the window (`{ trackId, pitch, velocity, start, duration }` in project beats, whole notes, sorted by start then pitch; a track with a generator of its own, the track's own clips and the Session grid add nothing).
- **Notes.** `{ pitch, velocity, start, duration }`: an integer `pitch` 0-127, a `velocity` above 0 up to 1, a `start` from `fromBeat` up to but not including `toBeat` in project beats, and a `duration` above 0 up to 16 beats. A note that breaks a rule is dropped with one warning in `workspace.cells.warnings` (`workspace.generatedNotes` throws instead). A `generate` that throws plays nothing for that window and warns once. Note-offs, stops, seeks and loop ends follow the MIDI clip rules: a note ends at its own end, a loop region's end ends a note still held there, and a stop or seek releases every held note.
- **Determinism.** `generate` must return the same notes for the same request, so the live song, every offline render and a reopened file agree. Take randomness only from `request.random(key)` (`hash01(seed, key)` from `@audiorective/core`: a repeatable number from 0 up to but not including 1; put the beat in the key for a value that differs per beat), and read nothing that can differ between runs: no `Math.random`, `Date.now`, `performance.now`, counters or state kept between calls, and no reading of the Project other than through `request.song`. Two windows are asked independently and in any order.
- **Parameters.** A parameter is set with `project.setDeviceParameter(generatorDeviceId(trackId), id, value)` (direct writes make no Undo step or version; inside `project.edit` they join its step) and automated with `project.setParameterAutomation(generatorDeviceId(trackId), id, points)`; `workspace.deviceParameters(generatorDeviceId(trackId))` lists the rows with `kind: "generator"`, and a knob movement becomes a lane with the recipe under [Keep a knob movement as automation](#keep-a-knob-movement-as-automation). A lane follows its generator: replacing it with another definition or removing it removes the lanes. A change while the song plays is heard from the next beat: notes already started keep their note-off, and the windows after the playhead are asked again. Replacing or removing the generator releases its held notes at once.
- **Renders and files.** `WorkspaceOptions.generators` is passed on to every offline render (`deviceOptions`), so `renderMixRange`, `renderStems`, `renderSession` and `exportAudioFallbackTo` ask the same windows, and an offline render stops with the warnings when a track's generator has no definition. `renderSession` plays Session scenes, not the Arrangement, so it leaves generators out. `saveDawProject` stores each track's `generator`, `seed` and parameter table in Audiorective's private state (a file without generators opens unchanged) and the lanes with the other parameter lanes; the definition is code in the app, so pass `generators` again when you open a file. Other DAWs hear no generated notes: freeze the generator first.
- **A missing definition.** A track whose `generator` ID is not in `WorkspaceOptions.generators` plays its clips only, and `workspace.cells.warnings` gets one line such as `Track "Lead" generator "myapp.melody" is not in the Workspace's generators; the track plays its clips only.` The settings stay in the song.
- **Freeze.** `workspace.generatedNotes(trackId, { startBeat, endBeat })` returns the notes the track's generator plays in the range: the same notes, from the same windows, as live play and renders (the parameter lanes and song as they are now), `{ pitch, velocity, start, duration }` in project beats for each note that starts in the range, a note that rings past `endBeat` uncut. It writes nothing and throws what playback would report and drop (a `generate` that throws or breaks the note rules), and for an invalid range, a track without a generator and a definition the Workspace lacks. The recipe below writes them into a clip as one Undo step; Undo puts the generator back and removes the clip. It is an app function, not an `applyEdits` operation: `setTrackGenerator` with `null` is the operation that only removes a generator, and the recipe checks for an overlapping clip itself, because `addMidiClip` accepts one.
- **Agents.** `read_project` lists each generated track under `generators` (`trackId`, `deviceId`, `generator`, `seed` and the parameter rows); `setTrackGenerator`, `setDeviceParameter` and `setParameterAutomation` on `trackId::generator` change it ([MCP](./mcp.md)).
- **Limits.** The Session view does not use generators (a Session clip plays its own notes, and a track playing a Session clip is not given generated notes). A note lasts at most 16 beats, and a generator makes notes, not controllers or pitch bend. `song` shows clips of the Arrangement only, as they are now: a chord edited while the song plays reaches the windows after the playhead.

#### Freeze a generator into a clip

```typescript
import type { BeatRange } from "@audiorective/daw/project";

/** Writes what `trackId`'s generator plays in `range` into a MIDI clip and removes the generator, as one Undo step; the track sounds the same afterwards. */
function freezeGenerator(trackId: string, range: BeatRange, author: string) {
  const length = range.endBeat - range.startBeat;
  const track = project.tracks.find((item) => item.id === trackId);
  const hindering = track?.clips.find((clip) => clip.time < range.endBeat && clip.time + clip.duration > range.startBeat);
  if (hindering) throw new RangeError(`Freeze needs a range that overlaps no clip of the track; clip "${hindering.id}" is in it.`);
  const notes = workspace.generatedNotes(trackId, range).map((note) => {
    const start = note.start - range.startBeat; // clip notes count from the clip's start
    return { ...note, start, duration: Math.min(note.duration, length - start) }; // a note that would ring past the range is cut there
  });
  return project.edit(
    "Freeze generator",
    () => {
      const clip = project.addMidiClip(trackId, { notes, duration: length }, range.startBeat);
      project.setTrackGenerator(trackId, null);
      return clip;
    },
    { author },
  );
}
```

The recipe refuses a range that overlaps a clip of the track, and `generatedNotes` throws before anything is written, so a failing generator leaves the song as it was.

## Exchange with other DAWs

Four functions move material in and out as plain files. None reads a `File` itself or starts a download: pass bytes (`new Uint8Array(await file.arrayBuffer())`) and hand the result to your own save code.

### MIDI files

`importMidiFile(project, bytes, { tempo? })` (pure, `@audiorective/daw/project`) adds the tracks of a Standard MIDI File (format 0 or 1, PPQ division) to the Project as **one undoable edit**, labelled `Import MIDI file`. Each file track with notes or controller moves becomes a MIDI track named from its track-name meta event (`Track N` without one), holding one clip at beat 0 that ends on the first bar line at or after the track's content. The tempo-only conductor track becomes no track. It returns `{ tracks, tempoMapUsed, warnings }`.

- **Channels** stay on the notes (`note.channel`, 0-15; GM drums are channel index 9). A track that mixes channels stays one track and gets a warning.
- **Controllers** (sustain pedal, mod wheel), pitch bend, program changes and pressure go into the clip as events with their raw bytes and play back with the clip.
- **Tempo and meter.** `tempo: "file"` (default) replaces the song's tempo changes and time signatures with the file's; ticks convert to beats exactly (a beat is a quarter note at any PPQ), and what the file leaves out defaults to the MIDI defaults (120 BPM, 4/4). `tempo: "song"` keeps the song's maps and places the notes at the same beats, so they play at the song's tempo. A file with neither tempo nor signature events leaves the song's. `tempoMapUsed` says which one applies: `"file"` or `"song"`.
- **Not imported:** sysex, text and lyric meta events, key signatures, SMPTE time division and format 2 (these throw or are skipped). A file that is not an SMF throws `Invalid MIDI file.`

`exportMidiFile(project, { ppq?, runningStatus? })` (pure) returns a format 1 SMF as `Uint8Array`: the first track holds the title, tempo changes and time signatures, then one track per **MIDI track** (audio and bus tracks are not exported) with its **timeline** clips played out as the Workspace plays them: windows, loops and linked clips are expanded, notes cut at clip edges, channels, pedal, controllers, pitch bend and program changes kept, and the track's [controller lanes](#midi-controller-lanes) sampled in as playback sends them. PPQ is 960 by default (an integer 1-32767); beats round to ticks, and a note that would round to zero length is one tick long. Session slot clips, volume, pan, mute and devices are not exported, and the file always carries the **song's** tempo and meter map. The low-level pieces are `parseMidi` (now with per-track data) and `writeMidi` in [MIDI](./midi.md#midi-files).

```typescript
import { exportMidiFile, importMidiFile } from "@audiorective/daw/project";

const { tracks, tempoMapUsed, warnings } = importMidiFile(project, new Uint8Array(await file.arrayBuffer()));
// project.undo() removes the tracks and restores the tempo map in one step.
const blob = new Blob([exportMidiFile(project)], { type: "audio/midi" });
```

### Audio files in

`await importAudioFiles(workspace, files, { atBeat? })` (`@audiorective/daw/runtime`) takes `Blob`, `File` or `{ name, bytes }` entries and returns `{ tracks, sampleRate }`. Each file becomes one audio track and one clip, named after the file without its extension, all at `atBeat` (default 0), as **one undoable edit** (`Import audio files`). WAV files are read directly (8/16/24/32-bit integer, 32/64-bit float, any channel count); other formats go through the browser's decoder, which resamples to the Workspace's rate itself. Every file is then resampled to the Workspace's sample rate with core's `resamplePCM`, frame 0 to frame 0: leading silence is kept, files that start together stay together, and a 44.1 kHz and a 48 kHz file of the same length end up with the same number of frames, so a click at one second is the same sample in both and nothing drifts over a long song. `resamplePCM` is a deterministic Kaiser-windowed sinc (about -90 dB aliasing, no linear-interpolation loss of high frequencies), so a 4-minute stereo file takes a couple of seconds on the main thread; open the Workspace at the file's rate to skip resampling.

Adding tracks makes the Workspace report `cells.needsSync`; run `await workspace.sync()` before playing, as for any track change.

### Stems out

`await renderStems(workspace, { range?, tailSeconds?, includeMix?, includeMaster?, expectedVersion?, signal?, onProgress? })` renders every audio and MIDI track to PCM of its own and the full mix, offline, without touching playback or the song:

```typescript
import { encodeWav } from "@audiorective/core";
import { renderStems } from "@audiorective/daw/runtime";

declare function save(name: string, blob: Blob): void; // your download helper
const result = await renderStems(workspace, { tailSeconds: 3 });
if (result.status === "rendered") for (const { name, audio } of result.stems) save(`${name}.wav`, encodeWav(audio, { bitDepth: 24 })); // result.mix, result.sampleRate, result.durationSeconds
```

`includeMaster: false` (default `true`) returns every stem and the mix before the master volume, as exported stems are taken, so a stem or the mix can be placed back on a track without the master applying twice.

Every stem carries `loudness` and the result carries `mixLoudness` (absent without the mix): `{ integratedLUFS, truePeakDbTP, samplePeakDbFS }` of that stem's or the mix's PCM, as the [loudness measurement](./analysis.md#loudness) defines them (`null` where a level does not exist: a silent stem, or under 0.4 seconds for loudness). `renderSession` returns `peakDbFS` and `loudnessLUFS` as before.

All stems and the mix start at the same frame and have the same length: `range` (default from 0 to the end of the last clip) plus `tailSeconds` (default 2) for reverbs and delays. A stem is **the track alone through its own chain**: clips, volume and volume automation, pan, inserts, devices and instruments, then on through the bus it outputs to (so a submix bus's processing and the master volume are in it). **Sends are not in a stem**: send returns (effect buses) exist only in `mix`, which is rendered as heard, with mute, solo, sends and buses. Bus tracks have no stem. A muted track, or a MIDI track with no device and no `instruments` entry, has a silent stem of the same length (it is listed, so the file set is complete); `result.warnings` holds one sentence for each (`result.warningEntries` the same list with codes `stem.muted` and `stem.no-instrument`), for example `Track "Keys" has no instrument or plug-in, so its stem is silent.`, followed by one for each custom insert that passed dry in the render, so report them to the person. Solo is ignored for stems. Because buses and sends are shared, the stems add up to the mix only when no send, effect bus or non-linear master or bus processing is involved. `expectedVersion` returns `{ status: "conflict" }` for a moved project.

`onProgress(fraction)` reports the whole call from 0 to 1 across every stem and the mix, as `exportAudioFallbackTo`'s does: at most about once per percent, never backward, and `1` once, after the last render. A cancelled or failed render never sends 1. A muted track is not rendered, so it adds no time. `signal` cancels the render between steps with an `AbortError` (a 3-minute song with several tracks takes minutes, so pass both to a progress bar with a Cancel button).

### What is kept and what is lost

| Path          | Kept                                                                                                                                                             | Lost                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| MIDI file in  | Track names, notes, channels, velocity, controllers, pedal, pitch bend, program, tempo changes, time signatures                                                  | Sysex, lyrics and text, key signatures, SMPTE time, format 2 |
| MIDI file out | Track names, notes, channels, controllers, controller lanes, pitch bend, program, the song's tempo and meter map, clip windows, loops and linked clips as played | Audio, Session clips, mixer settings, devices, clip names    |
| Audio in      | Sample-aligned PCM, leading silence, channel count                                                                                                               | Original sample rate (resampled), file metadata              |
| Stems out     | Per-track audio with its own chain, equal start and length                                                                                                       | Send returns (mix only), bus stems                           |

## File contents and fidelity

The ZIP contains standard `project.xml` (Arrangement, and `Scenes` when the song has scenes), `metadata.xml`, `audio/*.wav`, `audiorective/sampler/<track>/<zone>.wav` for the samples of [saved samplers](#sampler-saved-in-the-song) and, for WebCLAP devices, `plugins/*.bin`. Standard XML holds track/channel structure, `ClapPlugin` identity and `State` references, clip positions, notes, controller points, initial tempo and optional beat-based step-tempo automation, time signature, volume automation, arrangement markers, and channel mute/pan/solo. `audiorective/host.json` maps a CLAP device to a WebCLAP bundle URL; this is an Audiorective locator, not a portable DAWProject property. `audiorective/state.json` holds note IDs, the next generated project ID and the original ordered MIDI messages. Its fingerprint covers the clip's unit and standard note/control content; the MIDI details of a version 1 or 2 sidecar never attach to a clip, so such a file opens from standard XML with a warning (its audio details still apply). Its `version` is also the format marker for a point's `interpolation`: below 4 it is the model's `shape` (how the value leaves the point, written by earlier builds for volume automation and clip gain), and from 4, like in a file with no sidecar or from another application, it is how the value arrives at the point (Bitwig Studio's meaning); a file of an earlier version whose `Application` is Audiorective is converted when opened, and a save always writes version 5, which keeps each track's effect macros under `effectMacros` (a sidecar that holds them under `rackMacros` is still read). If another application changes that content or removes the private entry, `openDawProject` rebuilds from standard XML and returns a warning. Audio sidecar data follows the XML audio ID and asset path, so reordering clips keeps gain and ID attached to the original audio.

For plug-in round trips, use `saveWorkspace(workspace)` to capture the live patch. The portable part of DAWProject is the CLAP ID and state bytes; `audiorective/host.json` is the private lookup needed to find browser `module.wasm`. Another DAW needs its own matching CLAP binary, and may drop the private bundle locator when saving.

Call `portabilityReport(workspace.project, workspace.cells.warnings.value)` (from `@audiorective/daw/dawproject`; a pure function of `Project`, so it also runs in Node with `portabilityReport(project)`) before sharing. It lists content represented in standard DAWproject fields, required CLAP IDs and limitations; it does not claim that a particular DAW has passed import testing. For an audible companion, call `await exportAudioFallbackTo(workspace, writableStream, { tailSeconds: 1, signal, onProgress })` (from `@audiorective/daw/runtime`). It renders a separate runtime offline from project time zero, writing a ZIP with `mix.wav`, per-track post-mixer `tracks/<id>.wav` and `manifest.json`. The render runs on an `OfflineAudioContext` in steps of the transport's tick interval; between steps it waits for file-backed media chunks and device messages and for the OPFS writer to catch up, so main-thread work, a slow media read or the live context's state cannot drop or delay frames, and the same project exports the same samples. It can finish faster or slower than the project's length. The mix includes hosted WebCLAP instruments and effects; the source project and its playback keep running. Captured PCM is temporarily stored in browser OPFS and removed after export; the offline context itself holds one channel of the whole render (about 11.5 MB per minute at 48 kHz). The export rejects unresolved devices (including a custom effect with no definition: a backup that quietly lacks an effect is not a backup), missing frames, cancellation, an offline render the browser cannot allocate and storage failures instead of delivering a knowingly incomplete backup. A project with more than 15 tracks exports the full mix without stems because one recorder supports at most 32 packed channels. The demo offers **分享說明** and **匯出音訊** next to **儲存工程**. This ZIP is a companion audio delivery, not a second DAWproject or an editable plug-in replacement.

`Project.snapshot()` supplies the export runtime with independent MIDI and in-memory PCM clip data plus copied device state. File-backed `AudioMedia` stays borrowed; retain it until the export settles.

`openDawProject` and `openDawProjectBlob` open files this package wrote and files other applications wrote. The model carries regular tracks, submix and effects buses, post-fader sends, second-based audio and beats- or seconds-based MIDI clips (seconds convert to beats on open) with windows, loops and fades, linked MIDI clips, CLAP devices, Audiorective Filter, Delay and EQ inserts, controller points, track volume automation, arrangement markers in seconds, Session scenes and slots, channel mute/pan/solo, master volume, fixed or step tempo, time signature, and WAV audio in 8, 16, 24 and 32-bit integer or 32 and 64-bit float. The MIDI writer accepts note on/off, control change, pitch bend, program change, channel pressure and polyphonic key pressure; other messages fail on save.

Everything else in a file is kept, not rejected. When the file comes from another application, or holds content the model has no field for (a folder track, a Vst3 plug-in, tempo ramps, automation lanes, warped audio, a disabled clip, `color` on anything but a track, `comment`, other `MetaData` fields), `openDawProject` returns a warning that names each kind (`Kept in the file unchanged, not played or edited: ...`) and the next save writes **only what the project changed since it was opened** into the file's own XML: a moved clip changes that clip's `time` and nothing else, and the other tracks, scenes, plug-in presets, IDs and the other application's name come back as they were. A save with no edit leaves `project.xml` the same tree (the same elements, attributes and order), every other archive entry byte for byte, and adds one `audiorective/` sidecar entry; `metadata.xml` is written again with the same content. A change the file cannot take (tempo steps in a file whose tempo ramps, beat-based markers, a Session clip into a slot that holds a clip the model does not carry) is refused on save with an error that names the cause. What is kept and not played is silent in Audiorective: a Vst3 effect, a pre-fader send or a stretched clip is not heard. The full element-by-element table, with what each row was verified by, is [DAWproject support](/docs/dawproject-support/). Bitwig Studio 6.1.7 opens the files this package writes, and this package reads a file edited in Bitwig and exported back (moved clip, changed note, mute, volume, and every tempo, meter, marker, scene, loop, window, gain, fade and trim value equal); Bitwig does not keep this package's `audiorective/` sidecar folder, so extension data and device state stored there do not survive a trip through Bitwig. Cubase and Studio One files were read, not opened in the application.

**Audio clips in Bitwig's form.** Bitwig writes every audio clip as an outer `Clip` (place, length, name, fades; `playStart` in beats) around a `Clips` with one inner `Clip` that holds the `Audio` directly, in a `Lanes` with a gain `Points`, or in a `Warps`. The reader takes such a clip as an ordinary audio clip when the audio runs at its original speed: the inner clip's `playStart` and `playStop` are the part of the file in seconds, the outer clip's `time` and `duration` (beats are converted through the tempo map, so a clip across a tempo change keeps its seconds) and its fades are the clip's, and a flat gain curve is the clip gain. With `Warps` the points must be the identity: at the clip's start and end and at every tempo change inside it, audio seconds advance exactly as timeline seconds do, within 1.5 frames of the recording (the slack covers Bitwig's float32 beat values: a 4 s clip at 100 BPM is written as 6.6666669845581055 beats; a real stretch of a few thousandths of a percent is outside it). A loop as long as the clip is no loop. A stretched clip (`Warps` that play the audio faster or slower than the tempo map) is read as a clip with `stretch` (see [Stretched audio from another DAW](#stretched-audio-from-another-daw)): ratio, anchors, the window of the original file, a varispeed placeholder until the Workspace's `stretch` engine renders it, and `Warps` rewritten from the time map on an edit (an unchanged clip keeps its XML). An audio window that is not as long as the clip and has no warp markers is not read, and neither are warp markers that run backwards or do not cover the clip. A moving gain curve of an unstretched clip whose audio starts at the file's start is read into the clip's `gainAutomation` and played; one inside a trimmed or stretched nested clip, a loop that repeats, several nested clips or a nested clip that does not cover the outer one is kept the same way, with its reason. An edit to a clip read this way is written into the same nested form (position and length on the outer and inner clip, the file window, fades, gain, name), and only the values that changed are written; a clip removed, duplicated or split follows the nested form of the file's other clips; a clip whose edit the form cannot say (a loop, a moving gain, other audio) is written in Audiorective's own form instead.

**Studio One.** A PreSonus Studio One 7.0.2 file opens: `<Project version="0.1">` (the label the DAWproject reference library used before 1.0) is read as 1.0 with a warning, the HTML entities of a short fixed table in `metadata.xml` (`&copy;` and the like) are read as their characters (any other entity is an error that names `metadata.xml`), a `Note` without `channel` plays on channel 0 with a warning, and what the model cannot hold stays in the file with a reason: a clip with a note before the start of its content (a negative `time`), volume automation with two points at one time (a step), a clip without `duration`. `pnpm --filter @audiorective/daw probe:studio-one` downloads the public file, checks its hash and prints what it reads.

Every `project.xml` and `metadata.xml` this package writes is validated against the official `Project.xsd` and `MetaData.xsd` in the test suite (the `xmllint-wasm` dev dependency). A public Cubase 14 export ([Steinberg forum](https://forums.steinberg.net/t/import-and-export-of-media-projects-and-dawprojects/1010846), inner `test.dawproject` SHA-256 `b45bdefe6101b58db1aad86757801d816350c9b6c0eb7b9ff5a9f55edea25708`) opens, takes a new clip and writes back its folder track, standalone master channel, EQ devices and presets: after building the daw package, `pnpm --filter @audiorective/daw probe:cubase` downloads the file, verifies its hash and repeats the check; pass a previously downloaded inner `.dawproject` to run offline. The same holds for `probe:studio-one` (a Studio One 7.0.2 export, SHA-256 `d8828597df45c590faa1c73dbfc02cf2aaffc43b924044e73c6a42e0e58675de`; pass the downloaded file to run offline).

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/daw`

```text
includes: ./dawproject, ./project, ./runtime, ./selection
values: openWorkspace, saveWorkspace, saveWorkspaceTo
types: SaveWorkspaceOptions
```

### `@audiorective/daw/project`

```text
values: AudioMedia, AudioMediaWriter, ClipTimeMap, DEFAULT_PATCH_VOICES, GENERATOR_MAX_NOTE_BEATS,
  GENERATOR_WINDOW_BEATS, MAX_PATCH_VOICES, MAX_ROUTE_DEPTH, MeterMap, MidiClip, Project, ProjectSession,
  SIDECHAIN_TAPS, TempoMap, audioClipTimeMap, checkTrackLoops, clipGainAt, controllerExpressions, controllerMax,
  controllerRestValue, controllerSampleBeats, defineEffect, defineExtension, defineGenerator, defineOperation,
  effectDeviceId, effectMacroRange, exportMidiFile, generatorDeviceId, importMidiFile, mixerDeviceId, noModulation,
  normalizeClipEnvelope, patchDeviceId, rackSlot, sessionFor, splitEffectDeviceId, splitGeneratorDeviceId,
  splitMixerDeviceId, splitPatchDeviceId, splitRouteTarget, tuningFrequency, unityClipEnvelope
types: AddMidiClipEdit, AddNotesEdit, AddSceneEdit, AddTrackEdit, AudioClip, AudioClipBase, AudioClipGainAutomation,
  AudioClipOptions, AudioClipSource, AudioClipStretch, AudioClipStretchInit, AudioMediaChunk, AudioMediaSpan,
  AudioMediaStorage, AudioSourceSpan, BeatRange, BusRole, ClearSlotEdit, ClipEnvelope, ClipGainPointEdit,
  ClipStretchAnchor, CompressorSlot, ControllerExpression, ControllerLane, ControllerPoint, ControllerPointEdit,
  CopyRangeEdit, CopyToArrangementEdit, CopyToSlotEdit, CustomSlot, DelaySlot, DeviceParameter, DeviceParameterRecord,
  DuplicateClipEdit, DuplicateSceneEdit, EditClipSelector, EditNotesEdit, EditPosition, EditSceneRef, EditSlotRef,
  EditTrackRef, EffectDefinition, EffectInstance, EffectMacroMapping, EffectMacroParameter, EffectMacroSettings,
  EffectParameter, EffectPreset, EffectSlot, EffectSlotBase, EqSlot, ExtensionDefinition, ExtensionSummary, FilterSlot,
  GeneratedNote, GeneratorDefinition, GeneratorParameter, GeneratorRequest, GeneratorSong, GeneratorSongNote,
  HistoryEntrySummary, JsonSchema, JsonValue, LimiterSlot, MakeClipUniqueEdit, MarkerEdit, MediaAudioClip,
  MediaAudioSource, MidiFileExportOptions, MidiFileImport, MidiFileImportOptions, MidiTimeBase, ModulationRoute,
  MoveClipEdit, MoveDeviceEdit, MoveSceneEdit, MoveSlotClipEdit, MoveTrackEdit, Mutable, NewDevice, NewNoteEdit,
  OperationInfo, ParameterLane, ParameterPointEdit, PatchState, PcmAudioClip, PcmAudioSource, ProjectAudio, ProjectClip,
  ProjectClipQuery, ProjectClipSummary, ProjectContent, ProjectDevice, ProjectEditOperation, ProjectEditReceipt,
  ProjectEditRejection, ProjectEditRequest, ProjectEditSongPart, ProjectExtension, ProjectMarker, ProjectMidiData,
  ProjectMidiEvent, ProjectOperation, ProjectOperations, ProjectOptions, ProjectOverview, ProjectSend,
  ProjectSlotClipSummary, ProjectTrack, ProjectVersion, RackSlot, RemoveClipEdit, RemoveDeviceEdit, RemoveNotesEdit,
  RemoveSceneEdit, RemoveTrackEdit, RenameSceneEdit, ResizeClipEdit, ReverbSlot, RippleDeleteEdit, RoutingVerdict,
  SamplerZone, SamplerZoneInput, SecondsRange, SessionScene, SessionSlot, SetAudioClipEnvelopeEdit,
  SetAudioClipGainAutomationEdit, SetClipLoopEdit, SetClipNameEdit, SetClipSourceRangeEdit, SetControllerLaneEdit,
  SetDeviceParameterEdit, SetEffectSidechainEdit, SetMarkersEdit, SetMasterVolumeEdit, SetMidiClipEdit,
  SetParameterAutomationEdit, SetTempoChangesEdit, SetTimeSignatureChangesEdit, SetTitleEdit, SetTrackColorEdit,
  SetTrackEffectPresetEdit, SetTrackEffectsEdit, SetTrackGeneratorEdit, SetTrackMacroValueEdit, SetTrackMutedEdit,
  SetTrackNameEdit, SetTrackPanEdit, SetTrackRoutingEdit, SetTrackSamplerEdit, SetTrackSoloEdit, SetTrackTuningEdit,
  SetTrackVolumeEdit, SetTuningEdit, SetVolumeAutomationEdit, SidechainChoice, SidechainInputs, SidechainRefusal,
  SidechainSource, SidechainSources, SidechainTap, SplitClipEdit, TempoChange, TimeRange, TimeSignatureChange,
  TrackGenerator, TrackKind, TrackModulation, TrackPatch, TrackPatchInput, TrackRouting, TrackSampler,
  TrackSamplerInput, TrackSamplerSummary, TrackSidechain, Tuning, VolumePointEdit, WebClapDevice
```

### `@audiorective/daw/selection`

```text
values: ProjectSelection, releaseSelection, selectionFor, selectionsOf
types: ProjectPointer, ProjectSelectionState
```

### `@audiorective/daw/dawproject`

```text
values: openDawProject, openDawProjectBlob, portabilityReport, saveDawProject, saveDawProjectTo
types: OpenDawProjectResult, PortabilityReport
```

### `@audiorective/daw/runtime`

```text
values: WORKSPACE_WARNING_CODES, Workspace, WorkspaceLoop, createOpfsAudioMediaWriter, exportAudioFallbackTo,
  importAudioFiles, moduleEffect, renderMixRange, renderSession, renderStems, scheduleClipEnvelope
types: AudioFallbackOptions, AudioFileInput, AuditionPosition, EffectModulationReading, ImportAudioFilesOptions,
  ImportAudioFilesResult, LiveNote, LiveNoteInput, MixRangeOptions, MixRangeResult, MixSeam, ModuleEffectOptions,
  PatchHost, PitchFilterRow, PitchFilters, PlaybackEditStatus, PreparedClipStretch, RangeAuditionState,
  RenderSessionOptions, RenderSessionResult, RenderStemsOptions, SidechainProblem, StemsResult, TakeAnchor,
  TrackInstrument, WorkspaceLevels, WorkspaceOpenOptions, WorkspaceOptions, WorkspacePlayer, WorkspaceSource,
  WorkspaceWarning, WorkspaceWarningCode, WorkspaceWarningSeverity
```

### `@audiorective/daw/mcp`

```text
values: EDIT_OP_SPECS, MCP_TOOL_CATEGORIES, mcpTools, opSchema
types: McpTool, McpToolCategory, McpToolResult, McpToolsOptions, OpSpec
```

## Common errors

| Clip message                                                                                                                                                                                                                                      | Fix                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `Extension id must be letters, digits, dots and dashes, such as "groovebox.chain".` / `Extension version must be a positive integer.` / `Extension needs a defaultValue function.`                                                                | Pass `defineExtension` an id usable as a folder name, a whole version from 1 and a `defaultValue` function.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `Extension "…" data was saved by its version …; this app has version … and cannot change it.`                                                                                                                                                     | A newer app wrote this extension's data. Update the app's definition (raise `version` and migrate in `validate`), or leave the data alone; it is kept in the file.                                                                                                                                                                                                                                                                                                                                                                                        |
| `Extension "…" data must be JSON…`                                                                                                                                                                                                                | Extension data holds plain objects, arrays, strings, finite numbers, booleans and null. Convert dates to strings and drop functions or `undefined`.                                                                                                                                                                                                                                                                                                                                                                                                       |
| `Operation needs a name.` / `Operation "…" needs a description.` / `Operation "…" input must be a JSON Schema with type "object".` / `Operation "…" needs a run function.`                                                                        | Give `defineOperation` a name, a one-sentence description, an object schema for its arguments and a `run(project, args)` function.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `Project operations take an operation from defineOperation.` / `Project already has an operation named "…".`                                                                                                                                      | Register the value `defineOperation` returns, once per Project; `register` returns the function that removes it.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `Extension "…" summary must be JSON…` / `Extension summary must be a function.`                                                                                                                                                                   | Make `summary(data)` return plain objects, arrays, strings, finite numbers, booleans and null (no `undefined`, dates or functions), and pass a function.                                                                                                                                                                                                                                                                                                                                                                                                  |
| `Operation "…" is read-only and cannot change the project.` / `Operation "…" is read-only but changed the project…` / `Operation "…" must be synchronous.`                                                                                        | A `readOnly: true` operation tried to change the song. Remove the write from it, or drop `readOnly` so the call is an Undo step. A note write through `clip.midi` throws the first message before the notes change.                                                                                                                                                                                                                                                                                                                                       |
| `Project has no operation named "…".`                                                                                                                                                                                                             | Read `project.operations.list()` for the registered names; a Project opened from a file needs its operations registered again.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `Operation "…": …`                                                                                                                                                                                                                                | The arguments do not match the operation's `input` schema (a missing required name, a wrong type or a number out of range). Fix the arguments; nothing was changed.                                                                                                                                                                                                                                                                                                                                                                                       |
| `Workspace setPitchMute needs the id of a MIDI track; "…" is not one.` / `Workspace setPitchSolo needs the id of a MIDI track; "…" is not one.`                                                                                                   | Pass the `id` of a current MIDI track (audio and bus tracks have no notes to filter); after `open()` or `sync()` read it from `workspace.project`.                                                                                                                                                                                                                                                                                                                                                                                                        |
| `Workspace setPitchMute pitch must be an integer from 0 to 127.` / `Workspace setPitchSolo pitch must be an integer from 0 to 127.`                                                                                                               | Pass a MIDI key as a whole number from 0 to 127.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `Workspace playNote needs the id of a MIDI track; "…" is not one.` / `Workspace releaseNotes needs the id of a MIDI track; "…" is not one.`                                                                                                       | Pass the `id` of a current MIDI track; after `open()` or `sync()` read it from `workspace.project`.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `Workspace playNote needs the track to have an instrument (a WebCLAP device, an instruments entry, a patch instrument or a saved sampler); "…" has none.`                                                                                         | The track has nothing to play the note: add a device (`addWebClapDevice`), an `instruments` entry or `project.setTrackSampler`.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `Workspace playNote pitch must be an integer from 0 to 127.` / `Workspace playNote velocity must be from 0 to 1.` / `Workspace playNote channel must be an integer from 0 to 15.`                                                                 | Pass a MIDI key as a whole number 0 to 127, a velocity from 0 to 1 and a zero-based channel.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `moduleEffect "…" needs an audio input jack …` / `moduleEffect "…" needs an audio output jack …`                                                                                                                                                  | The module has no audio jack of that direction without voices, or `options.input` / `options.output` names a jack that is not one.                                                                                                                                                                                                                                                                                                                                                                                                                        | Pass `{ input, output }` naming audio jacks the module has (the message lists its jacks), or use a module that has them. |
| `Workspace exposePatchParameter needs a track with a patch instrument or a rack insert; … is neither.`                                                                                                                                            | `target` names no track, a track without a patch instrument, or a slot that is not a rack insert.                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Pass `{ trackId }` of a MIDI track that has a patch (`setTrackPatch`) or `{ trackId, slotId }` of a `rack` slot.         |
| `Workspace playNote needs a finite non-negative audio time.`                                                                                                                                                                                      | `options.when` is an audio-context time in seconds (`workspace.context.currentTime` is now).                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `Workspace clip stretch needs an audio clip.` / `Workspace clip stretch ratio must produce at least one sample.`                                                                                                                                  | Choose a current audio clip and a positive ratio yielding at least one output sample.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `Workspace clip stretch needs a processor.`                                                                                                                                                                                                       | Supply a `WaveStretchProcessor` for ratios other than 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `Workspace audition needs an audio clip.`                                                                                                                                                                                                         | Use the ID of a current audio clip in the project (timeline or Session slot).                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `Workspace range audition needs a non-negative range at least one audio frame long.`                                                                                                                                                              | Choose finite seconds on the project timeline.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `Workspace range audition needs existing audio or MIDI tracks.` / `Workspace range audition needs an instrument on MIDI track "<id>".` / `Workspace range audition needs a clip in the selected range.`                                           | Select existing audio or MIDI tracks (not buses) with at least one clip crossing the range; a MIDI track needs an instrument (a device, an `instruments` entry or a sampler).                                                                                                                                                                                                                                                                                                                                                                             |
| `Audio clip changed while rendering stretch.` / `Audio clip stretch was cancelled.`                                                                                                                                                               | Prepare a new result using the current clip revision and apply it once.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `Project clip stretch needs a positive ratio and matching rendered audio.` / `Project clip stretch needs a compatible original audio window and positive ratio.`                                                                                  | Retain the original sample rate and channel count. Render the requested rounded output frame count.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `Project clip stretch source is missing.`                                                                                                                                                                                                         | Reopen an intact Audiorective project archive with its source WAV.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `renderMixRange needs a range with 0 <= startBeat < endBeat or 0 <= startSeconds < endSeconds.` / `renderMixRange needs a range at least one frame long.`                                                                                         | Pass a non-empty half-open range in beats or in seconds.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `Project ripple delete needs 0 <= start < end.`                                                                                                                                                                                                   | `rippleDelete` (or the `rippleDelete` edit) got a range that is not `{ startBeat, endBeat }` or `{ startSeconds, endSeconds }` with finite values and `0 <= start < end`. Nothing changed.                                                                                                                                                                                                                                                                                                                                                                |
| `Project ripple delete is blocked by kept content: …` / `Project copyRange is blocked by kept content: …`                                                                                                                                         | An opened file keeps content the model does not carry (a clip it cannot play, automation of a parameter it does not model) and writes it back unchanged. A song-wide edit moves it with the rest, in its own unit (beats or seconds), but it cannot trim, copy or split it: the message names the clip or lane and says whether it lies across the removed range, has a point inside it, lies inside the copied range or lies across the insert point. Nothing changed. Choose a range that avoids it, or edit the file in the application that wrote it. |
| `Project ripple delete crossfade must be true, false or a non-negative number of seconds.`                                                                                                                                                        | Pass `crossfade` as `true`, `false` or a finite number of seconds, 0 or more. Nothing changed.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `renderMixRange prerollSeconds must be finite and non-negative.` / `renderMixRange seamBeats must lie inside the range.`                                                                                                                          | Use seconds of at least 0 and seam beats within `range`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `renderMixRange trackIds must be a non-empty list of track IDs.` / `renderMixRange has no track with id "…".`                                                                                                                                     | Pass at least one id, and use ids from `project.tracks`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `renderMixRange has unresolved devices: …` / `renderStems has unresolved devices: …` / `renderSession has unresolved devices: …`                                                                                                                  | Supply `resolveBundle` so the render can load the same plug-ins, or list the track's generator in `WorkspaceOptions.generators`. A custom effect without a definition is not an error here: it passes dry and is listed in the result's `warnings`.                                                                                                                                                                                                                                                                                                       |
| `renderMixRange needs … frames of latency compensation but the workspace reported …` / `renderStems needs …` / `renderSession needs …` / `Workspace audio fallback needs … frames of latency compensation but the workspace reported …`           | A render of the song needs more latency than the live Workspace has applied, usually while `cells.needsSync` is set. Run `await workspace.sync()` and render again.                                                                                                                                                                                                                                                                                                                                                                                       |
| `renderMixRange was cancelled.`                                                                                                                                                                                                                   | The caller's `signal` aborted the render. Render again when needed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `renderSession needs scenes: a non-empty list of scene IDs.`                                                                                                                                                                                      | Pass at least one scene ID in `scenes`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `renderSession has no scene with id "…".`                                                                                                                                                                                                         | Use IDs from `sessionFor(project).scenes`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `renderSession tailSeconds must be finite and non-negative.`                                                                                                                                                                                      | Use seconds of at least 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `Project bars count from 1 as integers.`                                                                                                                                                                                                          | `project.meterMap.barToBeat(bar)` got a bar below 1 or a fraction. Pass a whole bar number counting from 1 (the first bar is 1; `beatToBar` returns the same numbering).                                                                                                                                                                                                                                                                                                                                                                                  |
| `renderSession was cancelled.`                                                                                                                                                                                                                    | The caller's `signal` aborted the render. Render again when needed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `Workspace save stopped: the project changed after expectedVersion was read.`                                                                                                                                                                     | Read the project again, verify it and save with the new version.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `Project clip name must be a string.` / `Project clip name must not be empty.`                                                                                                                                                                    | Pass non-blank text.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `Project BPM must be a finite number of at least 1.`                                                                                                                                                                                              | Pass a starting tempo such as `{ beat: 0, bpm: 120 }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `Workspace loop region needs 0 <= startBeat < endBeat.` / `Workspace loop region must last at least 20 ms.`                                                                                                                                       | Pass a non-empty half-open beat range long enough at the current tempo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `Workspace loop needs a region before it is enabled.`                                                                                                                                                                                             | Call `workspace.loop.setRegion(...)` first.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `ProjectSelection needs an existing track.` / `ProjectSelection needs existing clips.` / `ProjectSelection needs an existing clip.`                                                                                                               | Pass IDs from the current Project.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `ProjectSelection note selection needs an open MIDI clip.` / `ProjectSelection needs existing notes of the open clip.`                                                                                                                            | Call `openClip` on a MIDI clip first, then pass its note IDs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `ProjectSelection range needs 0 <= startBeat < endBeat.`                                                                                                                                                                                          | Pass a non-empty half-open beat range.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `Project edits cannot be nested.` / `Project history cannot change during an edit.`                                                                                                                                                               | Finish the current `project.edit` callback first.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `Project edit author must be a non-empty string when given.` / `applyEdits author must be a non-empty string when given.` / `undo author must be a non-empty string when given.` / `redo author must be a non-empty string when given.`           | `author` is empty, blank or not a string. Pass a name such as `"drums-agent"`, or leave it out. `applyEdits`, `undo` and `redo` return `rejected` with `invalid-request`; `project.edit` throws.                                                                                                                                                                                                                                                                                                                                                          |
| `ProjectSelection pointer needs an existing track.` / `ProjectSelection pointer needs a finite beat >= 0.`                                                                                                                                        | `point` got a `trackId` that is not a track of the Project, or a beat that is negative or not finite. Pass a current track ID (or `null` for the ruler) and a beat >= 0.                                                                                                                                                                                                                                                                                                                                                                                  |
| `ProjectSelection writer needs a non-empty name.`                                                                                                                                                                                                 | `selectionFor(project, writer)` and `releaseSelection(project, writer)` need a non-empty name. Leave `writer` out for the shared selection.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `Nothing to undo by "<author>".` / `Nothing to redo by "<author>".`                                                                                                                                                                               | That author has no entry on the undo (redo) stack. Read `project.cells.historyEntries`, or undo without `author` for the top entry. Returned as `rejected` with `nothing-to-undo` / `nothing-to-redo`.                                                                                                                                                                                                                                                                                                                                                    |
| `Project edit needs a non-empty label.` / `Project edit action must be synchronous.`                                                                                                                                                              | Pass a label and a callback that does not return a promise.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `importAudioFiles could not decode "…": the browser does not read this audio format.`                                                                                                                                                             | The file is not a WAV the reader knows and the browser cannot decode it. Convert it to WAV.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `importAudioFiles atBeat must be finite beats >= 0.` / `importAudioFiles needs a list of files.` / `importAudioFiles takes Blobs, Files or { name, bytes }.` / `importAudioFiles found no audio in "…".`                                          | Pass an array of `Blob`, `File` or `{ name, bytes: Uint8Array }`, a finite `atBeat`, and files with at least one frame.                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `renderStems tailSeconds must be finite seconds >= 0.` / `renderStems needs a range with 0 <= startBeat < endBeat or 0 <= startSeconds < endSeconds.` / `renderStems needs at least one frame to render: the song is empty and tailSeconds is 0.` | Pass a non-negative `tailSeconds` and a half-open `range` in beats or seconds; an empty song needs a `tailSeconds` above 0 to have a length.                                                                                                                                                                                                                                                                                                                                                                                                              |
| `importMidiFile needs the file's bytes as a Uint8Array.` / `importMidiFile tempo must be "file" or "song", got "…".`                                                                                                                              | Read the file with `new Uint8Array(await file.arrayBuffer())`; `tempo` is `"file"` or `"song"`.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `Project time signatures need unique positive beats, an integer numerator and a power-of-two denominator.`                                                                                                                                        | `setTimeSignatureChanges` takes entries at unique beats above 0 (one at 0 sets the start), an integer numerator and a denominator of 1, 2, 4, 8 and so on.                                                                                                                                                                                                                                                                                                                                                                                                |
| `Project clip query needs a range with 0 <= startBeat < endBeat.` / `Project clip query relation must be "overlaps" or "contained".`                                                                                                              | Pass a half-open beat range and a supported relation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `Project marker occurrence must be a positive integer.`                                                                                                                                                                                           | Count occurrences from 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `Project clip envelope needs an audio clip.`                                                                                                                                                                                                      | Pass an ID from a current audio track.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `Project audio fades need seconds or beats.`                                                                                                                                                                                                      | Write `fadeTimeUnit` as `seconds` or `beats`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `Project clip gain automation needs an audio clip.`                                                                                                                                                                                               | Pass the ID of an existing audio clip.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `Project clip warp needs strictly increasing interior source and output frames.`                                                                                                                                                                  | Keep each anchor inside both frame windows and in increasing order on both axes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `Audio clip gain automation needs a non-negative source start and non-negative finite gains.`                                                                                                                                                     | Use original source seconds and non-negative linear gain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `Clip gain must be non-negative and fades must fit its duration.`                                                                                                                                                                                 | Keep the combined fade lengths within the clip duration.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `Project master volume cannot be saved: the file has no master channel.`                                                                                                                                                                          | The file the project was opened from has no master `Channel`. Add one in the other application, or keep the master volume at 1.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `Project tempo changes cannot be saved: the file's tempo automation has ramps or is in seconds, which the model does not carry.`                                                                                                                  | The file's tempo automation has a real ramp (a linear run between two different values) or is in seconds; the model cannot write into it. Same-time point pairs (how Bitwig writes a step) are steps and save back in that style. Change the ramp in the other application, or save a new file with `new Project`.                                                                                                                                                                                                                                        |
| `Project scene slot holds content the model does not carry; remove it in the other application first.` / `Project scene is missing from the file it was opened from.`                                                                             | A Session clip was put into a slot that holds a clip the model cannot play, or into a scene that is not in the file. Use an empty slot.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `Project audio needs a PCM or IEEE float WAV asset.`                                                                                                                                                                                              | The file is not an 8, 16, 24 or 32-bit PCM or 32 or 64-bit float WAV. Convert it, or open the clip's file in the other application.                                                                                                                                                                                                                                                                                                                                                                                                                       |

| Routing message                                                                                               | Fix                                                                                                      |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `Project bus roles need a bus track and a supported role.`                                                    | Use `busRole` on a bus with role `submix` or `effect`.                                                   |
| `Project track routing needs an existing track.`                                                              | Add the track first; a running Workspace rewires it by itself.                                           |
| `Project routes need existing buses, unique sends and non-negative send gain.`                                | Use current bus IDs, one send per bus and a non-negative linear gain.                                    |
| `Project track routing cannot form a cycle: …`                                                                | Remove the feedback edge (the message names the tracks, buses, sends and sidechains on the loop).        |
| `Project sidechain refused: it would close a delay-free loop: …`                                              | Choose a source that is not downstream of the insert's track (`project.sidechainSources` lists them).    |
| `Project sidechain needs an existing track and insert.` / `…an existing source track.`                        | Use IDs from `project.tracks` and the insert's `id`.                                                     |
| `Project sidechain needs a source { trackId, tap } with tap …` / `…the name of the insert's input…`           | Pass `{ trackId, tap: "pre-fader" \| "post-fader" }` or `null`, and an input name such as `"sidechain"`. |
| `Project sidechain sources need an existing track and insert.` / `Project sidechains need an existing track.` | Read them for a track and insert that exist.                                                             |
| `Project has duplicate channel IDs.` / `Project bus tracks cannot contain clips.`                             | Use unique channel IDs and put clips on source tracks.                                                   |
| `Project has unsupported send settings.`                                                                      | Use post-fader sends with linear gain.                                                                   |

| Effects message                                                                                                                                                                                                                                                                                                                                                                            | Fix                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Project effects need an existing track.`                                                                                                                                                                                                                                                                                                                                                  | Use the track's current ID.                                                                                                                                                                                                                                                                                                                                     |
| `Project master volume needs a finite non-negative value.`                                                                                                                                                                                                                                                                                                                                 | Pass a linear gain such as `0.3` or `1` to `setMasterVolume()`.                                                                                                                                                                                                                                                                                                 |
| `Project has an unsupported built-in effect.` / `Project built-in effects must follow WebCLAP devices.`                                                                                                                                                                                                                                                                                    | Import supported Audiorective Filter, Delay and EQ inserts after the hosted devices.                                                                                                                                                                                                                                                                            |
| `Project built-in effect state is missing or reused.` / `Project built-in effect state is invalid.`                                                                                                                                                                                                                                                                                        | Restore the matching, versioned insert state entries.                                                                                                                                                                                                                                                                                                           |
| `Project macro needs an existing track and macro.`                                                                                                                                                                                                                                                                                                                                         | Use IDs from the track's current effectMacros.                                                                                                                                                                                                                                                                                                                  |
| `TrackEffects needs unique slot IDs and valid Filter, Delay, EQ, Compressor, Limiter or Reverb settings.`                                                                                                                                                                                                                                                                                  | Use distinct nonempty slot IDs and settings inside the [effect ranges](#effects).                                                                                                                                                                                                                                                                               |
| `TrackEffects custom effect slot "…" needs a non-empty effect ID and a parameter table with unique IDs (not "wet", "enabled" or containing ":") and finite min <= default <= max, value within min..max.`                                                                                                                                                                                  | Build the slot with `definition.slot({ id })`, or give a non-empty `effect` and a table whose rows are inside their own ranges ([custom effects](#custom-effects)).                                                                                                                                                                                             |
| `TrackEffects macros cannot target a custom effect slot.`                                                                                                                                                                                                                                                                                                                                  | Map macros only to built-in slots; a custom slot's `wet` and parameters are set with `setDeviceParameter`.                                                                                                                                                                                                                                                      |
| `Generator needs a non-empty id and name.` / `Generator "…" needs a generate function.`                                                                                                                                                                                                                                                                                                    | Give `defineGenerator` an `id`, a `name` and a `generate(request)` function ([Generated tracks](#generated-tracks)).                                                                                                                                                                                                                                            |
| `Generator "…" needs parameters with unique IDs (not containing ":"), a name, and finite min <= default <= max.` / `Generator "…" has no parameter "…".`                                                                                                                                                                                                                                   | Fix the `parameters` table of `defineGenerator`, or the `values` given to `definition.settings(...)`: IDs unique and without `:`, `min <= default <= max`, and only IDs the definition declares.                                                                                                                                                                |
| `Project track sampler needs an existing track.` / `Project track sampler needs a MIDI track.`                                                                                                                                                                                                                                                                                             | `setTrackSampler` got an unknown track ID, or a sampler for an audio or bus track. Use a MIDI track's ID from `project.tracks`; pass `null` to clear a track that has none.                                                                                                                                                                                     |
| `Project track sampler must be { zones: [...] } or null.` / `Project track sampler needs 1 to 128 zones; pass null to remove it.` / `Project track sampler has no field "…"; it takes zones.`                                                                                                                                                                                              | The sampler is not `{ zones }`, has no zones or more than 128, or has another field. Pass `null` to remove a sampler.                                                                                                                                                                                                                                           |
| `Project sampler zone … needs audio: { sampleRate, channels }; only a zone the track already has may leave it out.` / `Project sampler zone … audio …` / `Project sampler zone … has no field "…"` / `Project sampler zone … id must be …` / `Project sampler zone ids must be unique; "…" is repeated.` / `Project sampler zone … rootNote, lowNote, highNote, release, volume or name …` | A zone is invalid; the message names the zone and the rule: `audio` is `{ sampleRate (integer 8000-192000), channels }` with 1 or 2 equal-length finite `Float32Array`s of at most 60 seconds; notes are integers 0-127 with `lowNote` not above `highNote`; `release` is 0-30 seconds; `volume` is 0-1; zone IDs are unique, 1-64 letters, digits, `-` or `_`. |
| `Project tuning needs { reference: { key (integer 0-127), hz (> 0) }, period (cents, > 0), degrees (…) }; …` / `Project track tuning needs an existing track.`                                                                                                                                                                                                                             | The table or track `setTuning` / `setTrackTuning` got is not valid; the message ends with the rule it broke. Build the table as in [Tuning tables](#tuning-tables): `degrees` starts at 0, ascends and stays below `period`; `reference.key` is an integer 0-127 and `reference.hz` above 0; use a track ID from `project.tracks`.                              |
| `Project track generator needs a non-empty generator ID, a finite seed and a parameter table.` / `Project track generator "…" needs a parameter table with unique IDs …` / `Project track generator needs a MIDI track.`                                                                                                                                                                   | Build the settings with `definition.settings({ seed, values })` and put them on a MIDI track with `project.setTrackGenerator`; `null` removes a generator.                                                                                                                                                                                                      |
| `Workspace generators need unique IDs.`                                                                                                                                                                                                                                                                                                                                                    | Give `WorkspaceOptions.generators` (and `workspace.open`) each definition once.                                                                                                                                                                                                                                                                                 |
| `Workspace generatedNotes needs a range with 0 <= startBeat < endBeat.` / `Workspace generatedNotes needs track "…" to have a generator.` / `Workspace generatedNotes needs the generator "…" in WorkspaceOptions.generators; it is not there.`                                                                                                                                            | Pass a beat range inside the song, a track that has a generator, and the Workspace the definition the track names.                                                                                                                                                                                                                                              |
| `Workspace generator "…" threw for beats …` / `Workspace generator "…" returned notes for beats … that break its rules: …`                                                                                                                                                                                                                                                                 | `freezeGenerator` found a window whose `generate` threw or returned a note that breaks the rules (integer `pitch` 0-127, `velocity` above 0 up to 1, `start` inside the window, `duration` above 0 up to 16 beats). While playing, the same problems are warnings in `workspace.cells.warnings` and the window plays nothing or only its valid notes.           |
| `Track "…" generator "…" is not in the Workspace's generators; the track plays its clips only.`                                                                                                                                                                                                                                                                                            | A warning, not an error: pass the definition in `WorkspaceOptions.generators` (and again when you open a file). An offline render stops with it.                                                                                                                                                                                                                |
| `Effect needs a non-empty id and name.` / `Effect "…" needs a create function.`                                                                                                                                                                                                                                                                                                            | Pass `id`, `name` and `create` to `defineEffect`.                                                                                                                                                                                                                                                                                                               |
| `Effect "…" needs parameters with unique IDs (not "wet", "enabled" or containing ":"), a name, and finite min <= default <= max.`                                                                                                                                                                                                                                                          | Fix the `parameters` list of the definition.                                                                                                                                                                                                                                                                                                                    |
| `Project parameter automation needs an existing device; "…" does not exist…`                                                                                                                                                                                                                                                                                                               | Use `effectDeviceId(trackId, slotId)` of a slot on the song (`effectDevices` in `read_project`), a WebCLAP device's ID (`devices`) or `mixerDeviceId(trackId)`.                                                                                                                                                                                                 |
| `Project effect "…" parameter "…" is a switch and cannot take an automation lane; set it with setDeviceParameter.`                                                                                                                                                                                                                                                                         | `enabled` and a filter's `mode` are on/off choices: set them with `setDeviceParameter`.                                                                                                                                                                                                                                                                         |
| `Project effect "…" has no parameter "…" to automate; it has …`                                                                                                                                                                                                                                                                                                                            | Name a parameter the slot has: `wet`, a built-in's own parameters, or a row of a custom slot's table.                                                                                                                                                                                                                                                           |
| `Project effect parameter "…" is driven by macro "…" and cannot take an automation lane; move the macro's target first.`                                                                                                                                                                                                                                                                   | A macro owns that parameter: map the macro to another parameter (`setTrackEffectPreset`), then add the lane.                                                                                                                                                                                                                                                    |
| `Project macro "…" cannot drive effect parameter "…" of "…" while it has an automation lane; remove the lane first.`                                                                                                                                                                                                                                                                       | Remove the lane with `setParameterAutomation(deviceId, parameterId, [])` before mapping a macro to that parameter.                                                                                                                                                                                                                                              |
| `Project device "…" has no parameter table yet; a Workspace lists it once the plug-in has loaded.` / `Project device "…" has no parameter "…" to automate.` / `Project device "…" parameter "…" has no known range until the plug-in has loaded; a Workspace lists it then.`                                                                                                               | Load the plug-in in a Workspace first (`workspace.deviceParameters(deviceId)` lists the rows), then name a row of its table.                                                                                                                                                                                                                                    |
| `Project mixer "…" has no parameter "…" to automate; it has "pan", …` / `Project parameter automation: the volume of "…" has its own curve; use setVolumeAutomation.`                                                                                                                                                                                                                      | A mixer lane is `pan` or `send:<busId>` of a send the track has; a track's volume uses `setVolumeAutomation`.                                                                                                                                                                                                                                                   |
| `Project parameter automation needs finite unique times and values from … to … for "…".` / `… values of 0 or more for "…".`                                                                                                                                                                                                                                                                | Give finite, unique, 0-or-more times, a `linear` or `hold` shape and values inside the parameter's `min` and `max` (a send level is 0 or more).                                                                                                                                                                                                                 |
| `Project effect "…" parameter "…" cannot change its range to … while its automation lane has … at … s; change or remove the lane first.`                                                                                                                                                                                                                                                   | Edit or remove the lane (`setParameterAutomation(deviceId, parameterId, [])`) before narrowing the parameter's range in the table.                                                                                                                                                                                                                              |
| `Project send gain needs an existing send and a non-negative value.`                                                                                                                                                                                                                                                                                                                       | `setTrackSendGain(trackId, busId, gain)` names a bus the track sends to (`routing.sends`) and a gain of 0 or more.                                                                                                                                                                                                                                              |
| `Workspace suspendAutomation needs a deviceId and a parameterId.` / `Workspace suspendAutomation needs an existing device; "…" does not exist.`                                                                                                                                                                                                                                            | Name a device and parameter as `setParameterAutomation` takes them, or `mixerDeviceId(trackId)` with `volume`, that exist in the song.                                                                                                                                                                                                                          |
| `Effect "…" has no parameter "…".`                                                                                                                                                                                                                                                                                                                                                         | `definition.slot({ values })` names only parameters the definition lists.                                                                                                                                                                                                                                                                                       |
| `Workspace effects need unique IDs.`                                                                                                                                                                                                                                                                                                                                                       | Give each `defineEffect` definition passed in `WorkspaceOptions.effects` its own `id`.                                                                                                                                                                                                                                                                          |
| `TrackEffects preset version must be 1.`                                                                                                                                                                                                                                                                                                                                                   | Pass a version 1 snapshot or omit the version when authoring a preset.                                                                                                                                                                                                                                                                                          |
| `TrackEffects macros need unique IDs, normalized values, and distinct valid targets.`                                                                                                                                                                                                                                                                                                      | Use positions from 0 to 1 and assign a supported slot parameter to at most one macro.                                                                                                                                                                                                                                                                           |
| `TrackEffects macro target is unavailable.`                                                                                                                                                                                                                                                                                                                                                | Rebuild the preset against the current effect slots and supported ranges.                                                                                                                                                                                                                                                                                       |
| `TrackEffects macro value needs a number from 0 to 1.`                                                                                                                                                                                                                                                                                                                                     | Pass a finite normalized position.                                                                                                                                                                                                                                                                                                                              |
| `TrackEffects macro automation needs a time and a normalized curve starting at zero.`                                                                                                                                                                                                                                                                                                      | Use absolute audio seconds for the start and a relative curve beginning at zero.                                                                                                                                                                                                                                                                                |
| `TrackEffects macro is disposed.`                                                                                                                                                                                                                                                                                                                                                          | Look up the replacement control on the live effects.                                                                                                                                                                                                                                                                                                            |

| Message                                                                                                                                                                                                                   | Cause and fix                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Project needs positive BPM and a valid time signature.`                                                                                                                                                                  | Pass finite BPM above zero and a positive power-of-two denominator.                                                                                                                                                                                                                                                                                                                                                                          |
| `Project IDs must be unique XML IDs.` / `Project has duplicate DAWproject XML IDs.`                                                                                                                                       | Use distinct IDs that start with a letter or underscore; avoid collisions with generated XML IDs.                                                                                                                                                                                                                                                                                                                                            |
| `Project tracks need a name, kind and non-negative volume.`                                                                                                                                                               | Supply a nonempty name, `"midi"` or `"audio"`, and finite non-negative volume.                                                                                                                                                                                                                                                                                                                                                               |
| `Project track mixer options need boolean mute/solo and pan from -1 to 1.`                                                                                                                                                | Initialize a track with boolean mute/solo and finite pan in the stated range.                                                                                                                                                                                                                                                                                                                                                                |
| `Project track volume needs an existing track and non-negative value.`                                                                                                                                                    | Use a current track ID and finite non-negative gain.                                                                                                                                                                                                                                                                                                                                                                                         |
| `Project track name needs an existing track and non-empty name.` / `Project title must not be empty.`                                                                                                                     | Give the project or an existing track a non-empty name.                                                                                                                                                                                                                                                                                                                                                                                      |
| `Project track mute needs an existing track and boolean value.` / `Project track solo needs an existing track and boolean value.` / `Project track pan needs an existing track and a value from -1 to 1.`                 | Use a current track ID, boolean mute/solo and finite pan in the stated range.                                                                                                                                                                                                                                                                                                                                                                |
| `Project session has no scene or track with that id.`                                                                                                                                                                     | A `ProjectSession` method got an unknown scene or track id (or `copyToArrangement` an unknown `trackId`). Read `session.scenes` and `project.tracks` for current ids; nothing changed.                                                                                                                                                                                                                                                       |
| `Project session slot clip must match its track kind.`                                                                                                                                                                    | A MIDI clip belongs on a MIDI track and an audio clip on an audio track; buses hold no clips. Pick a slot or `trackId` of the clip's kind.                                                                                                                                                                                                                                                                                                   |
| `Project session slot has no clip.`                                                                                                                                                                                       | `moveClip` or `copyToArrangement` named an empty slot. Check `session.clipAt(slot)` first.                                                                                                                                                                                                                                                                                                                                                   |
| `Project session copyToArrangement needs exactly one of atBeat and atSeconds.`                                                                                                                                            | Pass one position.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `Project session scene name must be a string.` / `Project session scene name must not be empty.`                                                                                                                          | Pass non-blank text.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `Project can link only MIDI clips; an audio clip cannot share content.`                                                                                                                                                   | Use `duplicateClip(id, time, { linked: true })` on a MIDI clip; duplicate an audio clip without `linked`.                                                                                                                                                                                                                                                                                                                                    |
| `Project seconds MIDI clips cannot be linked: copy it without linked, or make a beats clip.` / `Project can link only MIDI clips with the same time base: the linked notes are in …`                                      | `duplicateClip({ linked: true })`, `linkedTo` or `copyToSlot({ linked: true })` on a seconds MIDI clip, or a clip of the other time base.                                                                                                                                                                                                                                                                                                    | Copy it without linking, or make the clip a beats clip.                                                                                                  |
| `Project seconds MIDI clips cannot loop: a clip loop is in beats.` / `setClipLoop cannot loop a seconds MIDI clip: a clip loop is in beats.` / `Project MIDI clip loop …`                                                 | A loop was set on a clip with `timeBase: "seconds"`.                                                                                                                                                                                                                                                                                                                                                                                         | Repeat the notes yourself, or use a beats clip for a loop.                                                                                               |
| `Project Session slots hold MIDI clips in beats only: a seconds clip stays on the timeline.`                                                                                                                              | `setMidiClip` with `timeBase: "seconds"`, or `copyToSlot` of a seconds clip.                                                                                                                                                                                                                                                                                                                                                                 | Put a beats clip in the slot.                                                                                                                            |
| `Project MIDI timeBase must be "beats" or "seconds".` / `addMidiClip timeBase must be "beats" or "seconds".` / `addMidiClip takes atSeconds only with timeBase "seconds": give atBeat.`                                   | `timeBase` is something else, or `atSeconds` was given for a beats clip.                                                                                                                                                                                                                                                                                                                                                                     | Use `"beats"` or `"seconds"`; give `atBeat` for a beats clip.                                                                                            |
| `Project cannot save a seconds MIDI clip into a file whose arrangement is in seconds: save it as a new file.`                                                                                                             | `saveDawProject` patched a file another application wrote with a seconds arrangement while the song holds a seconds MIDI clip.                                                                                                                                                                                                                                                                                                               | Save as a new file (`saveDawProject` without the opened source), or make the clip a beats clip.                                                          |
| `Project clip reference "…" does not match any MIDI notes in the arrangement or a Session scene.` / `Project MIDI clip reference needs beats time.` / `Project MIDI clip reference cannot also hold content.`             | A `.dawproject` clip's `reference` must name the `Notes` or `Lanes` id of a MIDI clip in a beats-time arrangement lane or Session clip slot, and a reference clip holds no content of its own. Fix or remove the reference in the file.                                                                                                                                                                                                      |
| `Project clip does not exist.` / `Project track does not exist.`                                                                                                                                                          | Use a clip or track ID still present in the project.                                                                                                                                                                                                                                                                                                                                                                                         |
| `Project split needs a time inside the clip.`                                                                                                                                                                             | Pass a finite clip-local offset strictly between zero and clip duration.                                                                                                                                                                                                                                                                                                                                                                     |
| `Project audio trim needs at least one sample.`                                                                                                                                                                           | Keep a nonempty interval; for audio, its rounded sample endpoints must differ.                                                                                                                                                                                                                                                                                                                                                               |
| `Project clipRecording needs an audio clip.`                                                                                                                                                                              | `clipRecording` returns an audio recording. A MIDI clip has none; read `clip.midi` instead.                                                                                                                                                                                                                                                                                                                                                  |
| `Workspace audition range must satisfy 0 <= start < end <= the recording's duration.`                                                                                                                                     | The `range` of `auditionAudioClip` is in recording seconds. Keep it inside `project.clipRecording(clipId).duration`, with `start < end`.                                                                                                                                                                                                                                                                                                     |
| `Project MIDI source range needs finite start < end beats.`                                                                                                                                                               | `setClipSourceRange` on a MIDI clip got a non-finite number or `start >= end`. Pass content beats with `start < end`.                                                                                                                                                                                                                                                                                                                        |
| `Project clip loop needs 0 <= start < end inside the clip's content.`                                                                                                                                                     | `setClipLoop`, or `setClipSourceRange` on a looped MIDI clip, got a negative start, `start >= end`, or an audio loop that passes the recording. Pass `0 <= start < end`.                                                                                                                                                                                                                                                                     |
| `Project session moveScene needs a position from 0 to ….`                                                                                                                                                                 | `moveScene(sceneId, index)` got an index that is not a whole number inside the scenes. Nothing changed.                                                                                                                                                                                                                                                                                                                                      |
| `Project moveDevice needs a position from 0 to ….`                                                                                                                                                                        | `moveDevice(deviceId, index)` got an index that is not a whole number inside the track's devices. Nothing changed.                                                                                                                                                                                                                                                                                                                           |
| `Project MIDI clip needs playStart before playStop.`                                                                                                                                                                      | A MIDI `<Clip>` in a `.dawproject` file has `playStop` at or before `playStart`. Remove the attribute or fix the pair.                                                                                                                                                                                                                                                                                                                       |
| `Project clip edges must stay inside its recording.`                                                                                                                                                                      | `resizeClip` edges, or a `setClipSourceRange` range, for audio lie outside the recording or leave less than one sample. Keep `start >= clip.time - clip.sourceOffset` and `end <= clip.time - clip.sourceOffset + clip.sourceLength`, with `start < end`.                                                                                                                                                                                    |
| `Project clips cannot start before 0.`                                                                                                                                                                                    | Extending a clip's left edge earlier than the timeline's start is refused. Move the clip later first, or stop the edge at 0.                                                                                                                                                                                                                                                                                                                 |
| `Project MIDI clip edges need 0 <= start < end.`                                                                                                                                                                          | Pass finite `resizeClip` edges in beats with the start at or after 0 and before the end.                                                                                                                                                                                                                                                                                                                                                     |
| `Project clip loop needs { startBeat, endBeat } for MIDI and { startSeconds, endSeconds } for audio.`                                                                                                                     | `setClipLoop` got the other kind's range (or none). Pass a `BeatRange` for a MIDI clip and a `SecondsRange` for an audio clip.                                                                                                                                                                                                                                                                                                               |
| `Project clip loop needs 0 <= start < end inside the clip's content.`                                                                                                                                                     | The loop starts before 0, ends at or before its start, is not finite, ends past an audio clip's `sourceLength`, or the clip is time-stretched. Use `0 <= start < end <= clip.sourceLength` (seconds) for audio, or set the stretch ratio to 1 first.                                                                                                                                                                                         |
| `Project cannot extend a time-stretched clip; set its ratio to 1 first.`                                                                                                                                                  | A stretched clip may shrink only. Apply ratio 1 with `applyAudioClipStretch`, then resize.                                                                                                                                                                                                                                                                                                                                                   |
| `Project markers need unique non-negative times and names.` / `Project markers need seconds time.`                                                                                                                        | Supply named markers at distinct non-negative project seconds.                                                                                                                                                                                                                                                                                                                                                                               |
| `Project has invalid channel mute or solo.` / `Project has unsupported track pan units.` / `Project has invalid track pan.`                                                                                               | Supply DAWproject channel mute/solo as booleans and normalized pan between 0 and 1.                                                                                                                                                                                                                                                                                                                                                          |
| `Workspace device was removed before it finished loading.`                                                                                                                                                                | `workspace.addWebClapDevice` finished loading, but Undo, `removeDevice` or a replaced song had already taken the device out of the Project.                                                                                                                                                                                                                                                                                                  | Add it again if still wanted; the call changed nothing.                                                                                                  |
| `Workspace device needs an existing track.` / `Workspace device needs a bundle URL.`                                                                                                                                      | `workspace.addWebClapDevice` got a track ID the Project does not have, or an empty URL. Pass a current `track.id` and the bundle URL. A bundle that cannot load rejects with the host error (see `host.md`).                                                                                                                                                                                                                                 |
| `Project WebCLAP device needs an ID, name, bundle URL and byte state.` / `Project device needs an existing track.`                                                                                                        | Supply a current track ID, CLAP identity and URL; state must be `Uint8Array`.                                                                                                                                                                                                                                                                                                                                                                |
| `Project device needs a kind of "webclap".`                                                                                                                                                                               | `project.addDevice` got a device without `kind: "webclap"`; `addWebClapDevice(trackId, details)` was renamed.                                                                                                                                                                                                                                                                                                                                | Pass `{ kind: "webclap", pluginId, name, vendor, version, bundleUrl }`.                                                                                  |
| `Project device parameter "…" needs a number from … to ….`                                                                                                                                                                | `setDeviceParameter` got a value outside the row's `min` and `max` (a fraction inside the range on a `step: 1` row is snapped, not refused). Read the range with `workspace.deviceParameters(deviceId)`. Nothing changed.                                                                                                                                                                                                                    |
| `Project device "…" has no parameter "…".` / `Project device "…" has no parameter table yet; a Workspace lists it once the plug-in has loaded.`                                                                           | `setDeviceParameter` named a parameter ID the device does not have, or a plug-in no Workspace has loaded. Use an `id` from `workspace.deviceParameters(deviceId)`; load the song in a Workspace first.                                                                                                                                                                                                                                       |
| `Project device "…" does not exist…` / `Workspace device "…" does not exist; a built-in effect is addressed as "trackId:slotId".`                                                                                         | The ID is not a WebCLAP device or a slot. A built-in effect is `effectDeviceId(trackId, slotId)`; the message names it when the bare slot ID exists.                                                                                                                                                                                                                                                                                         |
| `Project effect "…" has no parameter "…"; it has ….`                                                                                                                                                                      | The effect's type has no such parameter (a filter has no `feedback`). The message lists the ones it has.                                                                                                                                                                                                                                                                                                                                     |
| `Project effect parameter "…" is driven by macro "…"; set the macro with setTrackMacroValue.`                                                                                                                             | A macro owns that parameter, so a value set on it would never be heard. Set the macro instead.                                                                                                                                                                                                                                                                                                                                               |
| `Project WebCLAP device parameters need unique IDs, names and finite ranges with the value inside.`                                                                                                                       | `addDevice` got a `parameters` table with a repeated ID, a non-finite number, `min > max` or a value outside the range. Leave `parameters` out: a Workspace fills it from the plug-in.                                                                                                                                                                                                                                                       |
| `Workspace open needs a Project other than the one already open; call sync() to rebuild it.`                                                                                                                              | `workspace.open(project)` got the Project the Workspace already plays.                                                                                                                                                                                                                                                                                                                                                                       | Call `await workspace.sync()` to rebuild it, or pass a different Project.                                                                                |
| `Project device state needs bytes.` / `Workspace is disposed.`                                                                                                                                                            | Supply `Uint8Array` state or create a new Workspace after disposing one.                                                                                                                                                                                                                                                                                                                                                                     |
| `Workspace open needs the @audiorective/daw root entry: import it once so the file reader is registered.`                                                                                                                 | `workspace.open` ran in a bundle that never loaded the `@audiorective/daw` root entry (only `daw/runtime`).                                                                                                                                                                                                                                                                                                                                  | Import `openWorkspace` or anything else from `@audiorective/daw` once, or parse the file with `openDawProject` and pass its Project to `workspace.open`. |
| `Project has an unsupported device role.` / `Project device state asset is missing.`                                                                                                                                      | Open a CLAP instrument on a MIDI track or audio effect on an audio track, with its referenced state file in `plugins/`.                                                                                                                                                                                                                                                                                                                      |
| `workspace.cells.error` holds a message / `await workspace.flush()` rejects                                                                                                                                               | An automatic application failed (often a plug-in rejecting `loadState`). Fix the edit, edit again, or call `await workspace.sync()`; success clears the cell.                                                                                                                                                                                                                                                                                |
| `workspace.cells.needsSync` stays true and edits are silent                                                                                                                                                               | Tracks or devices changed. Call `await workspace.sync()`; clip, tempo, routing and device edits wait until then (faders, mute, solo, pan and effect settings of loaded tracks still apply).                                                                                                                                                                                                                                                  |
| `Workspace seek needs non-negative seconds.`                                                                                                                                                                              | Seek to a finite non-negative project time.                                                                                                                                                                                                                                                                                                                                                                                                  |
| `Workspace take anchor needs a finite non-negative audio time.` / `Workspace take placement needs a valid anchor, take start and non-negative input latency.`                                                             | Use the recorder's start clock and a finite, non-negative measured latency.                                                                                                                                                                                                                                                                                                                                                                  |
| `Workspace take anchor was captured while a seek waited for media; capture it after the seek has resumed.`                                                                                                                | Call `takeAnchor()` once the seek has resumed, then `takePosition(anchor, take)`.                                                                                                                                                                                                                                                                                                                                                            |
| `Workspace take placement crosses project zero; use preroll or a smaller latency correction.`                                                                                                                             | Record after sufficient preroll so the corrected clip starts at or after project zero.                                                                                                                                                                                                                                                                                                                                                       |
| `Project clip needs a matching track.` / `Project automation needs an existing track.`                                                                                                                                    | Use a current track ID of the right kind.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `Project clip time must be finite and non-negative.` / `Project audio clips need a time, sample rate and equal-length PCM channels.`                                                                                      | Pass time in the clip's unit (seconds for audio, beats for MIDI) and valid equal-length Float32 channel arrays.                                                                                                                                                                                                                                                                                                                              |
| `Project MIDI duration must be finite non-negative beats.`                                                                                                                                                                | Pass a finite clip `duration` of zero or more beats.                                                                                                                                                                                                                                                                                                                                                                                         |
| `Project MIDI events need finite non-negative times and MIDI bytes.`                                                                                                                                                      | Use clip-relative non-negative event times in beats and nonempty `Uint8Array` messages.                                                                                                                                                                                                                                                                                                                                                      |
| `Project MIDI has events outside supported portable content.`                                                                                                                                                             | Use valid MIDI channel messages. System messages need a portable representation before saving.                                                                                                                                                                                                                                                                                                                                               |
| `Project automation needs finite unique times and non-negative values.`                                                                                                                                                   | Provide finite points at distinct non-negative project seconds with `linear` or `hold`.                                                                                                                                                                                                                                                                                                                                                      |
| `Project controller lane needs an existing track.` / `Project controller lane needs a MIDI track.`                                                                                                                        | Pass the ID of a current MIDI track (audio and bus tracks have no controller lanes).                                                                                                                                                                                                                                                                                                                                                         |
| `Project controller lane: …`                                                                                                                                                                                              | The message names the field. `expression` is one of `channelController`, `pitchBend`, `channelPressure`, `polyPressure`, `programChange`; `channel` 0 to 15; `controller` 0 to 119 for `channelController`, the key 0 to 127 for `polyPressure`, 0 otherwise; each point a finite `time` in beats (0 or more), an integer `value` (0 to 127, 0 to 16383 for `pitchBend`) and `shape` `linear` or `hold`. An empty `points` removes the lane. |
| `Project WAV needs equal-length PCM channels and a valid sample rate.` / `Project audio needs an IEEE float32 WAV asset.`                                                                                                 | Supply valid PCM, or convert an imported asset to 32-bit float WAV before opening this slice.                                                                                                                                                                                                                                                                                                                                                |
| `Project archive is missing or too large.` / `Project archive is too large.` / `Project archive needs project.xml and metadata.xml.`                                                                                      | Supply a valid bounded `.dawproject` ZIP with both required XML entries.                                                                                                                                                                                                                                                                                                                                                                     |
| `Project archive is incomplete or corrupt.` / `Project archive entry is corrupt: …`                                                                                                                                       | Recover a complete, unmodified archive and reopen it.                                                                                                                                                                                                                                                                                                                                                                                        |
| `Project archive entry is larger than its directory declares: …` / `Project archive is too large.`                                                                                                                        | An entry inflated past the size the archive's directory states for it (or the archive declares more than the reader unpacks: 128 MiB per entry and 512 MiB in all for bytes, with a Blob 8 MiB per non-media entry, 32 MiB of them and 8 GiB in all), which a damaged or hostile archive does. The reader stops there instead of filling memory. Open an unmodified copy of the file.                                                        |
| `Clip "…" would overlap kept clip "…", which the file keeps unchanged.`                                                                                                                                                   | The request puts a moved, resized or created clip on a clip the opened file keeps and does not carry (it is not played or edited, but it is on the track). Move the clip elsewhere or off that span.                                                                                                                                                                                                                                         |
| `Project has unsupported master channel devices, mute, pan or solo.`                                                                                                                                                      | Preserve the source archive. Open a copy whose master contains only supported routing and volume.                                                                                                                                                                                                                                                                                                                                            |
| `Project text contains characters that XML cannot represent.`                                                                                                                                                             | Remove illegal control characters or unpaired UTF-16 surrogates from the input.                                                                                                                                                                                                                                                                                                                                                              |
| `Project is disposed.`                                                                                                                                                                                                    | Edit or save an active Project. Reopen the archive to get a new Project.                                                                                                                                                                                                                                                                                                                                                                     |
| `Audio clip … could not read its media: …`                                                                                                                                                                                | Restore the media source, then call `play()` or `seek()` again (a successful read clears the error), or reopen an intact archive.                                                                                                                                                                                                                                                                                                            |
| `Project XML is invalid: …` / `Project XML needs …` / `Project XML has invalid …`                                                                                                                                         | Repair malformed, missing or invalid XML fields.                                                                                                                                                                                                                                                                                                                                                                                             |
| `Project metadata.xml is invalid: …` / `Project metadata.xml needs …`                                                                                                                                                     | Repair malformed XML in `metadata.xml`. Besides XML's five entities only a fixed table of HTML ones (`&copy;`, `&reg;`, `&mdash;`, `&nbsp;`, ...) is read; any other named entity is refused.                                                                                                                                                                                                                                                |
| `Clip with a note before the start of its content (a negative time)`                                                                                                                                                      | Another application's file keeps such a clip in the file and reports it; in a file written by this package it is an error: move the notes to content beat 0 or later.                                                                                                                                                                                                                                                                        |
| `Project XML has unsupported … content.` / `Project XML has unsupported … attributes.`                                                                                                                                    | The file uses a DAWproject feature outside this slice; use a supported simple project or extend the codec before resaving.                                                                                                                                                                                                                                                                                                                   |
| `Project needs DAWproject version 1.0.` / `Project transport needs BPM tempo.` / `Project arrangement needs seconds time.` / `Project track lanes need seconds time.`                                                     | Open a version 1.0 project (version `0.1`, which Studio One writes, is read as 1.0 with a warning) with seconds-based clips and a supported fixed or step tempo map.                                                                                                                                                                                                                                                                         |
| `Project tempo needs positive finite BPM.` / `Project tempo changes need unique positive beats and BPM.` / `Project snap needs a positive beat interval.`                                                                 | Supply a valid initial BPM, unique changes after beat zero, and a positive snap interval.                                                                                                                                                                                                                                                                                                                                                    |
| `Project time signature automation disagrees with the transport time signature.`                                                                                                                                          | The file's `TimeSignatureAutomation` starts at beat 0 with another signature than its transport; fix the file or drop the lane.                                                                                                                                                                                                                                                                                                              |
| `Project tempo automation needs beat positions and BPM.` / `Project has unsupported tempo automation target.` / `Project has unsupported tempo interpolation.` / `Project tempo automation disagrees with transport BPM.` | Import beat-based hold points targeting the transport tempo, with beat-zero BPM matching Transport.                                                                                                                                                                                                                                                                                                                                          |
| `Project has unsupported track routing.` / `Project has unsupported master routing.` / `Project has an unsupported track kind.` / `Project has unsupported track volume units.`                                           | Use regular audio/MIDI tracks or buses, valid channel destinations and linear volume.                                                                                                                                                                                                                                                                                                                                                        |
| `Project MIDI clip has unsupported audio content.` / `Project MIDI clip content time must match its clip lane.`                                                                                                           | Keep placement, notes and controllers in the same seconds or beats lane.                                                                                                                                                                                                                                                                                                                                                                     |
| `Project clip lane needs seconds or beats time.` / `Project audio clip has unsupported time unit.`                                                                                                                        | Use seconds or beats for MIDI and seconds for audio.                                                                                                                                                                                                                                                                                                                                                                                         |
| `Project audio clip has unsupported content.` / `Project audio asset is missing.` / `Project audio asset does not match its XML metadata.`                                                                                | Include the referenced 32-bit float WAV with matching sample rate, channel count and duration.                                                                                                                                                                                                                                                                                                                                               |
| `Project file-backed audio needs saveDawProjectTo().`                                                                                                                                                                     | Use the streaming writer for media-backed clips; `saveWorkspace()` is an in-memory convenience.                                                                                                                                                                                                                                                                                                                                              |
| `Project media clip needs a valid frame window and time.` / `AudioMedia needs a valid PCM frame window.` / `AudioMedia read needs a valid frame window.`                                                                  | Use integer frames inside the borrowed media and a finite project position.                                                                                                                                                                                                                                                                                                                                                                  |
| `Project media clip needs an AudioMedia asset.`                                                                                                                                                                           | Pass an `AudioMedia` returned by a writer or constructed over a valid interleaved float32 Blob.                                                                                                                                                                                                                                                                                                                                              |
| `AudioMediaWriter needs browser OPFS storage.` / `AudioMediaWriter lost captured frames.` / `AudioMediaWriter take does not match captured frames.`                                                                       | Use OPFS on a compatible secure origin, keep ordered recorder chunks and pass its matching `record({ onChunk })` span.                                                                                                                                                                                                                                                                                                                       |
| `AudioMedia is not decoded yet: open the project with openWorkspace so the browser decodes "…".`                                                                                                                          | The project came from `openDawProject`, which does not decode compressed audio (Ogg, MP3, FLAC, ...), and a read or a Workspace reached its clip.                                                                                                                                                                                                                                                                                            | Open the file with `openWorkspace` or `workspace.open`, which decode it with the browser before the song starts.                                         |
| `AudioMediaWriter is closed.` / `AudioMedia is disposed.` / `AudioMedia asset ended before its declared frame count.` / `Project media asset ended before its declared frame count.`                                      | Keep the writer/media alive until saving and playback finish; verify the backing file was not truncated.                                                                                                                                                                                                                                                                                                                                     |
| `AudioMediaWriter needs finite PCM samples.` / `AudioMedia asset has non-finite PCM samples.`                                                                                                                             | Repair invalid sample values in the source take or imported media.                                                                                                                                                                                                                                                                                                                                                                           |
| `AudioMedia peaks need a valid frame window.` / `Workspace media chunk is outside the clip.`                                                                                                                              | Request positive integer frames inside the current clip; refresh the runtime after clip edits.                                                                                                                                                                                                                                                                                                                                               |
| `AudioMediaWriter needs a sample rate and 1–32 channels.` / `AudioMediaWriter needs equal-length PCM channels.`                                                                                                           | Match the writer to the recorder sample rate and channel count, with equal-length chunks.                                                                                                                                                                                                                                                                                                                                                    |
| `Project media asset is missing.` / `Project archive has unsupported media path.` / `Project archive has invalid entry data.`                                                                                             | The media/archive source is incomplete or malformed; keep the original and retry with a valid asset.                                                                                                                                                                                                                                                                                                                                         |
| `Project audio needs a canonical IEEE float32 WAV asset.` / `Project archive has duplicate or unsafe paths.` / `Project archive is incomplete.`                                                                           | Use a complete ZIP with safe unique paths and canonical float32 WAV assets for streamed import.                                                                                                                                                                                                                                                                                                                                              |
| `Project has unsupported … metadata.`                                                                                                                                                                                     | A nonempty metadata field outside Title cannot be preserved; keep the original file until the model supports it.                                                                                                                                                                                                                                                                                                                             |
| `Project portable ZIP needs at most 65535 entries.` / `Project portable ZIP entry exceeds 4 GiB.` / `Project portable ZIP exceeds 4 GiB.`                                                                                 | The streaming writer uses classic ZIP; split the project or add ZIP64 support before writing a larger archive.                                                                                                                                                                                                                                                                                                                               |
| `Project portable ZIP needs unique safe paths.` / `Project portable ZIP source size changed.` / `Project portable ZIP source changed while saving.` / `Project portable ZIP was cancelled.`                               | Keep entry names unique and media immutable until the two-pass save finishes; retry after cancellation.                                                                                                                                                                                                                                                                                                                                      |
| `Project WAV media entry needs a valid frame window.` / `Project WAV media entry needs a valid frame window and stereo pair.`                                                                                             | Use frames inside a live `AudioMedia` asset and a valid packed stereo pair.                                                                                                                                                                                                                                                                                                                                                                  |
| `Workspace audio fallback tail must be from 0 to 60 seconds.` / `Workspace audio fallback missed the project start or end.`                                                                                               | Use a finite tail within range and retry; a missed start or end means the render did not cover the project.                                                                                                                                                                                                                                                                                                                                  |
| `Workspace audio fallback could not start an offline render of … seconds: …`                                                                                                                                              | The browser refused the render's buffer (Chromium: about 3.1 hours at 48 kHz). Export a shorter project or tail.                                                                                                                                                                                                                                                                                                                             |
| `Workspace audio fallback has unresolved devices: …` / `Workspace audio fallback lost audio frames during the project; retry the export.` / `Workspace audio fallback was cancelled.`                                     | Resolve and load every WebCLAP bundle and retry, or cancel with `AbortSignal`.                                                                                                                                                                                                                                                                                                                                                               |
| (warning) `Track "…" needs … samples of latency compensation, more than the 1 second limit: its compensation is clamped to 1 second.`                                                                                     | In `workspace.cells.warnings`: a plug-in or effect on another track reports more than 1 s of latency, so this track is aligned only up to 1 s and plays early by the rest. Shorten the latency, or accept the offset. Offline renders stop on it.                                                                                                                                                                                            |
| `Project arrangement refers to an unknown track.`                                                                                                                                                                         | Repair the lane's `track` reference and project structure.                                                                                                                                                                                                                                                                                                                                                                                   |
| `Project has unsupported automation target.` / `Project has unsupported automation interpolation.`                                                                                                                        | This slice reads track-volume points with `linear` or `hold` interpolation.                                                                                                                                                                                                                                                                                                                                                                  |
| `Project beat needs a finite non-negative value.` / `Project time needs finite non-negative seconds.`                                                                                                                     | A tempo-map query (`bpmAtBeat`, `beatToSeconds`, `secondsToBeat`) received a negative or non-finite value.                                                                                                                                                                                                                                                                                                                                   | Pass finite, non-negative beats or seconds.                                                                                                              |

`openDawProject(...).warnings` are non-fatal fidelity notices. An invalid or missing Audiorective private entry causes a warning and a standard-XML fallback for affected audio and MIDI clips.
