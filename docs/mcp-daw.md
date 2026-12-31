---
title: "MCP: DAW Tools"
---

The tools `mcpTools(workspace)` gives an agent: reading a song, editing it, resolving conflicts and listening.

## Tools

| Tool                 | Input                                                                                                          | Returns                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read_project`       | none                                                                                                           | TOON text of the song, the person's selection, the current `version`, playback state, undo labels and the app's operations (see [The TOON summary](#the-toon-summary))                                                                                                                                                                                                                                   |
| `find`               | `{ type: "clips", name?, trackId?, trackName?, range?, relation? }` or `{ type: "marker", name, occurrence? }` | TOON: `count` and matching clips, or one marker. Ranges are half-open beats; `occurrence` counts from 1                                                                                                                                                                                                                                                                                                  |
| `read_automation`    | `{ trackId }`, `{ clipId }` or `{ deviceId, parameterId }`, `range?`                                           | TOON: `total`, `count` and the points of one curve, in the rows the matching replace operation takes. A curve that does not exist yet comes back with `points: []` and a `note`. A `range` gives part of the curve: replace a curve only with its whole list                                                                                                                                             |
| `read_device_params` | `{ deviceId }`                                                                                                 | TOON: `deviceId`, `version`, `count` and one row per parameter of a WebCLAP device, a built-in effect (`trackId:slotId`) or a generator (`trackId::generator`). Send a row back as `{ type: "setDeviceParameter", deviceId, parameterId: row.id, value, expectedValue: row.value }`. A plug-in no Workspace has loaded yet has no rows                                                                   |
| `read_notes`         | `{ clipId, range? }`                                                                                           | TOON: the clip's `window`, `count`, `hiddenCount` and one row per note; `hidden` marks notes the window or loop does not play. `start` and `duration` are content beats, or seconds on a seconds clip. `detune` and `expression` columns appear when a listed note has them and go back to `addNotes` or `editNotes` unchanged                                                                           |
| `apply_edits`        | `{ expectedVersion, label, ops }`                                                                              | JSON receipt: `status` (`applied`, `noop`, `conflict` or `rejected`), versions, `undoLabel`, what was created, changed and removed, `deviceParameters` (the value each `setDeviceParameter` applied) and `playback` (see [Edits, conflicts and undo](#edits-conflicts-and-undo))                                                                                                                         |
| `run_operation`      | `{ name, args?, expectedVersion? }`                                                                            | JSON: `status` (`applied`, `noop`, or `read` for a read-only query), the operation's `result`, the `version`, `undoLabel`, `playback`                                                                                                                                                                                                                                                                    |
| `undo`               | none (needs `author`)                                                                                          | JSON: `status` `applied` (with `id`, the `undone` label, `changed`/`created`/`removed` and `playback`), `conflict` or `rejected` (`nothing-to-undo`). Undoes this tool set's author's newest edit and leaves other writers' edits                                                                                                                                                                        |
| `select`             | `{ trackId?, clipIds?, openClipId?, noteIds?, notes?, range?, pointer? }` (needs `author`)                     | JSON `{ status: "selected", selection }`: sets this author's own selection, validated against the project; an unknown ID is an error and nothing changes                                                                                                                                                                                                                                                 |
| `listen`             | `{ range, expectedVersion?, trackIds?, audio?, seamBeats?, prerollSeconds?, silenceDb?, minSilenceSeconds? }`  | JSON evidence (below), plus a short WAV when `audio: true` and the app allows it                                                                                                                                                                                                                                                                                                                         |
| `save_as`            | `{ name, expectedVersion? }`                                                                                   | JSON `{ status: "saved", name, bytes, version }`; an error when the app gave no `save` handler                                                                                                                                                                                                                                                                                                           |
| `export_midi`        | `{ name, expectedVersion?, ppq? }`                                                                             | JSON `{ status: "saved", name, bytes, version }`: the MIDI tracks as a Standard MIDI File (see [Exchange with other DAWs](./daw-files.md#exchange-with-other-daws)); an error when the app gave no `save` handler                                                                                                                                                                                        |
| `export_stems`       | `{ name, range?, tailSeconds?, includeMix?, expectedVersion? }`                                                | JSON `{ status: "saved", version, sampleRate, durationSeconds, files }`: each audio and MIDI track as a 24-bit WAV of equal start and length, plus the mix, each handed to `save` as `<name>-<track>.wav` and `<name>-mix.wav`; sends are in the mix only; `warnings` (when present) names each silent stem and why, and `warningEntries` repeats them as `{ code, severity, message }` rows (see below) |

`range` for `listen` is `{ startBeat, endBeat }` or `{ startSeconds, endSeconds }`.

## Clip windows

`read_project` (timeline `clips` and `slotClips`) and `find` give every clip the part of its content that plays, as the flat fields `sourceOffset`, `sourceLength`, `loopStart`, `loopEnd` and `stretchRatio` (see `mcpTools` in the Reference). A MIDI clip's values are content beats and an audio clip's are seconds of the recording. See [MIDI clip windows](./daw-arrange.md#midi-clip-windows).

## Notes beyond twelve tones, and clips in seconds

A note's `pitch` is a 12-TET integer 0-127. Give a note `detune` (cents) for anything between the semitones, and `expression` (`{ pitch?, gain?, timbre? }` curves) for a glide, a swell or a change of tone. `addNotes` and `editNotes` take both (`editNotes`: `detune: 0` clears the detune and `expression: null` the curves), `read_notes` shows them, and an `expression` read from a row goes back unchanged. A rejected field names the rule. The ranges are in [Notes beyond twelve tones](./daw-arrange.md#notes-beyond-twelve-tones).

`addMidiClip` with `timeBase: "seconds"` makes a clip positioned (`atSeconds`) and measured in project seconds, so it does not move when `setTempoChanges` changes the tempo. `read_project`, `find` and `read_notes` show `timeBase`. Moving, resizing, splitting, duplicating and the range edits work on it as on any clip; looping, linking and Session slots are rejected with an error that says why (see [MIDI clips in seconds](./daw-arrange.md#midi-clips-in-seconds)).

## Edit operations

Every edit the core supports is an `apply_edits` operation; what lives outside the core stays an app-registered operation (`defineOperation`, run with `run_operation`). The operations run in order inside one atomic, versioned, single-Undo-step `project.applyEdits`, and `type` is the `Project` or `ProjectSession` method name. A field marked `?` is optional.

| `type`                       | Fields                                                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `copyRange`                  | `range`, `atBeat`, `placement`, `as`                                                                                |
| `moveClip`                   | `clip`, `trackId?`, `position`                                                                                      |
| `resizeClip`                 | `clip`, `start?`, `end?`                                                                                            |
| `setClipSourceRange`         | `clip`, `start`, `end`                                                                                              |
| `setClipName`                | `clip`, `name`                                                                                                      |
| `splitClip`                  | `clip`, `atBeat?`, `atSeconds?`, `as?`                                                                              |
| `duplicateClip`              | `clip`, `atBeat?`, `atSeconds?`, `trackId?`, `linked?`, `as?`                                                       |
| `removeClip`                 | `clip`                                                                                                              |
| `setClipLoop`                | `clip`, `loop`                                                                                                      |
| `setClipWarp`                | `clip`, `warp`                                                                                                      |
| `addMidiClip`                | `trackId`, `atBeat?`, `atSeconds?`, `timeBase?`, `duration`, `notes?`, `sourceOffset?`, `name?`, `linkedTo?`, `as?` |
| `setAudioClipEnvelope`       | `clip`, `gain?`, `fadeIn?`, `fadeOut?`                                                                              |
| `setAudioClipGainAutomation` | `clip`, `points`                                                                                                    |
| `setVolumeAutomation`        | `trackId`, `points`                                                                                                 |
| `setParameterAutomation`     | `deviceId`, `parameterId`, `points`                                                                                 |
| `setControllerLane`          | `trackId`, `expression`, `channel`, `controller?`, `points`                                                         |
| `addNotes`                   | `clip`, `notes`                                                                                                     |
| `removeNotes`                | `clip`, `noteIds`                                                                                                   |
| `editNotes`                  | `clip`, `notes`                                                                                                     |
| `rippleDelete`               | `range`, `crossfade?`                                                                                               |
| `makeClipUnique`             | `clip`                                                                                                              |
| `addTrack`                   | `name`, `kind`, `volume?`, `muted?`, `solo?`, `pan?`, `busRole?`, `color?`, `as?`                                   |
| `removeTrack`                | `trackId`                                                                                                           |
| `setTrackName`               | `trackId`, `name`                                                                                                   |
| `setTrackColor`              | `trackId`, `color`                                                                                                  |
| `moveTrack`                  | `trackId`, `index`                                                                                                  |
| `setTrackVolume`             | `trackId`, `volume`                                                                                                 |
| `setTrackMuted`              | `trackId`, `muted`                                                                                                  |
| `setTrackSolo`               | `trackId`, `solo`                                                                                                   |
| `setTrackPan`                | `trackId`, `pan`                                                                                                    |
| `setTrackRouting`            | `trackId`, `routing`                                                                                                |
| `setTrackEffects`            | `trackId`, `effects`                                                                                                |
| `setEffectSidechain`         | `trackId`, `slotId`, `jack`, `source`                                                                               |
| `setTrackGenerator`          | `trackId`, `generator`                                                                                              |
| `setTrackTuning`             | `trackId`, `tuning`                                                                                                 |
| `setTrackSampler`            | `trackId`, `sampler`                                                                                                |
| `setTrackEffectPreset`       | `trackId`, `preset`                                                                                                 |
| `setTrackMacroValue`         | `trackId`, `macroId`, `value`                                                                                       |
| `setMasterVolume`            | `volume`                                                                                                            |
| `setTuning`                  | `tuning`                                                                                                            |
| `setTitle`                   | `title`                                                                                                             |
| `setTempoChanges`            | `changes`                                                                                                           |
| `setTimeSignatureChanges`    | `changes`                                                                                                           |
| `setMarkers`                 | `markers`                                                                                                           |
| `removeDevice`               | `deviceId`                                                                                                          |
| `moveDevice`                 | `deviceId`, `index`                                                                                                 |
| `setDeviceParameter`         | `deviceId`, `parameterId`, `value`, `expectedValue?`                                                                |
| `addScene`                   | `name?`, `afterSceneId?`, `as?`                                                                                     |
| `renameScene`                | `sceneId`, `name`                                                                                                   |
| `moveScene`                  | `sceneId`, `index`                                                                                                  |
| `removeScene`                | `sceneId`                                                                                                           |
| `duplicateScene`             | `sceneId`, `afterSceneId?`, `as?`                                                                                   |
| `setMidiClip`                | `slot`, `duration`, `notes?`, `sourceOffset?`, `name?`, `as?`                                                       |
| `moveSlotClip`               | `from`, `to`                                                                                                        |
| `clearSlot`                  | `slot`                                                                                                              |
| `copyToSlot`                 | `clip`, `slot`, `linked?`, `as?`                                                                                    |
| `copyToArrangement`          | `slot`, `trackId?`, `atBeat?`, `atSeconds?`, `linked?`, `as?`                                                       |

**Clip selector.** The `clip` field of every operation above is an object, never a bare ID string. It takes exactly one of two forms: `{ clipId: "<id>" }` for an existing timeline or slot clip, or `{ fromCopy: "<as name>", trackId?, trackName?, name? }` for the clips an earlier step made with `as` (the optional fields narrow the match; they are not allowed with `clipId`). Example: `{ type: "moveClip", clip: { clipId: "c1" }, position: { atBeat: 8 } }`.

**Positions.** `atBeat` is project beats (quarter notes from the start), `atSeconds` is project seconds; an operation that takes a position takes `atBeat` or `atSeconds`, and a row giving both is accepted when they name the same moment at the tempo map as it is at that step of the request (within 1e-6 s) and rejected with a `disagree` reason otherwise. A position in beats is converted with that tempo map, so put tempo changes first in `ops`. Note `start`, `sourceOffset` and `setClipLoop` beats are content beats. Volumes, sends and gains are linear gain (0 or more, 1 is unity, no upper limit); `pan` is -1 (left) to 1 (right).

**Selecting clips, tracks and scenes.** `clip` is `{ clipId }` or `{ fromCopy: "<as name>", trackName? }`. A `trackId` or `sceneId` is an ID or `{ fromCopy: "<as name>" }`. An operation that makes something takes `as: "<name>"` (unique in the request); later steps refer to it with `fromCopy`. The receipt fields are in [Edit receipt](./daw-editing.md#edit-receipt).

**Tuning tables.** `setTuning` and `setTrackTuning` take the table `read_project` shows, for example `{ type: "setTuning", tuning: { reference: { key: 60, hz: 261.63 }, period: 1200, degrees: [0, 120, 270, 540, 670, 785, 950] } }`. A table that breaks the rules is refused as `edit-failed` with the rule in the `reason`. [Tuning tables](./daw-arrange.md#tuning-tables) has the mapping.

**Replacing operations.** `setTempoChanges`, `setTimeSignatureChanges`, `setMarkers`, `setVolumeAutomation`, `setParameterAutomation`, `setControllerLane`, `setAudioClipGainAutomation`, `setTrackEffects`, `setTrackEffectPreset` and `setTrackRouting` replace the whole list: read the current one from `read_project` first (a curve of more than 32 points shows only its count and ends there; `read_automation` returns its points). The rows `read_project` shows go back unchanged, and a list equal to the current one is a `noop`. A field an operation does not take is rejected with the allowed list.

**Device parameters.** Read a parameter with `read_device_params`, then send `{ type: "setDeviceParameter", deviceId, parameterId: id, value, expectedValue: <the value read> }`. A built-in effect's `deviceId` is `trackId:slotId` (`read_project` `effectDevices` lists them). A choice row (an effect's `enabled`, a filter's `mode`) takes its label or its index, and automation refuses it. A parameter that a macro drives is refused: set the macro. The rules are on `Project.setDeviceParameter` in the Reference.

**Playback.** Mixer, tempo, marker, clip, scene, device and track edits reach playback (`playback.status` `applied`), and a playing song goes on. `"failed"` means part of the edit could not be applied, such as a new track that cannot be built (`playback.error` says why). `"needs-sync"` only follows a `workspace.sync()` that failed, and lasts until the page runs one that succeeds.

### Coverage: method to operation

Each public method of `Project` and `ProjectSession` either has an operation or is listed here with the reason it has none. The table is generated from the maps in `packages/daw/src/project-edits.ts`. A test enumerates the methods at run time and fails when one is missing from `EDIT_OPERATION_FOR_METHOD` or `EDIT_METHODS_NOT_OFFERED`, and `pnpm check:api-docs` fails when the table differs from the maps.

<!-- edit-coverage -->
<!-- Generated by `node scripts/gen-api.mjs --write`. Edit the EDIT_* maps in packages/daw/src/project-edits.ts, not this block. -->

| Method                               | `apply_edits` operation                                                                                                                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Project.rippleDelete`               | `rippleDelete`                                                                                                                                                                        |
| `Project.moveClip`                   | `moveClip`                                                                                                                                                                            |
| `Project.resizeClip`                 | `resizeClip`                                                                                                                                                                          |
| `Project.setClipSourceRange`         | `setClipSourceRange`                                                                                                                                                                  |
| `Project.setClipName`                | `setClipName`                                                                                                                                                                         |
| `Project.splitClip`                  | `splitClip`                                                                                                                                                                           |
| `Project.duplicateClip`              | `duplicateClip`                                                                                                                                                                       |
| `Project.removeClip`                 | `removeClip`                                                                                                                                                                          |
| `Project.setClipLoop`                | `setClipLoop`                                                                                                                                                                         |
| `Project.setClipWarp`                | `setClipWarp`                                                                                                                                                                         |
| `Project.makeClipUnique`             | `makeClipUnique`                                                                                                                                                                      |
| `Project.addMidiClip`                | `addMidiClip`                                                                                                                                                                         |
| `Project.setAudioClipEnvelope`       | `setAudioClipEnvelope`                                                                                                                                                                |
| `Project.setAudioClipGainAutomation` | `setAudioClipGainAutomation`                                                                                                                                                          |
| `Project.setVolumeAutomation`        | `setVolumeAutomation`                                                                                                                                                                 |
| `Project.setParameterAutomation`     | `setParameterAutomation`                                                                                                                                                              |
| `Project.setControllerLane`          | `setControllerLane`                                                                                                                                                                   |
| `Project.addTrack`                   | `addTrack`                                                                                                                                                                            |
| `Project.removeTrack`                | `removeTrack`                                                                                                                                                                         |
| `Project.setTrackName`               | `setTrackName`                                                                                                                                                                        |
| `Project.setTrackColor`              | `setTrackColor`                                                                                                                                                                       |
| `Project.moveTrack`                  | `moveTrack`                                                                                                                                                                           |
| `Project.setTrackVolume`             | `setTrackVolume`                                                                                                                                                                      |
| `Project.setTrackMuted`              | `setTrackMuted`                                                                                                                                                                       |
| `Project.setTrackSolo`               | `setTrackSolo`                                                                                                                                                                        |
| `Project.setTrackPan`                | `setTrackPan`                                                                                                                                                                         |
| `Project.setTrackRouting`            | `setTrackRouting`                                                                                                                                                                     |
| `Project.setTrackEffects`            | `setTrackEffects`                                                                                                                                                                     |
| `Project.setEffectSidechain`         | `setEffectSidechain`                                                                                                                                                                  |
| `Project.setTrackGenerator`          | `setTrackGenerator`                                                                                                                                                                   |
| `Project.setTrackTuning`             | `setTrackTuning`                                                                                                                                                                      |
| `Project.setTrackSampler`            | `setTrackSampler`                                                                                                                                                                     |
| `Project.setTrackEffectPreset`       | `setTrackEffectPreset`                                                                                                                                                                |
| `Project.setTrackMacroValue`         | `setTrackMacroValue`                                                                                                                                                                  |
| `Project.setMasterVolume`            | `setMasterVolume`                                                                                                                                                                     |
| `Project.setTuning`                  | `setTuning`                                                                                                                                                                           |
| `Project.setTitle`                   | `setTitle`                                                                                                                                                                            |
| `Project.setTempoChanges`            | `setTempoChanges`                                                                                                                                                                     |
| `Project.setTimeSignatureChanges`    | `setTimeSignatureChanges`                                                                                                                                                             |
| `Project.setMarkers`                 | `setMarkers`                                                                                                                                                                          |
| `Project.removeDevice`               | `removeDevice`                                                                                                                                                                        |
| `Project.moveDevice`                 | `moveDevice`                                                                                                                                                                          |
| `Project.setDeviceParameter`         | `setDeviceParameter`                                                                                                                                                                  |
| `ProjectSession.addScene`            | `addScene`                                                                                                                                                                            |
| `ProjectSession.renameScene`         | `renameScene`                                                                                                                                                                         |
| `ProjectSession.moveScene`           | `moveScene`                                                                                                                                                                           |
| `ProjectSession.removeScene`         | `removeScene`                                                                                                                                                                         |
| `ProjectSession.duplicateScene`      | `duplicateScene`                                                                                                                                                                      |
| `ProjectSession.setMidiClip`         | `setMidiClip`                                                                                                                                                                         |
| `ProjectSession.moveClip`            | `moveSlotClip`                                                                                                                                                                        |
| `ProjectSession.clearSlot`           | `clearSlot`                                                                                                                                                                           |
| `ProjectSession.copyToSlot`          | `copyToSlot`                                                                                                                                                                          |
| `ProjectSession.copyToArrangement`   | `copyToArrangement`                                                                                                                                                                   |
| (no single method)                   | `copyRange`: composes `duplicateClip`, `resizeClip`, `splitClip`, `moveClip`, `setMarkers`, `setTempoChanges`, `setVolumeAutomation` and `setParameterAutomation` into one insert     |
| (no single method)                   | `addNotes`: edits the notes a clip holds (`clip.midi.edit`), not a `Project` method                                                                                                   |
| (no single method)                   | `removeNotes`: edits the notes a clip holds (`clip.midi.edit`), not a `Project` method                                                                                                |
| (no single method)                   | `editNotes`: edits the notes a clip holds (`clip.midi.edit`), not a `Project` method                                                                                                  |
| `Project.addAudioClip`               | not offered: needs PCM audio, which JSON cannot carry                                                                                                                                 |
| `Project.addAudioMediaClip`          | not offered: needs file-backed audio media, which JSON cannot carry                                                                                                                   |
| `Project.addMidiTake`                | not offered: takes a recorded `MidiTake` object from the recorder; `addMidiClip` covers JSON notes                                                                                    |
| `Project.applyAudioClipStretch`      | not offered: needs rendered PCM; the app's stretch pipeline calls it                                                                                                                  |
| `Project.addDevice`                  | not offered: needs a plug-in bundle and its state bytes                                                                                                                               |
| `Project.setDeviceState`             | not offered: needs the plug-in's binary state                                                                                                                                         |
| `Project.setTrackPatch`              | not offered: a patch is checked against the app's module catalog, which the Project does not hold; the rack's own verbs (`workspace.patchRack`) make and check each edit              |
| `Project.editPatch`                  | not offered: a patch edit is made and checked by the live rack (`workspace.patchRack`), which hands it here                                                                           |
| `Project.addTrackModulator`          | not offered: a modulator is a module of the app's catalog, which the Project does not hold; the modulators' rack (`workspace.modulationRack`) checks the type and params              |
| `Project.removeTrackModulator`       | not offered: modulators are made and checked by the live rack (`workspace.modulationRack`); the Project verb is the unchecked data path                                               |
| `Project.setTrackModulatorParam`     | not offered: a modulator's param is checked against its module type's range, which the Project does not hold; `workspace.modulationRack(trackId).setParam` checks it                  |
| `Project.editModulation`             | not offered: a modulator edit is made and checked by the live rack (`workspace.modulationRack`), which hands it here                                                                  |
| `Project.setTrackModulation`         | not offered: restores a saved song's modulation as one value; a route's modulator and jack are checked against the app's module catalog by the Workspace                              |
| `Project.addTrackModulationRoute`    | not offered: a route starts at a modulator's output jack, which only the app's module catalog can name; the Workspace reports a route it cannot wire (`workspace.modulationProblems`) |
| `Project.removeTrackModulationRoute` | not offered: routes are made against the app's module catalog; the Project verb is the unchecked data path                                                                            |
| `Project.setTrackModulationDepth`    | not offered: a live direct write of a route's depth (a knob dragged on the route); routes are made against the app's module catalog                                                   |
| `ProjectSession.setAudioClip`        | not offered: needs PCM audio, which JSON cannot carry                                                                                                                                 |
| `Project.applyEdits`                 | not offered: is the tool itself                                                                                                                                                       |
| `Project.edit`                       | not offered: groups code callbacks; `apply_edits` groups JSON operations                                                                                                              |
| `Project.undo`                       | not offered: the separate `undo` tool does this, only with `author`; the person's Undo still undoes an agent's step                                                                   |
| `Project.redo`                       | not offered: history control, not an edit                                                                                                                                             |
| `Project.clearHistory`               | not offered: history control, not an edit                                                                                                                                             |
| `Project.setTrackSendGain`           | not offered: a live direct send-level write (a knob move written while `workspace.suspendAutomation` is held); `setTrackRouting` carries each send's gain                             |
| `Project.trackSidechains`            | not offered: read: `read_project` shows each insert's `sidechain` under `trackEffects`                                                                                                |
| `Project.sidechainSources`           | not offered: read: the tracks an input can take; `setEffectSidechain` refuses a loop with a sentence naming the tracks                                                                |
| `Project.parameterAutomationTarget`  | not offered: read: the track and value range a lane would have; `read_automation` shows a lane                                                                                        |
| `Project.extension`                  | not offered: app data owned by registered extensions; the app offers `defineOperation` operations for it                                                                              |
| `Project.snapshot`                   | not offered: makes a copy, not an edit                                                                                                                                                |
| `Project.dispose`                    | not offered: releases the Project, not an edit                                                                                                                                        |
| `Project.overview`                   | not offered: read: `read_project`                                                                                                                                                     |
| `Project.findClips`                  | not offered: read: `find`                                                                                                                                                             |
| `Project.findMarker`                 | not offered: read: `find`                                                                                                                                                             |
| `Project.extensionSummaries`         | not offered: read: `read_project`                                                                                                                                                     |
| `Project.linkedClips`                | not offered: read: `read_project` shows `linkedTo`                                                                                                                                    |
| `Project.clipRecording`              | not offered: read: audio data, not JSON                                                                                                                                               |
| `Project.clipName`                   | not offered: read: `read_project`                                                                                                                                                     |
| `Project.clipTimeSeconds`            | not offered: read: unit conversion                                                                                                                                                    |
| `Project.clipSpanSeconds`            | not offered: read: unit conversion                                                                                                                                                    |
| `ProjectSession.clipAt`              | not offered: read: `read_project` lists slot clips                                                                                                                                    |
| `ProjectSession.midiClipAt`          | not offered: read: `read_project` lists slot clips                                                                                                                                    |
| `ProjectSession.audioClipAt`         | not offered: read: `read_project` lists slot clips                                                                                                                                    |
| `ProjectSession.sceneBeats`          | not offered: read: derived from the slot clips `read_project` lists                                                                                                                   |

<!-- /edit-coverage -->

## The TOON summary

`read_project` returns a flat TOON view of the project, so a clip list costs one header and one row per clip. "This clip" or "the part I marked" means its `selection` block. Long curves show only their ends, and `read_automation` returns the points; the details are on `mcpTools` in the Reference.

## Edits, conflicts and undo

`apply_edits` takes the operations of `project.applyEdits` (see [Edit a project as one undoable step](./daw-editing.md#edit-a-project-as-one-undoable-step)) with the `version` the agent last read as `expectedVersion`. The undo label is `Agent: <label>`, so the person presses Undo once in the app and the whole agent edit goes.

- `applied`: the edit is in the project. The receipt waits for the running Workspace to apply it, then reports `playback: { status, inPlayback, needsSync, error }`. `inPlayback: true` means it is audible now. Otherwise the agent should say that the edit is not audible yet, with `error` as the reason. `needsSync: true` means a `workspace.sync()` of the page failed, and the edit waits until the page runs one that succeeds.
- `noop`: the edit ran but left the project as it was (for example a volume already at that value); there is no undo step and the receipt says so.
- `conflict`: the person changed the project after the agent read it, or a `setDeviceParameter` carried an `expectedValue` the parameter no longer holds (the `reason` names the current value). Nothing changed and the person's edit is kept. The receipt carries `currentVersion`; the agent calls `read_project` (or `read_device_params`), re-plans and sends again.
- `rejected`: the request is invalid (`code`, `reason`, `opIndex`). Nothing changed.

**Tempo changes travel with a copy.** `copyRange` also copies the tempo changes inside the range, so the copy plays at its own tempo. Report it, for example "the copied chorus repeats its tempo change at beat 56", and do not call the copy tempo-neutral.

**`version` only counts up.** Every song edit, including the person's Undo, produces a new, higher `version`; undo never restores an older number. A mixer value the person moves directly in the app (outside an edit) is not a song edit and leaves `version` unchanged, so an agent edit that sets the same value overwrites the move without a conflict. After an undo, compare content (`read_project` again, or the receipt's `changed` ids), not version numbers, and use the new `version` as `expectedVersion`.

`run_operation` runs one of the app's named operations (the `operations` list in `read_project`, each with its `input` JSON Schema) as one Undo step labelled by the operation itself (the receipt's `undoLabel`). Fields outside the schema, a missing required field or a wrong type return an error that quotes the schema. `status: "noop"` means the project did not change (no undo step). Pass `expectedVersion` to refuse after a human edit. Without `author` an agent has no undo tool: only the person undoes. With `author` the tool set lists `undo` (see [Several writers](#several-writers)).

**App data and queries.** An app's extension data is not shown unless its `defineExtension` has a `summary`: `read_project` then lists `extensions: [{ id, summary }]`, the app's own picture of its data (for a pattern DAW, which pattern sits at which bars and which clip ids). Use it to find the app's concepts instead of guessing from clip names. An operation with `readOnly: true` in `operations` is a query: `run_operation` returns `status: "read"`, the `result` and the current `version`, makes no undo step and never needs `expectedVersion`. See [Extensions](./daw-editing.md#extensions).

## Several writers

`mcpTools(workspace, { author: "drums-agent" })` makes this tool set one named writer next to the person and other agents on the same Project. Every edit and operation it makes is recorded under that author (the `Agent: ` label prefix stays), and two tools join the `edit` category, listed only when `author` is set (an empty `author` throws):

- `undo` takes no arguments and undoes this author's newest edit even when others edited after it (`project.undo({ author })`). Their edits stay. If anything the edit touched was changed since (a note it added, removed or changed, not the other notes of that clip), the result is `status: "conflict"` and nothing changes; with no edit of its own left it is `rejected` with `nothing-to-undo`. The limits of out-of-order undo are in [Several writers on one song](./daw-editing.md#several-writers-on-one-song).
- `select` sets this author's own selection (`selectionFor(project, author)`): `trackId`, `clipIds`, `openClipId`, `noteIds`, `notes` (`{ clipId, noteId }` pairs across any MIDI clips; replaces the whole note selection, and `noteIds` in the result lists the ones in the open clip), `range` and `pointer` (`{ beat, trackId? }`: where the agent is pointing on the timeline, a track lane or the ruler when `trackId` is `null` or left out; beat >= 0), each optional, with `null` or `[]` clearing a field. IDs are checked against the project before anything changes. It never changes the person's selection or the song.

`read_project` keeps the person's selection under `selection` and lists every other named writer's (with its `pointer`) under `selections`, keyed by name; the tool set's own author is left out. `historyEntries` lists the newest 20 steps with their `author`, `side` and `id`. Writers share one project in one page: nothing merges across machines or locks anything.

## Listening

`listen` renders a range of the mix offline (every track, device and effect; playback keeps going) with `renderMixRange` and returns numbers, plus a short WAV when the app allows it. `truePeakDbTP` is the BS.1770-4 true peak and can read above `peakDbFS` when the waveform peaks between samples.

```json
{
  "status": "rendered",
  "version": "…",
  "startSeconds": 4,
  "durationSeconds": 4,
  "peakDbFS": -9.1,
  "truePeakDbTP": -8.4,
  "loudnessLUFS": -22.4,
  "silentSpans": [{ "startSeconds": 6, "endSeconds": 6.5 }],
  "seams": [{ "beat": 16, "hasClick": false, "jump": 0.0021, "localJump": 0.0019 }],
  "historyTruncated": false
}
```

**One track, or a few.** `trackIds` (ids from `read_project`) makes only those tracks sound, so the agent can find which track clicks or is too loud. The numbers measure their sum, as a live solo would sound; the result echoes `trackIds`.

**Warnings with a code.** `listen` and `export_stems` return `warnings` (sentences) and `warningEntries` (`{ code, severity, message }`), from the same code table as [Warnings with a code](./daw-workspace.md#warnings-with-a-code). Read the sentence to tell the person; branch on `code`.

**Hearing it.** The default is numbers only. Pass `mcpTools(workspace, { listenAudio: { maxSeconds } })` and a call with `audio: true` also returns a short WAV of the start of the range as an MCP audio block. Audio needs the `export` permission too (see Security and permissions); otherwise the result carries numbers and an `audioNote` saying why. The limits are on `McpToolsOptions.listenAudio` in the Reference.

`peakDbFS` and `truePeakDbTP` are `null` for digital silence and `loudnessLUFS` is `null` under 400 ms. `silentSpans` are stretches at least `minSilenceSeconds` (default 0.1) below `silenceDb` (default -60), in project seconds. `seams` check the beats in `seamBeats` for clicks, such as the joins of an edit. A stale `expectedVersion` returns `status: "conflict"`.

## Reference

### DAW tools (`daw/mcp`)

<!-- api: daw/mcp mcpTools McpToolsOptions McpToolCategory MCP_TOOL_CATEGORIES OpSpec EDIT_OP_SPECS opSchema -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/daw. Edit the JSDoc in packages/daw/src, not this block. -->

The tools an agent uses to work on the project a person has open: read it and the person's selection, query it, edit it as one undoable step, run the app's named operations, listen to a range and save. All logic lives here, so any transport can serve them (see `connectMcpBridge` from `@audiorective/mcp/page`). Each tool's `description` is its full contract: the agent reads it in `tools/list`. `read_project` encodes a flat view of `project.overview()` with `@toon-format/toon`: uniform lists such as `clips` become one header and one row per clip. A curve of more than 32 points shows only its `count` and its `first` and `last` position; `read_automation` returns the points. Every position row shows `atBeat` and `atSeconds` at full precision, so a row can be sent back to the operation that replaces the list. The `selection` block is what the person has selected (`selectionFor(project)`); it is not saved, not undoable and does not change `version`. Every clip carries the window of its content that plays as flat fields: `sourceOffset`, `sourceLength` (audio only), `loopStart` and `loopEnd` (empty without a loop) and `stretchRatio` (audio only). A MIDI clip's values are content beats, an audio clip's values are seconds of the recording. `listen` with `trackIds` renders only those tracks as a live solo of them would sound (send returns included, a muted track stays silent, the project's own solo flags are ignored); an id that is not a track returns an error naming it. `listen` and `export_stems` return `warnings` (sentences) and `warningEntries` (`{ code, severity, message }`, same order and count, from the same code table as `workspace.cells.warningEntries`); both are absent when there is nothing to warn about. `data` of a `McpToolResult` never reaches the agent: put every fact the agent must see in `content`. A stale `expectedVersion` returns `status: "conflict"`.

```typescript fragment: generated from the declarations
function mcpTools(workspace: Workspace, options?: McpToolsOptions): readonly McpTool[];
```

```typescript fragment: generated from the declarations
type McpToolsOptions = Readonly<{
  save?: (bytes: Uint8Array<ArrayBuffer>, name: string) => void | Promise<void>;
  labelPrefix?: string;
  author?: string;
  allow?: readonly McpToolCategory[];
  listenAudio?: Readonly<{
    maxSeconds: number;
  }>;
}>;
```

| Member        | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `save`        | Where `save_as` puts the file; the page decides (a download, a file handle, a server). Without it `save_as` returns an error.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `labelPrefix` | Text added to the `Agent: ` prefix of an undo label. Default none.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `author`      | Who this tool set works as (a non-empty name such as "drums-agent"). Every edit, operation and undo made through it is recorded under this author, `undo` takes back only this author's newest edit, and `select` moves this author's own selection. Without it neither `undo` nor `select` is listed. `mcpTools` throws on an empty or non-string author.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `allow`       | The kinds of tool the agent may use; the rest do not appear in the tool list and are refused if called. `read`: queries and `listen`; `edit`: `apply_edits`, and with `author` `undo` and `select`; `export`: `save_as`, `export_midi`, `export_stems`; `operations`: `run_operation` for the app's operations (a `readOnly` operation needs `read` instead). Default: all four, so an existing app keeps working; the origin check and pairing token of `@audiorective/mcp` are what keep other web pages out. Restrict it for an agent that should only look, such as `["read"]`.                                                                                                                                                                                                     |
| `listenAudio` | Let `listen` return sound as well as numbers when the agent asks with `audio: true`: a 16-bit stereo WAV of the start of the rendered range, at most `maxSeconds` long. Default off, because audio is the largest and most private thing a tool can send: it is base64 in a tool result that the agent's model provider receives, and about 192 KB per second at 48 kHz, so the app opts in and picks the length. Returning audio sends the song out of the page like an export does, so it also needs the `export` category in `allow` (the default allows it); an app with `allow: ["read"]` gets the numbers only. When off, `audio: true` returns the numbers and says why audio is not returned. `maxSeconds` must be a finite number greater than 0; `mcpTools` throws otherwise. |

What a tool does, for permission: - `read`: queries that change nothing (`read_project`, `find`, `read_notes`, `read_automation`, `listen`; `listen` returns audio only when `export` is allowed too); - `edit`: changes the open project (`apply_edits`), as one undoable step, and with an `author` also the `undo` of that author's edits and `select` of its own selection; - `export`: sends the song out of the page: files through the app's `save` handler (`save_as`, `export_midi`, `export_stems`) and the audio of `listen` (`audio: true`, with `listenAudio`); - `operations`: the app's own named operations (`run_operation`). An operation marked `readOnly` counts as `read` instead.

```typescript fragment: generated from the declarations
type McpToolCategory = "read" | "edit" | "export" | "operations";
```

Every category, in the order the docs list them.

```typescript fragment: generated from the declarations
MCP_TOOL_CATEGORIES: readonly McpToolCategory[]
```

```typescript fragment: generated from the declarations
type OpSpec = Readonly<{
  summary: string;
  properties: Readonly<Record<string, unknown>>;
  required?: readonly string[];
}>;
```

| Member       | What it does                                                                      |
| ------------ | --------------------------------------------------------------------------------- |
| `summary`    | Plain-language description of this edit operation for the generated tool schema.  |
| `properties` | JSON Schema entries for the operation arguments, excluding the type discriminant. |
| `required`   | Names of required arguments; omitted when every argument is optional.             |

Every apply_edits operation: what it does and its fields. The schema, the description and the field list the daw package enforces must agree (a test checks it).

```typescript fragment: generated from the declarations
EDIT_OP_SPECS: Readonly<Record<ProjectEditOperation["type"], OpSpec>>;
```

The full JSON Schema of one operation object. `apply_edits` does not send it (the tool list stays small; `runProjectEdits` validates every field and names the allowed ones), but tests and tools can use it.

```typescript fragment: generated from the declarations
function opSchema(
  type: string,
  spec: OpSpec,
): {
  type: string;
  description: string;
  properties: {
    type: {
      const: string;
    };
  };
  required: string[];
  additionalProperties: boolean;
};
```

<!-- /api -->
