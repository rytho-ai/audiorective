---
title: "DAW: Session and Clip Launcher"
---

A session view: scenes of clip slots that launch on the beat, and a way to record a performance into the arrangement.

## Step Sequencer

`workspace.transport` is the Workspace's Clock: any scheduler, such as an `@audiorective/sequencer` `Sequencer` created with `{ transport: workspace.transport, context: workspace.context }`, can follow Workspace's beats and tempo.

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

`workspace.cells.session` is a [`ClipLauncher`](./launcher.md) over the Project's audio and MIDI tracks, built from `sessionFor(project)`: `session.value.tracks[trackId].clips[i]` is the Session clip of scene `i` on that track, and `workspace.sessionClip(trackId, clipId)` finds the launcher clip of a slot clip by its ID. Launch with the launcher's own commands: `workspace.sessionClip(t, c).launch({ quantize: "4n" })`, `session.value.launchScene([clipA, clipB])` (one boundary for every listed track), `session.value.tracks[t].stop()` (back to Arrangement), `session.value.cancelQueued()`, and read `session.value.playing`, `queued` and each clip's cells. The launcher's [`quantize` cell](./launcher.md#layer-1-tracks-of-buffers) defaults to a bar; set it to `"4n"` for a beat or `"none"` for now.

`session.value.playChain([0, 0, 1, 2])` plays scenes back to back for their lengths and then stops (see [Song chains](./launcher.md#song-chains)).

An app that only plays Session clips, such as a groovebox, sets `workspace.arrangement.value = false` (or `arrangement: false` when creating or opening the Workspace), so a track with nothing launched is silent.

DAWproject stores the Arrangement, the scenes with their slot clips, and media. Session edits replace the Session clips to match, so read `workspace.cells.session.value` inside the effect that uses it.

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
