---
title: "DAW: Files and Exchange"
---

In this lesson you save a song, open it again, and share it. Along the way you learn how the project keeps time, how to record a long take without running out of memory, and how to hand audio and MIDI to other programs.

**Before you start:** you have a `Project` and a running `Workspace`, as in [The Live Workspace](./daw-workspace.md). Each step builds on the one before.

## Save and reopen a project

A song lives in a `Project`. Saving turns it into the bytes of a `.dawproject` file, and opening turns those bytes back into a `Project`. Here we make a small song with one MIDI take and one audio take, save it, and open it again:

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

Check `warnings` after you open a file. It is empty for a file this package wrote, and it names anything another program put in the file that the project cannot play.

Notice the two different numbers that place the clips: the MIDI take sits at beat 2, the audio take at 1 second. The next section explains why.

### Tempo and arrangement time

A song has two clocks. **Beats** follow the music: when the tempo changes, a beat lasts longer or shorter. **Seconds** follow the wall clock. MIDI clips live in beats, so they speed up and slow down with the tempo. Audio clips live in seconds, because a recording cannot change speed by itself.

`project.tempoMap` converts between the two. Try a tempo change and see where beat 8 lands:

```typescript
project.setTempoChanges([{ beat: 4, bpm: 60 }]); // 120 BPM until beat 4, then 60 BPM
await workspace.flush();
project.tempoMap.beatToSeconds(8); // 6 seconds
project.tempoMap.secondsToBeat(4); // beat 6
project.tempoMap.snapSeconds(4.4); // 4 seconds, the nearest beat
```

The playhead (`workspace.position`), `seek` and markers also use seconds. If you want a MIDI clip that ignores the tempo, see [MIDI clips in seconds](./daw-arrange.md#midi-clips-in-seconds).

**Watch out:** a recorded take remembers when it was captured, but the project does not use that to place it. You always pass the position yourself.

## Long audio takes and media ownership

A five-minute stereo take is about 100 MB in memory. Instead of holding it, stream it to disk while it records. `createOpfsAudioMediaWriter` writes the chunks to the browser's private file storage, and `addAudioMediaClip` places the finished take:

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

The clip now reads its audio from disk. To draw its waveform, ask the media for the peaks of the clip's own range:

```typescript
import { mountWaveform } from "@audiorective/widgets/waveform";

const clip = project.tracks.flatMap((track) => track.clips).find((clip) => clip.id === clipId);
if (clip?.kind === "audio" && clip.media) {
  const data = await clip.media.peaks(clip.startFrame, clip.frameCount);
  const waveform = mountWaveform(container, { data });
  // Dispose this view when removing it; it does not own clip.media.
}
```

**Watch out:** a saved file keeps only the part of each recording that its clip plays. If you trim a clip and save, the trimmed-off audio is gone after reopening. Keep the original recording if you may want it back.

Saving also needs care with big songs. `saveDawProject` and `saveWorkspace` build the whole file in memory. For a long take or a large song, stream into a file instead with `saveWorkspaceTo` or `saveDawProjectTo`. A song whose audio lives on disk must be saved through the Workspace, because only the Workspace can read that audio. To open a picked file, pass it to `openWorkspace` (or `openDawProjectBlob` for a project alone).

## Render a session, export WAV

Rendering plays the song faster than real time into memory, so you can save it as a WAV. `renderSession` plays Session scenes back to back; the list can repeat a scene, like a verse played twice. Then `encodeWav` (see [Encode WAV](./core-pcm.md#encode-wav)) makes the file:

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

To bounce part of the arrangement instead, use `renderMixRange`. It returns `audio` the same way.

## A render passes a missing effect dry

Sometimes a song names an effect, a plug-in or a generator that this app does not have. A render then does what live playback does: it plays the track without that effect, and lists each gap in its `warnings`. Tell the person that the render is missing that effect. Plug-ins and generators are different: without them the sound would be wrong, so the render refuses. The full picture:

| Missing piece                                                                                                                                                 | Live playback                                                     | `renderMixRange`, `renderStems`, `renderSession`                                                                           | `exportAudioFallbackTo`                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| A custom effect with no definition in `WorkspaceOptions.effects`, a `create` that fails, an effect that fails to load, or an automation lane it cannot follow | The slot passes dry audio; one line in `workspace.cells.warnings` | Same: the slot passes dry, and the line comes back in the result's `warnings` (once, even when the render took two passes) | Refuses with `Workspace audio fallback has unresolved devices: …` |
| A WebCLAP device with no bundle, a different CLAP ID in its bundle, or a bundle that fails to load                                                            | The device is skipped; one line in `cells.warnings`               | Refuses with `… has unresolved devices: …`, because the audio would silently lack the plug-in                              | Refuses                                                           |
| A track's generator that `WorkspaceOptions.generators` does not list                                                                                          | The track plays its clips only; one line in `cells.warnings`      | Refuses with `… has unresolved devices: …`                                                                                 | Refuses                                                           |

The audio backup (`exportAudioFallbackTo`) always refuses, because it promises a complete copy of the sound. Give the Workspace what is missing and export again.

## Exchange with other DAWs

Other programs speak MIDI files, WAV files and `.dawproject` files. Each function below takes bytes and returns bytes, so you read the user's file and save the result with your own code.

### MIDI files

`importMidiFile` turns a MIDI file into tracks, as one step that `project.undo()` can take back. `exportMidiFile` writes the song's MIDI tracks as they play:

```typescript
import { exportMidiFile, importMidiFile } from "@audiorective/daw/project";

const { tracks, tempoMapUsed, warnings } = importMidiFile(project, new Uint8Array(await file.arrayBuffer()));
// project.undo() removes the tracks and restores the tempo map in one step.
const blob = new Blob([exportMidiFile(project)], { type: "audio/midi" });
```

### Audio files in

`importAudioFiles` adds one track and one clip per audio file, as one undoable step. Each file is converted to the Workspace's sample rate. New tracks change the audio graph, so call `await workspace.sync()` before you play.

### Stems out

Stems are one audio file per track, for mixing somewhere else. `renderStems` renders them, plus the full mix, without touching playback:

```typescript
import { encodeWav } from "@audiorective/core";
import { renderStems } from "@audiorective/daw/runtime";

declare function save(name: string, blob: Blob): void; // your download helper
const result = await renderStems(workspace, { tailSeconds: 3 });
if (result.status === "rendered") for (const { name, audio } of result.stems) save(`${name}.wav`, encodeWav(audio, { bitDepth: 24 })); // result.mix, result.sampleRate, result.durationSeconds
```

### What is kept and what is lost

No format carries everything. Check this table before you choose one:

| Path          | Kept                                                                                                                                                             | Lost                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| MIDI file in  | Track names, notes, channels, velocity, controllers, pedal, pitch bend, program, tempo changes, time signatures                                                  | Sysex, lyrics and text, key signatures, SMPTE time, format 2 |
| MIDI file out | Track names, notes, channels, controllers, controller lanes, pitch bend, program, the song's tempo and meter map, clip windows, loops and linked clips as played | Audio, Session clips, mixer settings, devices, clip names    |
| Audio in      | Sample-aligned PCM, leading silence, channel count                                                                                                               | Original sample rate (resampled), file metadata              |
| Stems out     | Per-track audio with its own chain, equal start and length                                                                                                       | Send returns (mix only), bus stems                           |

## File contents and fidelity

The `.dawproject` format lets other DAWs open your song. Before you share one, do two things:

1. Call `portabilityReport(project, workspace.cells.warnings.value)`. It lists the plug-ins (CLAP IDs) another DAW needs and what it will not get.
2. Write an audio backup with `exportAudioFallbackTo`: a `mix.wav` and one WAV per track. If the other DAW cannot play something, the person still has the sound.

Plug-ins travel as their settings, not as the plug-in itself: save with `saveWorkspace` so their live state is captured, and the other DAW needs its own copy of each plug-in. Files from other DAWs open here too. Anything this package cannot play stays in the file, comes back unchanged when you save, and is named in `warnings`.

[DAWproject support](./dawproject-support.md) lists every part of the format and what was tested in Bitwig, Cubase and Studio One.

## What you learned

- A song is a `Project`; `.dawproject` bytes save and reopen it, and `warnings` tells you what came back.
- MIDI lives in beats and audio in seconds; `tempoMap` converts.
- Long takes stream to disk, and big songs stream into a file.
- Renders turn the song into WAV, and missing effects are reported, not hidden.
- MIDI files, audio files and stems move material in and out; a portability report and an audio backup protect what you share.

Next: [Arranging Clips](./daw-arrange.md) shows how to edit, loop and stretch the clips you just saved.
