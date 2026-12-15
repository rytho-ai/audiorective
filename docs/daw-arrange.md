---
title: "DAW: Arranging Clips"
---

Place, edit, loop and stretch audio and MIDI clips on the timeline, and hear one note or one clip on its own.

## Arrange clips and mix tracks

Clip edits take a clip ID and use the clip's own unit: seconds for audio, beats for MIDI. `moveClip` and `resizeClip` take **absolute timeline positions**, while `splitClip` takes a **clip-local** offset. These operations replace the clip object, so read the clip again from `Project.tracks` after one (see [Edit a clip in detail](#edit-a-clip-in-detail) and [MIDI clip windows](#midi-clip-windows)). Structural edits update `Project.cells.revision`; note edits through `MidiClip.midi` are in `Project.cells.content`. `Project.setMarkers` stores sorted, unique section markers in project seconds, and DAWproject stores them under standard arrangement `Markers`.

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

Tracks have `muted`, `solo` and `pan` (`-1` left, `0` center, `1` right), alongside linear `volume`. Each track and bus is an `@audiorective/effects` `Channel` strip; the runtime writes `Project` values into its params and the project stays the only owner.

## Mute and solo a pitch

A drum track plays kick, snare and hat on one track, and the mixer's mute and solo silence all of it. `workspace.setPitchMute` and `workspace.setPitchSolo` silence single pitches of a MIDI track for playback. It is a live mixer control, not song content: nothing is saved and no Undo step is made.

```typescript
workspace.setPitchMute(trackId, 38, true); // the snare goes silent
workspace.setPitchSolo(trackId, 36, true); // only the kick sounds (the snare stays muted)
workspace.cells.pitchFilters.value; // { [trackId]: { muted: [38], solo: [36] } }, pitches ascending
```

Pass a Workspace through [`stepGridModel`'s `filters` option](./widgets-advanced.md#step-grid-over-a-midi-clip) to drive the filter from a step grid's M and S buttons.

## Play a live note

An on-screen keyboard, Web MIDI input or a pad hit plays into a track with `workspace.playNote(trackId, note, options?)`. The note sounds on whatever the track plays and passes the track's strip, so it works while the song is stopped and while it plays. Nothing is recorded or saved: recording is the app's job.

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

The player and selector are the editor's own; disposing them leaves the clip, the project and its media untouched. `setClipSourceRange` keeps `clip.time`, so the clip stays where it sits on the timeline.

## Linked clips

`project.duplicateClip(clipId, time, { linked: true })` makes a MIDI clip that **shares the source's notes**, so an edit through any clip of the group reaches every placement. A group can span the timeline and Session slots: `sessionFor(project).copyToArrangement(slot, { atBeat, linked: true })` places a slot clip on the timeline sharing its notes, and `copyToSlot(clipId, slot, { linked: true })` puts a linked copy in a slot (see [Session scenes and clip slots](./daw-session.md#session-scenes-and-clip-slots)). A pattern stored in a scene and placed linked on the timeline is edited once; `renderSession`, live Session playback and the timeline all hear the edit.

- `resizeClip` (either edge), `setClipSourceRange`, `setClipLoop`, `moveClip` and `removeClip` keep the clips linked: each member has its own `time`, `duration`, `sourceOffset` and loop over the shared content, so no edit of a window needs `makeClipUnique`. `splitClip` makes independent copies of the notes for both pieces; `rippleDelete` does the same wherever it splits a clip, and a `copyRange` copy is always independent. `editNotes` edits reach every placement.
- `.dawproject` saves write the group's notes once, in the first clip's `<Notes id>`, and every other clip as `<Clip reference="…"/>` with no content of its own (each keeps its own `playStart`, `playStop` and loop); opening resolves each `reference` back to one shared note list, so a reopened project keeps its groups. Files from other programs that use `reference` on beats-time MIDI clips open the same way.

## Loop a region

`workspace.loop` repeats a beat range on the audio clock:

```typescript
workspace.loop.setRegion({ startBeat: 16, endBeat: 32 }); // bars 5-8 in 4/4, half-open
workspace.loop.setEnabled(true);
workspace.loop.cells.enabled.subscribe((on) => button.setAttribute("aria-pressed", String(on)));
```

`workspace.transport` keeps counting continuous beats while the loop repeats, so read `workspace.position` for the arrangement location. `takePosition` places a take by the loop that was playing when its anchor was captured.

## Clip volume and fades

`Project.setAudioClipEnvelope(clipId, { gain, fadeIn, fadeOut })` sets a clip's gain and fades, and the running Workspace applies the edit. Fades are written to DAWproject clip attributes in seconds. Audiorective keeps the constant gain in its project metadata, alongside the unmodified audio.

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

Use `audioClipTimeMap(clip)` to convert waveform seconds with `sourceStart + map.outputToSource(playbackTime)` and use `map.sourceToOutput(sourceTime - sourceStart)` for the inverse. Pass the clip's warp output times as the overlay's `viewBreakpoints` so the drawing follows the same slopes as playback.

Audiorective stores editable points in its DAWproject metadata. Use the rendered audio fallback for other DAWs that need the audible result.

## Audition an arranged audio clip

`workspace.auditionAudioClip(clipId)` previews one clip window, and `auditionRange` (next section) repeats a range across audio tracks. A new audition of either kind replaces the previous one. See [Edit a clip in detail](#edit-a-clip-in-detail) for auditioning a part of the whole recording.

For a standalone player over one source, use [WavePlayer](./player.md#waveplayer) and its source-local selection. Workspace resolves a project clip's current media window and streams file-backed audio in bounded reads.

## Audition a range across audio tracks

`workspace.auditionRange({ start, end }, { trackIds })` repeats one project-second selection through master output. Observe `workspace.cells.auditioningRange` for the active or loading range, and call `stopRangeAudition()` to stop it.

## Clip windows over a recording

Every audio clip is a window over a longer recording (`clip.sourceOffset` and `clip.sourceLength`), so `resizeClip` can reveal audio the clip hid.

Saving writes each recording once, whole, as `audio/<clipId>.wav` named after the first clip that uses it, and gives each clip `playStart` and `playStop` (seconds in that file) when it shows only part of it. Pieces cut from one take therefore share one file. `openDawProject` decodes each file once and gives every clip using it the same recording, so a reopened piece can be extended into audio that a neighbour or a deleted clip hid. A time-stretched clip is saved as its original recording with warp markers, not as a render (see [Pitch-preserving clip stretch](#pitch-preserving-clip-stretch)). Files without `playStart` and `playStop` open as one whole-file clip.

## MIDI clip windows

A MIDI clip is a window over its content, like an audio clip over its recording. `clip.midi` holds all the notes and events in **content beats**, and `clip.sourceOffset` is the content beat where the clip's start sits: the clip plays content `[sourceOffset, sourceOffset + duration)`, or its loop (see [Loop a clip](#loop-a-clip)). A new clip has `sourceOffset` 0, so its content beat equals its clip-local beat. `sourceOffset` may be negative, which shows empty content before the first note (extending a clip's start edge past its first note does this).

- Note edits through `clip.midi` edit the content, wherever the window is. Show the window in the piano roll with `pianoRollModel(clip.midi, { duration, window: { start: clip.sourceOffset, end: clip.sourceOffset + clip.duration } })`: notes outside it are drawn dimmed and the rest is shaded (see [MIDI](./midi.md)).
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

## Notes beyond twelve tones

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

## Tuning tables

A tuning table says what each MIDI key sounds like. The notes keep their keys (`pitch` stays an integer 0-127); the table, on the song or on a track, decides the pitch each key plays. Changing a table changes the sound and no note. It is plain JSON, saved with the song.

### Tuning

<!-- api: daw Tuning -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/daw. Edit the JSDoc in packages/daw/src, not this block. -->

What each MIDI key sounds like. Plain JSON, saved with the song. Keys map consecutively onto `degrees` from `reference.key`, repeating every `period` cents. A track's own table (`ProjectTrack.tuning`) wins over the song's (`Project.tuning`); with neither, keys are 12-TET with A4 (key 69) at 440 Hz. Step `n` of a table is key `reference.key + n`, so a note at a step is a note whose `pitch` is that key; step `degrees.length` is degree 0 one period up. There is no separate "12-TET" value: a 12-degree table at the standard pitch (`reference: { key: 69, hz: 440 }`) plays plain 12-TET on a track while the song has a table.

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

**Plain 12-TET on one track while the song has a table.** Give the track a 12-degree table at the standard pitch: `project.setTrackTuning(trackId, edoTuning(12, { key: 69, hz: 440 }))`. Clearing the track's table (`null`) would follow the song's instead.

- **Playback.** Notes keep their key in the data; at play time the table's Hz for the key becomes the nearest 12-TET semitone plus the cents left over, the cents are added to the note's own `detune`, and the semitone is what the note-on and its note-off name. A large offset (a key a fifth away from its 12-TET self, a period of two octaves) therefore changes the sounding pitch and bends only by the remainder, so it does not depend on a device's pitch-bend range. The built-in sampler gets the remainder as the note's detune; a device that takes MIDI gets it as the MPE messages of [Notes beyond twelve tones](#notes-beyond-twelve-tones) (its own channel, a bend of the remainder), and a key whose remainder is 0 stays an ordinary note on its own channel. With no table anywhere playback sends exactly what it sent before: no detune, no MPE. This covers Arrangement and Session clips, generated notes (`WorkspaceOptions.generators`), and every offline render (`renderMixRange`, `renderSession`, `renderStems`, `exportAudioFallbackTo`). `workspace.generatedNotes` returns the generator's keys, as written; they sound through the table when written into a clip. Changing a table while the song plays ends the sounding notes of the tracks it affects and plays the next ones in the new tuning. A note-off names a semitone, so two overlapping notes that land on the same semitone on the built-in sampler end together at the first one's note-off, as two overlapping notes of one pitch always have; give such notes to different tracks.
- **Files.** A `.dawproject` file keeps the song's table and each track's own in Audiorective's own details (`audiorective/state.json`), exactly, with the notes as they are; another DAW plays the notes as 12-TET. A table that fails the rules above when a file opens is skipped with a warning. A Standard MIDI file export writes the keys only, as it does for `detune`.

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

- Everything that moves or cuts clips works in the clip's unit: `moveClip`, `resizeClip`, `splitClip`, `duplicateClip`, `setClipSourceRange`, `copyRange` and `rippleDelete` read their beat or seconds position through the tempo map and write the clip's own unit; `project.overview()`, `findClips` and `read_project` list `timeBase`, with `startSeconds` and `startBeat` both filled.
- Playback, loop regions, seeks and offline renders place the clip through the tempo map (its notes land on the same seconds at any tempo), and `save`/`open` write it as a clip with `contentTimeUnit="seconds"` on the beats timeline, like an audio clip, and read it back as a seconds clip.
- **Refused, with an error:** a loop (`setClipLoop`), a link to another clip (`duplicateClip` with `linked`, `linkedTo`), a Session slot (`setMidiClip`, `copyToSlot`), and saving one into a file whose arrangement another application wrote in seconds. A seconds MIDI clip a file from another application holds in its own seconds lane reads as beats, as before. `exportMidiFile` converts the clip's place through the tempo map.

## Loop a clip

`project.setClipLoop(clipId, loop)` makes a clip repeat part of its content for as long as the clip lasts, in the Arrangement, in the Session and in offline renders; `setClipLoop(clipId, null)` removes it. A MIDI clip takes beats and an audio clip takes seconds of its recording. See the Reference for the rules of each edge.

Audio repeats play as one `AudioBufferSourceNode` with `loop`, `loopStart` and `loopEnd`, so the seams are sample-accurate for PCM and file-backed clips alike (a file-backed clip reads the frames from its entry point to the loop end once and loops that buffer). MIDI repeats the notes that start inside the loop on every pass and cuts each note at the loop end; the clip's own notes are the only copy, so a note changed through `clip.midi` changes in every repetition, and notes after the loop end never play. A note that began before the loop's start is not retriggered on the repeats. Offline renders (`renderMixRange`, `exportAudioFallbackTo`) use the same scheduler.

The Session launches a looped audio clip as a launcher buffer clip over the whole recording with `loop: { startBeat, endBeat }` set to the loop's seconds (`bpm: 60`, so one beat is one second of the recording) and `offsetBeats` at the entry point: the clip starts at its `sourceOffset` and then repeats the loop. Fades are not applied in the Session; the clip's gain and gain automation are, read at recording seconds. A clip shorter than its first pass loops only up to where the Arrangement stops (the same holds for a MIDI loop that ends after the clip). File-backed audio has no Session clip. A MIDI clip in the Session plays one stretch of its content on every pass: its window `[sourceOffset, sourceOffset + duration)`, or for a looped clip the loop alone, `[startBeat, startBeat + min(loop length, duration))`, so a pass never replays the notes before the loop. The lead-in before a loop and an entry inside it are Arrangement-only; `renderSession` renders the same stretch.

Gain automation repeats with the loop: its point times are seconds of the recording, and on every pass the curve is read at the position being played (the first pass from `sourceOffset` to the loop end, later passes from the loop start to its end). Edge fades set at the recording's start and end therefore smooth every seam, and the value steps from the curve at the loop's last frame to the curve at its first. A left trim moves `sourceStart` by the recording distance. Known limit: a file-backed clip whose first pass starts far before its loop decodes everything from the entry point to the loop end into memory as one buffer (a loop that contains the entry reads only the loop); a clip that enters at or inside the loop is the efficient case.

A `.dawproject` file stores the loop as `loopStart` and `loopEnd` on the `Clip`, in its `contentTimeUnit`: seconds of the recording for audio, beats for MIDI (a MIDI clip in a seconds lane reads back as beats). Audio clips also write `playStart`, the clip's `sourceOffset`, and `playStop` = `playStart` + the clip's duration, capped at the end of the recording: where the audio would stop if it did not loop. Audiorective reads the window from `playStart` to the end of the recording and the clip's length from `duration`; `playStop` is advisory and must only lie after `playStart` and inside the recording, so a file whose `playStop` marks the content or loop end opens. It requires `loopStart < loopEnd` with the loop inside the recording. Files without loop attributes open as before.

## Pitch-preserving clip stretch

`Workspace.prepareAudioClipStretch(clipId, ratio, processor, { anchors?, signal? })` renders a stretched clip without touching the Project, and the app applies it inside its own undo transaction.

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

To warp a clip, pass interior anchors: for 48 kHz PCM, `{ ratio: 1, anchors: [{ sourceFrame: 48000, outputFrame: 62400 }] }` moves the point from 1.0 to 1.3 seconds while holding total length. `audioClipTimeMap(clip)` exposes `sourceDuration`, `outputDuration`, `sourceToOutput(seconds)` and `outputToSource(seconds)`. Its piecewise-linear conversion also projects source-relative gain into playback time.

A stretched clip is saved in the form Bitwig Studio writes: the outer clip's place and fades, and inside it one nested clip whose `Warps` play the **original** audio file (`Audio algorithm="stretch"`, written once, named after the first clip that uses it) through the clip's time map. The `Warp` points are the clip's ends and each anchor, plus a point wherever the song's tempo changes inside the clip, because a warp that is steady in beats is not steady in seconds across a tempo change. Another DAW stretches the clip with its own engine. The clip's pitch-correct render is stored beside this in the folder `audiorective/render/` (one float32 WAV for all clips cut from or copied from the same render) with a `render` record in `audiorective/state.json` that names the original file, the window, the clip's length, a hash of the window's samples, the ratio and the anchors. Another DAW ignores the folder, and Bitwig drops it when it saves. A reader opens the clip with that render, with no stretch processor and no warning, as long as the record still equals the file's `Warps`; if the warp points, the tempo or the audio file changed, or the folder is gone, it ignores the render and opens as described under "Stretched audio from another DAW". A clip that is only a varispeed placeholder (no processor was available) stores no render, and a clip rendered on open stores its render. A stretched clip therefore adds its rendered audio to the size of the file (the original window plus a render of the stretched length). A save of an opened clip that did not change leaves its XML untouched; an edit (move, trim, resize, split, duplicate, fades, gain, name) rewrites only the values that changed, keeps the nested form and the original file path, and regenerates the `Warps` from the time map only when the clip's window or speed changed. A file this package wrote before this form (the rendered WAV as the clip, the original in `audiorective/source/` and the ratio in the details entry) still opens with the render as playback and is saved in the new form. Use `project.hasFileBackedAudio` to choose a streaming save when a clip's recording is file-backed.

### Stretched audio from another DAW

A `.dawproject` that another DAW wrote can hold audio of one tempo in a song of another (Bitwig Studio writes `Warps` with `Audio algorithm="stretch"` and `Warp` points). The reader turns such a clip into an audio clip with `stretch = { ratio, source, anchors? }`: `source` is the window of the original file the markers cover, `ratio` is timeline seconds over audio seconds through the tempo map (`round(frames * ratio)` is the clip's length in frames, so it is within 1/frames of the exact quotient), and each interior place where the speed changes becomes an anchor (a warp marker that changes the slope, or a tempo change inside the clip). Markers whose speed equals the tempo map's (a clip dropped in at its own tempo) stay ordinary clips. The clip's playable audio is a **varispeed placeholder** made with core `resamplePCM`: exactly `round(frames * ratio)` frames at the source's rate, every segment between anchors resampled to its own length, so the clip has the right length and each anchor lands on its frame while the pitch moves with the speed.

Pass a stretch engine to get the pitch back: `WorkspaceOptions.stretch` takes the same `WaveStretchProcessor` as `WavePlayerOptions.stretch`; `TimeStretch` from `@audiorective/effects/time-stretch` fits (see [Effects](./effects.md)).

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
