---
title: "DAW: Arranging Clips"
---

Place, edit, loop and stretch audio and MIDI clips on the timeline, and hear one note or one clip on its own.

## Arrange clips and mix tracks

Clip edits take a clip ID and use the clip's own unit: seconds for audio, beats for MIDI. `moveClip` and `resizeClip` take **absolute timeline positions**, while `splitClip` takes a **clip-local** offset. These operations replace the clip object, so read the clip again from `Project.tracks` after one (see [Edit a clip in detail](#edit-a-clip-in-detail) and [MIDI clip windows](#midi-clip-windows)).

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

The color and the order are saved in the `.dawproject` file.

## Mute and solo a pitch

A drum track plays kick, snare and hat on one track, and the mixer's mute and solo silence all of it. `workspace.setPitchMute` and `workspace.setPitchSolo` silence single pitches of a MIDI track instead. This is a live mixer control: nothing is saved and there is no Undo step.

```typescript
workspace.setPitchMute(trackId, 38, true); // the snare goes silent
workspace.setPitchSolo(trackId, 36, true); // only the kick sounds (the snare stays muted)
workspace.cells.pitchFilters.value; // { [trackId]: { muted: [38], solo: [36] } }, pitches ascending
```

Pass a Workspace through [`stepGridModel`'s `filters` option](./widgets-advanced.md#step-grid-over-a-midi-clip) to drive the filter from a step grid's M and S buttons.

## Play a live note

An on-screen keyboard, Web MIDI input or a pad hit plays into a track with `workspace.playNote(trackId, note, options?)`. It works while the song is stopped and while it plays. Nothing is recorded or saved: recording is the app's job.

```typescript
const held = workspace.playNote(trackId, { pitch: 60, velocity: 0.9 }); // now; { when } is an audio-context time
held.noteOff(); // release now; noteOff(when) schedules it
workspace.playNote(trackId, { pitch: 42 }).noteOff(workspace.context.currentTime + 0.05); // a pad hit
workspace.releaseNotes(trackId); // release every live note the track holds
```

## Edit a clip in detail

To let a user choose which part of a recording a clip plays, show the clip's **whole recording** (`project.clipRecording(clipId)`) in the toolkit's selector with the current window selected, audition the selection with `workspace.auditionAudioClip`, then apply.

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

The player and selector are the editor's own, so disposing them leaves the clip and project alone. `setClipSourceRange` keeps `clip.time`, so the clip stays where it is on the timeline.

## Linked clips

`project.duplicateClip(clipId, time, { linked: true })` makes a MIDI clip that **shares the source's notes**, so an edit through any clip of the group reaches every placement. A group can span the timeline and Session slots: `sessionFor(project).copyToArrangement(slot, { atBeat, linked: true })` places a slot clip on the timeline, and `copyToSlot(clipId, slot, { linked: true })` puts a linked copy in a slot (see [Session scenes and clip slots](./daw-session.md#session-scenes-and-clip-slots)). Edit a pattern once and the timeline, live Session playback and `renderSession` all hear it.

- Window edits keep clips linked. `splitClip`, `rippleDelete` and `copyRange` make independent copies of the notes, and `makeClipUnique` unlinks one clip.

## Loop a region

`workspace.loop` repeats a beat range on the audio clock:

```typescript
workspace.loop.setRegion({ startBeat: 16, endBeat: 32 }); // bars 5-8 in 4/4, half-open
workspace.loop.setEnabled(true);
workspace.loop.cells.enabled.subscribe((on) => button.setAttribute("aria-pressed", String(on)));
```

`workspace.transport` keeps counting continuous beats while the loop repeats, so read `workspace.position` for the arrangement location.

## Clip volume and fades

`Project.setAudioClipEnvelope(clipId, { gain, fadeIn, fadeOut })` sets a clip's gain and fades, and the running Workspace applies the edit.

## Clip envelope helpers

`ClipEnvelope`, `normalizeClipEnvelope`, `unityClipEnvelope` and `clipGainAt` come from `@audiorective/daw/project`; `scheduleClipEnvelope` comes from `@audiorective/daw/runtime`.

<!-- api: daw ClipEnvelope normalizeClipEnvelope unityClipEnvelope clipGainAt scheduleClipEnvelope -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/daw. Edit the JSDoc in packages/daw/src, not this block. -->

Linear gain and edge fades measured in clip-local seconds.

```typescript fragment: generated from the declarations
type ClipEnvelope = Readonly<{
  gain: number;
  fadeIn: number;
  fadeOut: number;
}>;
```

| Member    | What it does                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------- |
| `gain`    | Finite linear gain, 0..∞ with 1 for unity; the neutral envelope uses 1.                               |
| `fadeIn`  | Non-negative fade-in duration in clip-local seconds; 0 disables it and both fades must fit the clip.  |
| `fadeOut` | Non-negative fade-out duration in clip-local seconds; 0 disables it and both fades must fit the clip. |

Validate and copy settings without taking ownership of a source or track. `duration` is the clip's length in seconds (0 or more); gain must be 0 or more and `fadeIn + fadeOut` must fit in it, else `RangeError`.

```typescript fragment: generated from the declarations
function normalizeClipEnvelope(envelope: ClipEnvelope, duration: number): ClipEnvelope;
```

The neutral envelope: gain 1 and no fades. `normalizeClipEnvelope` returns this exact object for neutral input, so `=== unityClipEnvelope` tests for it.

```typescript fragment: generated from the declarations
unityClipEnvelope: ClipEnvelope;
```

The linear gain (0 or more) of the envelope at `seconds` into a clip `duration` seconds long; `seconds` is clamped to `0 … duration`.

```typescript fragment: generated from the declarations
function clipGainAt(envelope: ClipEnvelope, duration: number, seconds: number): number;
```

Write a clip envelope window onto an AudioParam. `duration` is the whole clip's length in seconds. The window starts at AudioContext seconds `when` and plays `length` seconds of the clip beginning `offset` seconds into it (both in seconds), so a preview that starts part-way continues the fades correctly: a window starting partway through a fade starts at that fade's existing level. It installs the linear ramps on a borrowed gain parameter; the caller owns the PCM, the playback scheduling and the temporary gain node.

```typescript fragment: generated from the declarations
function scheduleClipEnvelope(
  target: Pick<AudioParam, "setValueAtTime" | "linearRampToValueAtTime">,
  envelope: ClipEnvelope,
  duration: number,
  window: Readonly<{
    when: number;
    offset: number;
    length: number;
  }>,
): void;
```

<!-- /api -->

## Clip gain automation

`project.setAudioClipGainAutomation(clipId, points)` edits a clip's own linear gain curve in seconds of the original source. It multiplies the clip's constant gain and fades.

To draw the curve over a waveform, use `audioClipTimeMap(clip)`: `sourceStart + map.outputToSource(playbackTime)` converts playback seconds to source seconds, and `map.sourceToOutput(sourceTime - sourceStart)` converts back. Pass the clip's warp output times as the overlay's `viewBreakpoints` so the drawing follows the same slopes as playback.

## Audition an arranged audio clip

`workspace.auditionAudioClip(clipId)` previews one clip window, and `auditionRange` (next section) repeats a range across audio and MIDI tracks. A new audition of either kind replaces the previous one. See [Edit a clip in detail](#edit-a-clip-in-detail) for auditioning a part of the whole recording.

For a standalone player over one source, use [WavePlayer](./player.md#waveplayer) and its source-local selection.

## Audition a range across audio and MIDI tracks

Call `await workspace.auditionRange({ start, end }, { trackIds })` to repeat one project-second selection over audio tracks, MIDI tracks or both. Omit `trackIds` to include every audio and MIDI track. The same clock schedules the entire preview. Short tracks stay silent until the next common repeat, and the selected audio uses existing PCM and file chunk caches. It never starts, stops or moves the Arrangement transport, so a DAW can audition a MIDI clip while the playhead stays where it is.

**Signal path.** Audio clips play straight to master output, bypassing the track devices and mixer; clip gain and fades apply. MIDI clips are sent to the track's own instrument (the same one the Arrangement plays), so they sound through that track's device chain and mixer strip: inserts, volume, pan, mute, solo and sends apply, and so do the track's pitch mute and solo. A seconds MIDI clip and a beats MIDI clip are placed through the project tempo map, and a clip's window (`sourceOffset`, `duration`) and loop apply as in the Arrangement. The track's controller lanes play too; [generators](./daw-mixing.md#generated-tracks) do not. If the Arrangement is playing at the same time, both reach the instrument and sound together.

**Looping.** At each repeat the audition first ends the notes still held at the range end, then sends the controller, program and bend state the range start needs. A note that began before the range start is not struck again, and a controller the audition moved that nothing at the start drives is put back to its rest value.

**Stopping.** `stopRangeAudition()`, a new clip or range audition replacing it, and `workspace.dispose()` withdraw what is not yet due and send a note-off now for each note the audition started and has not ended, then put back the controllers it moved. They do not call the instrument's all-notes-off, so notes the Arrangement or a live keyboard hold on the same instrument keep sounding.

**Position.** `workspace.auditionPosition()` says where the running audition is, for a playhead. It returns `{ kind: "range", seconds }` for a range audition (a project second inside the range, wrapping at each repeat) and `{ kind: "clip", seconds }` for `auditionAudioClip` (seconds into the clip, or into its `range` of the recording, up to the clip's duration). It reads the audio clock against the origin the audition actually scheduled its audio at, so it is `null` while the media loads (the cell is already on then, but nothing sounds), when nothing plays, and once a new audition replaced it. It is a plain reader, not a cell: call it each animation frame. It does not subtract output latency, so a playhead that must match what is heard subtracts it itself.

Observe `workspace.cells.auditioningRange` for the active or loading range. **Any edit to the clips of an auditioned track stops the preview**: adding, moving, trimming or removing a clip, or editing the notes inside a MIDI clip (`clip.midi.edit` or `setNotes`). A track rebuild (`sync()`, a device change) also ends a preview that plays a MIDI track, releasing its notes first.

## Clip windows over a recording

Every audio clip is a window over a longer recording (`clip.sourceOffset` and `clip.sourceLength`), so `resizeClip` can reveal audio the clip hid. Pieces cut from one take share one recording.

## MIDI clip windows

A MIDI clip is a window over its content, like an audio clip over its recording. `clip.midi` holds all the notes in **content beats**, and `clip.sourceOffset` is the content beat where the clip's start sits: the clip plays content `[sourceOffset, sourceOffset + duration)`, or its loop (see [Loop a clip](#loop-a-clip)). A new clip has `sourceOffset` 0. `sourceOffset` may be negative, which shows empty content before the first note.

- Note edits through `clip.midi` edit the content, wherever the window is. Show the window in the piano roll with `pianoRollModel(clip.midi, { duration, window: { start: clip.sourceOffset, end: clip.sourceOffset + clip.duration } })`: notes outside it are drawn dimmed (see [MIDI](./midi.md)).
- **Add a note at a song beat.** Note `start` is a content beat, so a song beat `b` inside a beats clip without a loop is content beat `b - startBeat + sourceOffset`. Find the clip with `findClips()`:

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

## Notes beyond twelve tones

A note's `pitch` is a 12-TET integer (a MIDI semitone, 0-127). For a note between semitones, or one that glides or swells, set `detune` (cents, -1200 to 1200) and `expression` (`{ pitch?, gain?, timbre? }`: curves of `{ time, value }` points). See [MIDI](./midi.md#notes-beyond-twelve-tones) for the rules and a tuning recipe for 19-EDO and just intonation. To make a whole track or song sound in another tuning without touching the notes, use a [tuning table](#tuning-tables).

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

- **Split, trim, window.** A clip window or a split cuts a note at playback only. The stored note keeps its whole curve, and the part that plays starts at the curve's value there.
- **Playback.** The built-in sampler plays `detune` and the `pitch` and `gain` curves. A patch instrument plays all of them, `timbre` included, on the `midi-to-cv` voice of the note. A WebCLAP plug-in or any device that takes MIDI gets MPE-style messages on channels 2 to 16 and must honor RPN 0 and per-channel pitch bend. It gets `timbre` as controller 74. The `gain` curve is not sent to a device (see [MIDI](./midi.md#notes-beyond-twelve-tones)).
- **Files.** A `.dawproject` file stores them as standard note expression (see [DAWproject support](./dawproject-support.md)).

## Tuning tables

A tuning table says what each MIDI key sounds like. The notes keep their keys; the table, on the song or on a track, decides the pitch each key plays. Changing a table changes the sound and no note.

### Tuning

<!-- api: daw Tuning -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/daw. Edit the JSDoc in packages/daw/src, not this block. -->

What each MIDI key sounds like. Plain JSON, saved with the song. Keys map consecutively onto `degrees` from `reference.key`, repeating every `period` cents. A track's own table (`ProjectTrack.tuning`) wins over the song's (`Project.tuning`); with neither, keys are 12-TET with A4 (key 69) at 440 Hz. Step `n` of a table is key `reference.key + n`, so a note at a step is a note whose `pitch` is that key; step `degrees.length` is degree 0 one period up. There is no separate "12-TET" value: a 12-degree table at the standard pitch (`reference: { key: 69, hz: 440 }`) plays plain 12-TET on a track while the song has a table. A key sounds at the nearest 12-TET semitone plus the leftover cents, and that semitone is what note-on and note-off name. So a large offset changes the sounding semitone and bends only by the remainder; it does not depend on a device's pitch-bend range. The leftover cents are added to the note's own `detune`, so the built-in sampler and a patch instrument play them and a MIDI device gets them as MPE-style messages. With no table, playback sends the plain key. Tables apply to Arrangement and Session clips, generated notes and every offline render. Changing a table while the song plays ends the sounding notes of the tracks it affects. A note-off names a semitone, so two overlapping notes that land on the same semitone on the built-in sampler end together at the first note-off, and on a patch instrument the later one takes the voice of the earlier (`MidiToCv` strikes a sounding key again), so only one is heard; give such notes to different tracks.

```typescript fragment: generated from the declarations
interface Tuning {
  readonly reference: {
    readonly key: number;
    readonly hz: number;
  };
  readonly period: number;
  readonly degrees: readonly number[];
}
```

| Member      | What it does                                                                                    |
| ----------- | ----------------------------------------------------------------------------------------------- |
| `reference` | `key` (integer 0-127) sounds at `hz` and is degree 0.                                           |
| `period`    | Cents of one repeat (1200 = an octave); > 0.                                                    |
| `degrees`   | Cents above degree 0 for each degree of one period: first 0, strictly ascending, each < period. |

<!-- /api -->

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

To play plain 12-TET on one track while the song has a table, give the track `edoTuning(12, { key: 69, hz: 440 })`. How a table sounds is in the `Tuning` reference above.

## MIDI clips in seconds

A MIDI clip's `timeBase` is `"beats"` (default) or `"seconds"`. A **seconds clip** stays where it is when `setTempoChanges` changes the tempo, like an audio clip, while a beats clip moves. Make one with `project.addMidiClip(trackId, { duration: 8, notes, timeBase: "seconds" }, startSeconds)` or the `addMidiClip` operation (`timeBase: "seconds"`, `atSeconds`).

```typescript
const clip = project.addMidiClip(
  trackId,
  { duration: 6, timeBase: "seconds", notes: [{ pitch: 60, velocity: 0.8, start: 0.5, duration: 0.25 }] },
  12,
);
project.setTempoChanges([{ beat: 4, bpm: 90 }]);
project.clipTimeSeconds(clip); // still 12
```

- Clip edits, playback, loop regions, seeks and offline renders all work in the clip's own unit and place the clip through the tempo map. `project.overview()`, `findClips` and `read_project` list `timeBase`.
- **Refused, with an error:** a loop (`setClipLoop`), a link to another clip (`duplicateClip` with `linked`, `linkedTo`), a Session slot (`setMidiClip`, `copyToSlot`), and saving one into a file whose arrangement another application wrote in seconds.

## Loop a clip

`project.setClipLoop(clipId, loop)` makes a clip repeat part of its content for as long as the clip lasts, in the Arrangement, in the Session and in offline renders; `setClipLoop(clipId, null)` removes it. A MIDI clip takes beats and an audio clip takes seconds of its recording. See the Reference for the rules of each edge.

Loops carry limits in the Session and in file-backed audio: read `setClipLoop` in the [Reference](./daw-reference.md#reference) before relying on them.

## Warped audio

`project.setClipWarp(clipId, { mode })` puts an audio clip on the beat grid: from then on its `time`, `duration` and `loop` are project beats, so the clip keeps its bars when the tempo changes. A clip without a warp is unchanged and stays in seconds. Use it for a loop that has to follow the song; use the [offline stretch](#pitch-preserving-clip-stretch) for a fixed render.

A warp is a list of markers, each tying a second of the recording to a project beat; the audio plays at one steady speed between two markers. Without `markers` the clip's start and end become the two markers at the beats they have now.

```ts
import type { Project } from "@audiorective/daw";

declare const project: Project;
declare const clipId: string;
declare const trackId: string;

project.edit("Warp loop", () => {
  // The loop's 4 beats are its first 2.667 seconds: play them over 4 song beats from beat 8.
  project.setClipWarp(clipId, {
    mode: "stretch",
    markers: [
      { source: 0, beat: 0 },
      { source: 2.667, beat: 4 },
    ],
  });
  project.moveClip(clipId, trackId, 8); // beats, like every edit of a warped clip
});
project.setTempoChanges([{ beat: 16, bpm: 90 }]); // the clip stays on beats 8 to 12
project.setClipWarp(clipId, null); // off: the same seconds position and length it has now
await workspace.flush(); // optional: the clip has its pitch back
```

Turning a `"stretch"` warp off keeps the pitch: a running Workspace renders the clip and swaps the render in, while the song plays on. Until then the clip plays with a changed pitch. `workspace.flush()`, saves and exports wait for the render. If no stretch engine is available, the clip keeps the changed pitch and `cells.warnings` says so.

- **Edits are in beats.** `moveClip`, `duplicateClip`, `resizeClip`, `splitClip`, `setClipLoop` (`{ startBeat, endBeat }`), `setClipSourceRange` (a slip: the markers slide along the recording) and `rippleDelete` take beats for a warped clip, in `applyEdits` as well. A split divides the markers and puts one at the cut.
- **Fades and the source window stay in seconds of the recording** and are mapped through the markers.
- **One conversion point.** `project.clipTimeSeconds(clip)` and `project.clipSpanSeconds(clip)` give a clip's place in project seconds whatever its unit; a track's clips are kept in that order.
- **For a player or a ruler,** `warpBeatToSource(warp, beat)` gives the recording second at a project beat, and `warpChangePoints(warp, tempoMap, { fromBeat, toBeat })` lists the beats where the speed changes (a tempo step, a marker, a loop wrap), so a player schedules one segment per interval and not one per tick.
- **From an offline stretch:** `setClipWarp(id, { mode })` on a stretched clip turns its anchors into markers and plays the original recording.
- **Saving:** a warped clip is written as `Warps` in beats with one `Warp` per marker, and a beat-warped clip from another DAW opens as a warped clip. See [Audio files, warps, video](./dawproject-support.md#audio-files-warps-video).
- **Playback:** a Workspace plays a warped clip in real time, so a tempo step, `setTempoChanges`, a seek, a loop (the clip's or the arrangement's) and a range audition all keep it on the beat grid. A `"stretch"` clip keeps its pitch through the optional `signalsmith-stretch` package; a `"repitch"` clip plays faster or slower and its pitch moves with it. The limits are below.

### Warp from detected beats

`warpFromBeats(beatTimes, { projectTempo, duration })` turns the beats a detector found into the markers of a warp, so a recording of any tempo, even one played by a person, follows the song. It reads numbers only, so any detector fits; `@audiorective/analysis/beats` gives `beats` and `downbeats` in recording seconds. It is opt-in: call it when your app decides a clip should follow the song.

```ts
import { warpFromBeats, warpSourceToBeat, type Project } from "@audiorective/daw";

declare const project: Project;
declare const clipId: string;
declare const trackId: string;
declare const beats: number[]; // seconds of the recording, from a beat detector
declare const downbeats: number[];
declare const seconds: number; // the recording's length

const found = warpFromBeats(beats, { projectTempo: project.tempoMap.initialBpm, duration: seconds, downbeats, range: [0, seconds] });
if ("refused" in found) {
  console.warn(`The beats cannot steer a warp: ${found.refused}`); // leave the clip as it is
} else {
  project.edit("Auto-warp", () => {
    project.setClipWarp(clipId, found.warp);
    // Put the first downbeat on bar 3 (beat 8), whatever the recording has before it.
    project.moveClip(clipId, trackId, 8 + warpSourceToBeat(found.warp, 0));
  });
}
```

- **One marker per beat that matters.** A steady loop becomes two markers at constant speed; a drummer who drifts keeps a marker wherever the speed changes, so every beat lands within `tolerance` of its project beat.
- **Half and double time** are read toward `projectTempo`: a loop detected at 70 BPM in a 120 BPM song is doubled, one detected at 180 BPM is halved. The result says which in `resolution`.
- **A weak grid is refused** (`{ refused }`), by the rule `gridWeakness` states, so a pad or a rubato passage is not bent onto the grid.
- **Cover the clip.** Pass `range` (the seconds of the recording the clip plays) and the warp gets a marker at each end along the nearest segment, so the audio plays the same and a saved `.dawproject` keeps the warp: another DAW reads a warp only when its markers cover the clip.
- **Placing the clip.** The markers count project beats from `anchor`, the first downbeat. `setClipWarp` keeps the clip's start beat, so move the clip as the example does to put the anchor on a bar.

<!-- api: daw warpFromBeats gridWeakness beatGridTempo -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/daw. Edit the JSDoc in packages/daw/src, not this block. -->

Warp markers that put a clip's detected beats on the project's beat grid, or a refusal when the grid is too weak to trust. `beatTimes` are seconds in the recording, ascending, as a beat detector such as `@audiorective/analysis/beats` gives them; nothing here reads audio, so apps decide when to call it. The beats are read at the speed closest to `projectTempo`: a grid detected at 70 BPM in a 120 BPM song is doubled, one at 180 is halved. Each kept beat becomes one marker on a whole project beat, so a drummer who drifts is pulled onto the grid and a steady loop becomes two markers at constant speed: a beat that is not a marker is dropped only when it stays within `tolerance` of its project beat. A beat the detector missed (a gap of two to four typical gaps) is filled in first. The gap rule for refusing is `gridWeakness`. The markers count project beats from the anchor and say nothing about where the clip sits. After `Project.setClipWarp(id, { mode, markers })` the clip's window starts at its old start beat; to land the anchor on beat `B` of the song, move the clip to `B + warpSourceToBeat(warp, windowStart)` where `windowStart` is the second of the recording the window starts at (`sourceOffset`).

```typescript fragment: generated from the declarations
function warpFromBeats(beatTimes: readonly number[], options: WarpFromBeatsOptions): WarpFromBeatsResult | WarpFromBeatsRefusal;
```

`null` when `beats` (ascending seconds) are a trustworthy pulse over `clipSeconds` of audio, otherwise why not. A grid is trusted with at least `MIN_BEATS` beats that span at least `MIN_SPAN` of the audio, and at least `MIN_REGULAR` of whose gaps are within `REGULAR_TOL` of the median gap; a few missed or doubled beats do not fail a steady loop, scattered ones do.

```typescript fragment: generated from the declarations
function gridWeakness(beats: readonly number[], clipSeconds: number): GridWeakness | null;
```

The tempo in BPM of beats (ascending seconds): the median over spans of 8 beats, so the rounding of detected beats washes out. 0 for fewer than two beats.

```typescript fragment: generated from the declarations
function beatGridTempo(beats: readonly number[]): number;
```

<!-- /api -->

### Warped audio playback limits

- **Memory.** A `"stretch"` clip is held in a stretch node as a whole, about 46 MB for 2 minutes of stereo. A track keeps two nodes, one for the playing clip and one for the next, so only two warped clips of a track sound at once; a third that overlaps plays by repitch and `warningEntries` has `warp.voices`. A clip with more than 10 minutes of audio raises `warp.too-long`; split it or turn its warp off.
- **No `signalsmith-stretch`.** The package is an optional peer. Without it, or with `warpStretch: false` in the `WorkspaceOptions`, a `"stretch"` clip plays by repitch and `warningEntries` has `warp.stretch-unavailable` once for the clip.
- **After a jump.** A start or a seek restarts a warped `"stretch"` clip. The transport starts about 130 ms after the call, because the node needs about 120 ms to produce full audio after a jump.
- **Tempo edits while playing.** `setTempoChanges`, a tempo step, `setClipWarp` and marker edits do not restart a warped clip or stop the transport. The playhead keeps its beat, the clip carries on at its new speed from the next tick, and a MIDI clip in beats re-times the same way. An unwarped audio clip and a MIDI clip in seconds are placed in seconds, so they move against the playhead: the audio clip crossfades to its new offset and the sounding notes of the MIDI clip end. The new tempo takes effect about 120 ms after the edit, so the stretch nodes have their change before the clock reaches it. A dragged tempo control is applied at most about nine times a second, with the latest tempo each time. A tempo edit while paused or stopped keeps the playhead's beat too, so `workspace.position` moves to the same beat under the new tempo.
- **Gain automation.** A warped clip's gain, fades and gain automation are baked into the audio the node holds. An edit to gain automation is heard the next time the clip starts, and a looped clip keeps its gain but not its fades.
- **Offline.** `renderMixRange`, `renderStems` and the audio fallback export play a warped clip on the same beat grid as playback: a `"stretch"` clip through a stretch node, a `"repitch"` clip by repitch, and by repitch with `warp.stretch-unavailable` in the result's `warningEntries` when `warpStretch` is `false` or the package is missing. A render of a song with a `"stretch"` clip takes a little longer to set up, and a stretcher's phase moves a click by up to about 2 ms between two runs, so compare a render with playback to a few milliseconds, not to the frame. `renderSession` shares the render and plays a warped Session slot clip as the Session does (see Session below).
- **Session.** `sessionFor(project).copyToSlot(clipId, slot)` puts a warped clip in a slot with its warp, and the Session plays it on the song's tempo: a `"stretch"` clip keeps its pitch, a `"repitch"` clip moves it. The Session plays the clip's window on repeat at one steady speed, its overall source seconds per beat, so uneven markers and a clip loop are Arrangement-only. A clip that is not warped plays at its own speed there, as before. The first launch of a `"stretch"` slot clip loads its audio into a stretch node, so `workspace.play()` waits for the clips that wait for the start.

## Pitch-preserving clip stretch

`Workspace.prepareAudioClipStretch(clipId, ratio, processor, { anchors?, signal? })` renders a stretched clip without touching the Project, and the app applies it inside its own undo transaction.

The example borrows the app's existing `history` manager, whose synchronous `record(label, apply)` captures Project state before and after `apply`. Finish asynchronous preparation before entering that transaction, record only the synchronous application, then flush outside it.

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

To warp a clip, pass interior anchors: for 48 kHz PCM, `{ ratio: 1, anchors: [{ sourceFrame: 48000, outputFrame: 62400 }] }` moves the point from 1.0 to 1.3 seconds while holding total length. `audioClipTimeMap(clip)` exposes `sourceDuration`, `outputDuration`, `sourceToOutput(seconds)` and `outputToSource(seconds)`.

A stretched clip is saved in the form Bitwig Studio writes: the original audio plus warp markers, so another DAW stretches it with its own engine. The file also holds Audiorective's pitch-correct render, so a reopened clip needs no stretch processor, and the file grows by that render.

### Stretched audio from another DAW

A `.dawproject` that another DAW wrote can hold audio of one tempo in a song of another (Bitwig Studio writes `Warps` with `Audio algorithm="stretch"`). The reader turns such a clip into an audio clip with `stretch = { ratio, source, anchors? }`. Its playable audio is a **varispeed placeholder**: the right length and position, with the pitch moved by the speed.

A Workspace renders such clips with their pitch kept before the song plays. It loads the built-in Signalsmith engine for that (the optional package `signalsmith-stretch`). To use another engine, pass it: `WorkspaceOptions.stretch` takes the same `WaveStretchProcessor` as `WavePlayerOptions.stretch`; `TimeStretch` from `@audiorective/effects/time-stretch` fits (see [Effects](./effects.md)).

```ts
import { openWorkspace } from "@audiorective/daw";
import { TimeStretch } from "@audiorective/effects/time-stretch";

declare const workletUrl: string; // your bundler's URL for the AudioWorklet module
const stretch = await TimeStretch.load(); // Signalsmith, no wasm; pass { wasmUrl } for Rubber Band
const workspace = await openWorkspace(context, bytes, { workletUrl, stretch });
```

| Situation                                                            | What plays                                                                           | `workspace.cells.warnings`                                                                                        |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `stretch` given, or omitted with the built-in engine installed       | The engine's render, pitch preserved                                                 | Nothing                                                                                                           |
| No engine: `signalsmith-stretch` is missing, or `warpStretch: false` | The varispeed placeholder: right length and position, pitch moved by the ratio       | One message per opened song, naming how many clips and how to get an engine                                       |
| The engine fails on one clip                                         | That clip's varispeed placeholder; the song still opens                              | `Audio clip "<name>" could not be stretched with the stretch processor (<error>); it plays with a changed pitch.` |
| The file's algorithm is not `stretch`                                | The varispeed audio is the final audio: the file asks for it, so nothing is rendered | Nothing                                                                                                           |

`workspace.deviceOptions` carries `stretch` for a render workspace of your own. `openDawProject` alone (no Workspace) has no engine, so the clip carries its ratio and its varispeed audio.
