---
title: "DAW: Files and Exchange"
---

Save a project, reopen it, keep long recordings out of memory, render and export audio, and exchange songs with other DAWs.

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

A MIDI clip is in **beats** (quarter notes); audio clips are placed in project **seconds**. A `MidiTake` already carries its notes in beats from its start, so no tempo conversion happens. `RecordedAudio.startFrame`, `startTime` and `MidiTake.startTime` are absolute AudioContext capture positions, and Project does not infer arrangement placement from them. `Project.tracks`, `tempoMap`, `markers` and `title` are tracked reads: an effect or `useValue` that reads one re-runs after every `Project` edit, and each read returns the current immutable snapshot.

A track-volume curve and a clip gain curve use `"linear"` and `"hold"` points. In a `.dawproject` file the point after it carries that shape as its `interpolation` (the value arrives that way, as Bitwig Studio reads it), and the codec converts both ways.

### Tempo and arrangement time

`Workspace.position`, `seek`, audio clips, markers and track-volume automation use **project seconds**. MIDI clips use **beats**, unless a clip is made `timeBase: "seconds"` (see [MIDI clips in seconds](./daw-arrange.md#midi-clips-in-seconds)). `Project.tempoMap` converts between the two.

`project.meterMap` does the bar arithmetic that does not depend on tempo. The live Workspace's clock counts bars (`"1m"` quantization) in the starting signature; the later changes are in the Project, not the clock.

```typescript
project.setTempoChanges([{ beat: 4, bpm: 60 }]); // 120 BPM until beat 4, then 60 BPM
await workspace.flush();
project.tempoMap.beatToSeconds(8); // 6 seconds
project.tempoMap.secondsToBeat(4); // beat 6
project.tempoMap.snapSeconds(4.4); // 4 seconds, the nearest beat
```

MIDI follows the tempo map: tempo edits stretch its placement, note endpoints and controllers together, while audio clips stay anchored in seconds. DAWproject stores audio in a seconds `Clips` lane and MIDI in a beats `Clips` lane with beat content (`vel` is the note velocity 0..1), plus beat-based `Arrangement/TempoAutomation` with `hold` points. The importer also accepts a seconds-unit MIDI lane from another application and converts it to beats through the file's tempo map. It rejects unsupported tempo curves rather than dropping them.

## Long audio takes and media ownership

For a long take, stream `AudioRecorder` chunks to an `AudioMediaWriter` backed by browser OPFS (`createOpfsAudioMediaWriter`), then add the returned `AudioMedia` to `Project`. DAWproject export writes each clip's retained audio window to its WAV entry. After reopening, that entry is the clip's available source: audio outside the exported window is absent, and split clips do not retain a shared full-take asset. Keep the original recording separately if later untrimming beyond those exported windows is required.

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

`AudioMedia.peaks` resolves to `{ min, max, duration }`. Pass that complete summary directly to the waveform; its `peaks` alternative takes a `Float32Array`, not another summary object. Read the frame range from the clip: `clip.media`, `clip.startFrame` and `clip.frameCount` are direct fields, not nested under `source`. Re-read the current clip from `project.tracks` after a split, trim or reopen:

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

`saveDawProject` and `saveWorkspace` build the whole ZIP in memory. For a long take or a large song, write straight into a picked file with `saveWorkspaceTo(workspace, writableStream)` or `saveDawProjectTo(project, writableStream)`. A song with file-backed audio cannot use `saveDawProject`; `saveWorkspace` reads such audio into memory itself. Reopen from a `Blob` or `File` with `openWorkspace(context, blob, options)` for a running workspace, or `openDawProjectBlob(blob)` for a project alone.

## Render a session, export WAV

`renderSession` renders Session scenes offline, back to back, through the same mix as `renderMixRange`. `scenes` is a list of scene IDs in play order and may repeat (`[b, b, b, b]`, `[a, a, b, c]`).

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

## A render passes a missing effect dry

A render builds a Workspace of its own from the live one's `deviceOptions`, so it meets the same missing pieces live playback meets. Each case behaves as follows.

| Missing piece                                                                                                                                                 | Live playback                                                     | `renderMixRange`, `renderStems`, `renderSession`                                                                           | `exportAudioFallbackTo`                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| A custom effect with no definition in `WorkspaceOptions.effects`, a `create` that fails, an effect that fails to load, or an automation lane it cannot follow | The slot passes dry audio; one line in `workspace.cells.warnings` | Same: the slot passes dry, and the line comes back in the result's `warnings` (once, even when the render took two passes) | Refuses with `Workspace audio fallback has unresolved devices: …` |
| A WebCLAP device with no bundle, a different CLAP ID in its bundle, or a bundle that fails to load                                                            | The device is skipped; one line in `cells.warnings`               | Refuses with `… has unresolved devices: …`, because the audio would silently lack the plug-in                              | Refuses                                                           |
| A track's generator that `WorkspaceOptions.generators` does not list                                                                                          | The track plays its clips only; one line in `cells.warnings`      | Refuses with `… has unresolved devices: …`                                                                                 | Refuses                                                           |

`result.warnings` on `renderMixRange` and `renderSession` holds one sentence per dry slot, for example `Track "Lead" insert "fuzz": effect "myapp.fuzz" has no definition in this Workspace.`; on `renderStems` it follows the silent-stem sentences. The MCP `listen` tool and `export_stems` report them too. Tell the person: the render is the song without that effect. The audio fallback export promises a complete backup of what the song sounds like, so it keeps refusing instead of delivering a file that quietly lacks an effect; give the Workspace the definition and export again.

## Exchange with other DAWs

Four functions move material in and out as plain files. None reads a `File` itself or starts a download: pass bytes (`new Uint8Array(await file.arrayBuffer())`) and hand the result to your own save code.

### MIDI files

`importMidiFile(project, bytes, { tempo? })` (pure, `@audiorective/daw/project`) adds the tracks of a Standard MIDI File as one undoable edit, and `exportMidiFile(project, { ppq?, runningStatus? })` (pure) returns a format 1 file of the song's MIDI tracks as the Workspace plays them. Controllers, pedal, pitch bend, program changes and pressure go into the clip as events with their raw bytes and play back with the clip.

```typescript
import { exportMidiFile, importMidiFile } from "@audiorective/daw/project";

const { tracks, tempoMapUsed, warnings } = importMidiFile(project, new Uint8Array(await file.arrayBuffer()));
// project.undo() removes the tracks and restores the tempo map in one step.
const blob = new Blob([exportMidiFile(project)], { type: "audio/midi" });
```

### Audio files in

`await importAudioFiles(workspace, files, { atBeat? })` (`@audiorective/daw/runtime`) adds one audio track and one clip per file as one undoable edit. WAV files are read directly; other formats go through the browser's decoder. Every file is then resampled to the Workspace's sample rate, frame 0 to frame 0.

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

### What is kept and what is lost

| Path          | Kept                                                                                                                                                             | Lost                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| MIDI file in  | Track names, notes, channels, velocity, controllers, pedal, pitch bend, program, tempo changes, time signatures                                                  | Sysex, lyrics and text, key signatures, SMPTE time, format 2 |
| MIDI file out | Track names, notes, channels, controllers, controller lanes, pitch bend, program, the song's tempo and meter map, clip windows, loops and linked clips as played | Audio, Session clips, mixer settings, devices, clip names    |
| Audio in      | Sample-aligned PCM, leading silence, channel count                                                                                                               | Original sample rate (resampled), file metadata              |
| Stems out     | Per-track audio with its own chain, equal start and length                                                                                                       | Send returns (mix only), bus stems                           |

## File contents and fidelity

The ZIP contains standard `project.xml` (Arrangement, and `Scenes` when the song has scenes), `metadata.xml`, `audio/*.wav`, `audiorective/sampler/<track>/<zone>.wav` for the samples of [saved samplers](./daw-workspace.md#sampler-saved-in-the-song) and, for WebCLAP devices, `plugins/*.bin`. Standard XML holds track/channel structure, `ClapPlugin` identity and `State` references, clip positions, notes, controller points, initial tempo and optional beat-based step-tempo automation, time signature, volume automation, arrangement markers, and channel mute/pan/solo. `audiorective/host.json` maps a CLAP device to a WebCLAP bundle URL; this is an Audiorective locator, not a portable DAWProject property. `audiorective/state.json` holds note IDs, the next generated project ID and the original ordered MIDI messages. Its fingerprint covers the clip's unit and standard note/control content; the MIDI details of a version 1 or 2 sidecar never attach to a clip, so such a file opens from standard XML with a warning (its audio details still apply). Its `version` is also the format marker for a point's `interpolation`: below 4 it is the model's `shape` (how the value leaves the point, written by earlier builds for volume automation and clip gain), and from 4, like in a file with no sidecar or from another application, it is how the value arrives at the point (Bitwig Studio's meaning); a file of an earlier version whose `Application` is Audiorective is converted when opened, and a save always writes version 5, which keeps each track's effect macros under `effectMacros` (a sidecar that holds them under `rackMacros` is still read). If another application changes that content or removes the private entry, `openDawProject` rebuilds from standard XML and returns a warning. Audio sidecar data follows the XML audio ID and asset path, so reordering clips keeps gain and ID attached to the original audio.

For plug-in round trips, use `saveWorkspace(workspace)` to capture the live patch. The portable part of DAWProject is the CLAP ID and state bytes; `audiorective/host.json` is the private lookup needed to find browser `module.wasm`. Another DAW needs its own matching CLAP binary, and may drop the private bundle locator when saving.

Call `portabilityReport(workspace.project, workspace.cells.warnings.value)` (from `@audiorective/daw/dawproject`) before sharing. For an audible companion, call `await exportAudioFallbackTo(workspace, writableStream, { tailSeconds: 1, signal, onProgress })` (from `@audiorective/daw/runtime`), which renders a separate runtime offline from project time zero and writes a ZIP with `mix.wav` and per-track `tracks/<id>.wav`.

`openDawProject` and `openDawProjectBlob` open files this package wrote and files other applications wrote. The model carries regular tracks, submix and effects buses, post-fader sends, second-based audio and beats- or seconds-based MIDI clips (seconds convert to beats on open) with windows, loops and fades, linked MIDI clips, CLAP devices, Audiorective Filter, Delay and EQ inserts, controller points, track volume automation, arrangement markers in seconds, Session scenes and slots, channel mute/pan/solo, master volume, fixed or step tempo, time signature, and WAV audio in 8, 16, 24 and 32-bit integer or 32 and 64-bit float. The MIDI writer accepts note on/off, control change, pitch bend, program change, channel pressure and polyphonic key pressure; other messages fail on save.

Everything else in a file is kept, not rejected. When the file comes from another application, or holds content the model has no field for (a folder track, a Vst3 plug-in, tempo ramps, automation lanes, warped audio, a disabled clip, `color` on anything but a track, `comment`, other `MetaData` fields), `openDawProject` returns a warning that names each kind (`Kept in the file unchanged, not played or edited: ...`) and the next save writes **only what the project changed since it was opened** into the file's own XML: a moved clip changes that clip's `time` and nothing else, and the other tracks, scenes, plug-in presets, IDs and the other application's name come back as they were. A save with no edit leaves `project.xml` the same tree (the same elements, attributes and order), every other archive entry byte for byte, and adds one `audiorective/` sidecar entry; `metadata.xml` is written again with the same content. A change the file cannot take (tempo steps in a file whose tempo ramps, beat-based markers, a Session clip into a slot that holds a clip the model does not carry) is refused on save with an error that names the cause. What is kept and not played is silent in Audiorective: a Vst3 effect, a pre-fader send or a stretched clip is not heard. The full element-by-element table, with what each row was verified by, is [DAWproject support](/docs/dawproject-support/). Bitwig Studio 6.1.7 opens the files this package writes, and this package reads a file edited in Bitwig and exported back (moved clip, changed note, mute, volume, and every tempo, meter, marker, scene, loop, window, gain, fade and trim value equal); Bitwig does not keep this package's `audiorective/` sidecar folder, so extension data and device state stored there do not survive a trip through Bitwig. Cubase and Studio One files were read, not opened in the application.

**Audio clips in Bitwig's form.** Bitwig writes every audio clip as an outer `Clip` (place, length, name, fades; `playStart` in beats) around a `Clips` with one inner `Clip` that holds the `Audio` directly, in a `Lanes` with a gain `Points`, or in a `Warps`. The reader takes such a clip as an ordinary audio clip when the audio runs at its original speed: the inner clip's `playStart` and `playStop` are the part of the file in seconds, the outer clip's `time` and `duration` (beats are converted through the tempo map, so a clip across a tempo change keeps its seconds) and its fades are the clip's, and a flat gain curve is the clip gain. With `Warps` the points must be the identity: at the clip's start and end and at every tempo change inside it, audio seconds advance exactly as timeline seconds do, within 1.5 frames of the recording (the slack covers Bitwig's float32 beat values: a 4 s clip at 100 BPM is written as 6.6666669845581055 beats; a real stretch of a few thousandths of a percent is outside it). A loop as long as the clip is no loop. A stretched clip (`Warps` that play the audio faster or slower than the tempo map) is read as a clip with `stretch` (see [Stretched audio from another DAW](./daw-arrange.md#stretched-audio-from-another-daw)): ratio, anchors, the window of the original file, a varispeed placeholder until the Workspace's `stretch` engine renders it, and `Warps` rewritten from the time map on an edit (an unchanged clip keeps its XML). An audio window that is not as long as the clip and has no warp markers is not read, and neither are warp markers that run backwards or do not cover the clip. A moving gain curve of an unstretched clip whose audio starts at the file's start is read into the clip's `gainAutomation` and played; one inside a trimmed or stretched nested clip, a loop that repeats, several nested clips or a nested clip that does not cover the outer one is kept the same way, with its reason. An edit to a clip read this way is written into the same nested form (position and length on the outer and inner clip, the file window, fades, gain, name), and only the values that changed are written; a clip removed, duplicated or split follows the nested form of the file's other clips; a clip whose edit the form cannot say (a loop, a moving gain, other audio) is written in Audiorective's own form instead.

**Studio One.** A PreSonus Studio One 7.0.2 file opens: `<Project version="0.1">` (the label the DAWproject reference library used before 1.0) is read as 1.0 with a warning, the HTML entities of a short fixed table in `metadata.xml` (`&copy;` and the like) are read as their characters (any other entity is an error that names `metadata.xml`), a `Note` without `channel` plays on channel 0 with a warning, and what the model cannot hold stays in the file with a reason: a clip with a note before the start of its content (a negative `time`), volume automation with two points at one time (a step), a clip without `duration`. `pnpm --filter @audiorective/daw probe:studio-one` downloads the public file, checks its hash and prints what it reads.

Every `project.xml` and `metadata.xml` this package writes is validated against the official `Project.xsd` and `MetaData.xsd` in the test suite (the `xmllint-wasm` dev dependency). A public Cubase 14 export ([Steinberg forum](https://forums.steinberg.net/t/import-and-export-of-media-projects-and-dawprojects/1010846), inner `test.dawproject` SHA-256 `b45bdefe6101b58db1aad86757801d816350c9b6c0eb7b9ff5a9f55edea25708`) opens, takes a new clip and writes back its folder track, standalone master channel, EQ devices and presets: after building the daw package, `pnpm --filter @audiorective/daw probe:cubase` downloads the file, verifies its hash and repeats the check; pass a previously downloaded inner `.dawproject` to run offline. The same holds for `probe:studio-one` (a Studio One 7.0.2 export, SHA-256 `d8828597df45c590faa1c73dbfc02cf2aaffc43b924044e73c6a42e0e58675de`; pass the downloaded file to run offline).
