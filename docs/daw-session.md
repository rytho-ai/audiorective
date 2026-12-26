---
title: "DAW: Session and Clip Launcher"
---

A session view: scenes of clip slots that launch on the beat, and a way to record a performance into the arrangement.

When you copy a [warped audio clip](./daw-arrange.md#warped-audio) into a slot, it follows the song tempo at one steady speed. Use `stretch` to preserve pitch or `repitch` to change pitch with speed. Uneven warp markers apply only in Arrangement. An unwarped slot plays at its original speed.

## Step Sequencer

`workspace.transport` is the Workspace's Clock. Attach your own `StepSequencer` with `workspace.transport.attach(seq)`, and it follows the Workspace's beats and tempo. Route each lane's `output` (or your `onHit` voices) to a mix path of your choice. Call the returned detach function, or `seq.dispose()`, to remove only this sequencer. An attached pattern lives in the app session and is not saved. Clips in the Arrangement belong to the Project and are saved.

## Session scenes and clip slots

The Session grid is part of the song, apart from the Arrangement. It is a list of scenes, and each scene has at most one clip slot per track. `sessionFor(project)` returns the one `ProjectSession` of a Project. It is saved in the file and is undoable.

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

### Capture a clip-grid performance into the arrangement

To keep a Session performance as timeline clips, lay the scenes back to back and copy each slot clip to its scene's start. A clip shorter than its scene repeats until the scene ends, and the last copy is cut there. `sceneBeats` gives each scene's length, so the result lands on the bars `renderSession` renders. The recipe is one Undo step and leaves the grid alone.

```ts
import { sessionFor, type Project } from "@audiorective/daw/project";

/** Place `sceneIds` on the timeline back to back from `startBeat`, as the Session plays them; returns the beat where the last scene ends. */
function captureScenes(project: Project, sceneIds: readonly string[], startBeat = 0): number {
  const session = sessionFor(project);
  const tempo = project.tempoMap;
  // Beats or seconds: a recording ends on a whole frame, so its passes can miss the end of a scene by parts of one. That is not another pass.
  const sliver = 1e-3;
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
          for (let at = cursor; at < end - sliver; at += pass) {
            let copy = session.copyToArrangement(slot, { atBeat: at });
            if (loop) {
              project.setClipLoop(copy.id, null);
              copy = project.setClipSourceRange(copy.id, { start: loop.startBeat, end: loop.startBeat + pass });
            }
            if (at + pass > end + 1e-9) project.resizeClip(copy.id, { end });
          }
        } else if (clip.warp) {
          // A warped clip is measured in beats.
          for (let at = cursor; at < end - sliver; at += clip.duration) {
            const copy = session.copyToArrangement(slot, { atBeat: at });
            if (at + clip.duration > end + 1e-9) project.resizeClip(copy.id, { end });
          }
        } else {
          // Other audio is measured in seconds.
          for (let at = startSeconds; at < endSeconds - sliver; at += clip.duration) {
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

Pass `linked: true` to `copyToArrangement` to make every repeat of a MIDI pattern share its notes, so one edit changes them all. `renderMixRange` over `{ startBeat: 0, endBeat }` then renders what `renderSession` renders for the same scenes.

## Clip Launcher

`workspace.cells.session` is a [`ClipLauncher`](./launcher.md) over the Project's audio and MIDI tracks. `session.value.tracks[trackId].clips[i]` is the Session clip of scene `i` on that track, and `workspace.sessionClip(trackId, clipId)` finds the launcher clip of a slot clip by its ID. Launch with the launcher's own commands, such as `workspace.sessionClip(t, c).launch({ quantize: "4n" })`, `session.value.launchScene([clipA, clipB])` and `session.value.tracks[t].stop()` (back to Arrangement). Launch timing is the launcher's [`quantize` cell](./launcher.md#layer-1-tracks-of-buffers). A track added to or removed from the song is [added to or removed from](./launcher.md#add-and-remove-tracks) the same launcher, so clips on the other tracks play on.

`session.value.playChain([0, 0, 1, 2])` plays scenes back to back and then stops (see [Song chains](./launcher.md#song-chains)).

An app that only plays Session clips, such as a groovebox, sets `workspace.arrangement.value = false` (or `arrangement: false` when creating the Workspace), so a track with nothing launched is silent.

Session edits replace the Session clips, so read `workspace.cells.session.value` inside the effect that uses it.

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
