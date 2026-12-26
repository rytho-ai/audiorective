---
title: "DAW: Files and Exchange"
---

Save a project, reopen it, keep long recordings out of memory, render audio, and move songs in and out as files.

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

A MIDI clip is placed in **beats**, and an audio clip in project **seconds**. A `MidiTake` already holds its notes in beats, so nothing is converted. The capture positions on a take (`startFrame`, `startTime`) are absolute context times. `Project` does not use them to place a clip, so pass the position yourself.

### Save in the browser and reopen

To keep a song across page reloads, store the bytes from `saveWorkspace` in IndexedDB and pass them to `workspace.open`. The song comes back with its tracks, clips, notes, mixer, effects, automation and audio, so there is no state to copy by hand. Clip and track IDs stay the same.

```ts
import { Project } from "@audiorective/daw/project";
import { Workspace } from "@audiorective/daw/runtime";

let project = new Project({ bpm: 120 });
const workspace = await Workspace.create(context, project);
let selectedClipId: string | undefined;

// The file reader and writer download on the first save or open, not with the page.
const daw = () => import("@audiorective/daw");

type SavedSong = { file: Uint8Array; selectedClipId?: string; position: number; loop: typeof workspace.loop.cells.region.value; looping: boolean };

function songStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open("my-daw", 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("songs");
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const transaction = opening.result.transaction("songs", mode);
      const request = run(transaction.objectStore("songs"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    };
  });
}

async function save(key: string) {
  const { region, enabled } = workspace.loop.cells;
  const view = { selectedClipId, position: workspace.position, loop: region.value, looping: enabled.value };
  const { saveWorkspace } = await daw();
  const song: SavedSong = { file: await saveWorkspace(workspace), ...view };
  await songStore("readwrite", (store) => store.put(song, key));
}

async function reopen(key: string): Promise<boolean> {
  const song = await songStore<SavedSong | undefined>("readonly", (store) => store.get(key));
  if (!song) return false;
  await daw(); // workspace.open reads files through this entry
  await workspace.open(song.file);
  project = workspace.project; // the song is a new Project
  selectedClipId = song.selectedClipId;
  if (song.loop) workspace.loop.setRegion(song.loop);
  workspace.loop.setEnabled(song.looping);
  workspace.seek(song.position);
  return true; // now redraw from `project`
}
```

- Import `Project` and `Workspace` from `daw/project` and `daw/runtime` in the page. A static import from `@audiorective/daw` puts the file code back in the first download.
- Selection, loop, playhead and undo history are not in the file. The example stores the first three beside it. Undo starts empty after reopening.
- `localStorage` holds only a few megabytes of text, too little for audio. A file always includes its audio, so save long songs on request instead of after every edit.

See [File > Open in a running app](./daw-workspace.md#file--open-in-a-running-app) for what `workspace.open` keeps.

### Tempo and arrangement time

`Workspace.position`, `seek`, audio clips, markers and volume automation use project seconds. MIDI clips use beats, unless a clip is made `timeBase: "seconds"` (see [MIDI clips in seconds](./daw-arrange.md#midi-clips-in-seconds)). `Project.tempoMap` converts between the two, and `project.meterMap` does the bar arithmetic.

```typescript
project.setTempoChanges([{ beat: 4, bpm: 60 }]); // 120 BPM until beat 4, then 60 BPM
await workspace.flush();
project.tempoMap.beatToSeconds(8); // 6 seconds
project.tempoMap.secondsToBeat(4); // beat 6
project.tempoMap.snapSeconds(4.4); // 4 seconds, the nearest beat
```

When the tempo changes, MIDI clips move and stretch with it, and audio clips stay where they are in seconds. The live Workspace's clock counts bars through the Project's time signature changes, and follows an edit made while playing. See [Bars and time signature changes](./clock.md#bars-and-time-signature-changes).

## Long audio takes and media ownership

For recordings stored on a server, keep the sample rate, channel count and frame count alongside each URL. [Build the timeline while downloads run](./daw.md#play-while-recordings-download) with a promised PCM blob per recording. Clips that use different windows of one recording can share the same `AudioMedia`.

For a long take, stream the recorder's chunks to an OPFS-backed writer (`createOpfsAudioMediaWriter`) instead of holding the take in memory. Then add the returned `AudioMedia` with `addAudioMediaClip`:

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

To draw a clip's waveform, read the peaks of the clip's own frame range. Re-read the clip from `project.tracks` after a split, a trim or a reopen:

```typescript
import { mountWaveform } from "@audiorective/widgets/waveform";

const clip = project.tracks.flatMap((track) => track.clips).find((clip) => clip.id === clipId);
if (clip?.kind === "audio" && clip.media) {
  const data = await clip.media.peaks(clip.startFrame, clip.frameCount);
  const waveform = mountWaveform(container, { data });
  // Dispose this view when removing it; it does not own clip.media.
}
```

For a file-backed take, a saved file keeps only the part each clip plays. After reopening, audio outside that part is gone, so keep the original recording if you may want to untrim later. A recording held in memory is saved whole.

`saveDawProject` and `saveWorkspace` build the whole file in memory. For a long take or a large song, stream into a file with `saveWorkspaceTo` or `saveDawProjectTo`. A song with file-backed audio must be saved through the Workspace, because `saveDawProject` cannot read that audio. Reopen from a `Blob` or `File` with `openWorkspace`, or with `openDawProjectBlob` for a project alone.

## Render a session, export WAV

`renderSession` renders Session scenes back to back, offline, through the same mix as `renderMixRange`. The scene list is in play order and may repeat. `encodeWav` (see [Encode WAV](./core-pcm.md#encode-wav)) turns the result into a file:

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

`renderMixRange` returns its `audio` the same way, so a range of the arrangement bounces the same way.

## A render passes a missing effect dry

Each render builds its own Workspace from the live one's settings, so it meets the same missing pieces. They behave like this:

| Missing piece                                                                                                                                                 | Live playback                                                     | `renderMixRange`, `renderStems`, `renderSession`                                                                           | `exportAudioFallbackTo`                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| A custom effect with no definition in `WorkspaceOptions.effects`, a `create` that fails, an effect that fails to load, or an automation lane it cannot follow | The slot passes dry audio; one line in `workspace.cells.warnings` | Same: the slot passes dry, and the line comes back in the result's `warnings` (once, even when the render took two passes) | Refuses with `Workspace audio fallback has unresolved devices: …` |
| A WebCLAP device with no bundle, a different CLAP ID in its bundle, or a bundle that fails to load                                                            | The device is skipped; one line in `cells.warnings`               | Refuses with `… has unresolved devices: …`, because the audio would silently lack the plug-in                              | Refuses                                                           |
| A track's generator that `WorkspaceOptions.generators` does not list                                                                                          | The track plays its clips only; one line in `cells.warnings`      | Refuses with `… has unresolved devices: …`                                                                                 | Refuses                                                           |

A dry slot shows up as one sentence in the render's `warnings`, and the MCP `listen` and `export_stems` tools report it too. Tell the person the render is missing that effect. The audio fallback export refuses instead, because it promises a complete backup: give the Workspace the definition and export again.

## Exchange with other DAWs

These functions take and return bytes. None reads a `File` or starts a download, so read the file and save the result with your own code.

### MIDI files

`importMidiFile` adds a Standard MIDI File's tracks as one undoable edit. `exportMidiFile` writes the song's MIDI tracks as the Workspace plays them. Both are pure and come from `@audiorective/daw/project`.

```typescript
import { exportMidiFile, importMidiFile } from "@audiorective/daw/project";

const { tracks, tempoMapUsed, warnings } = importMidiFile(project, new Uint8Array(await file.arrayBuffer()));
// project.undo() removes the tracks and restores the tempo map in one step.
const blob = new Blob([exportMidiFile(project)], { type: "audio/midi" });
```

### Audio files in

`importAudioFiles` adds one track and one clip per file, as one undoable edit, resampled to the Workspace's sample rate. The new tracks join a running Workspace by themselves; `await workspace.flush()` waits until they are in it.

### Stems out

`renderStems` renders each track and the full mix offline, without touching playback:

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

A `.dawproject` file is a ZIP of standard XML and WAV audio. Audiorective adds a private `audiorective/` folder for what the standard has no place for, such as note IDs, plug-in bundle locations and sampler audio.

- Before you share a song, call `portabilityReport(project, workspace.cells.warnings.value)` to see what another DAW will not get. `exportAudioFallbackTo` writes an audio backup: a `mix.wav` and one WAV per track.
- To keep plug-ins, save with `saveWorkspace`, which captures their live state. Another DAW needs its own copy of each plug-in.
- Files from other DAWs open too. What the model cannot play stays in the file, comes back unchanged on save, and is named in a warning when the file opens.

[DAWproject support](./dawproject-support.md) lists every part of the format, how it is read and written, and what was checked in Bitwig, Cubase and Studio One.
