---
title: Score in a Song
---

`@audiorective/daw/score` keeps a notation editor's data inside a `Project`: the instrument of each part, spelling, string and fret choices, marks, key, repeats, with undo, authors and agent operations. The rules come from [`@audiorective/score`](./score.md). This entry is where they meet a song: it is the only place that writes, and it never touches the audio graph or the DAWproject codec. The `daw` root does not re-export it, so a project that does not edit scores loads none of it.

## Wire it into an app

The entry needs one value from the app, a `ScoreEnv`: which marks a song may use and the tempo in beats per second. Pass it as a function so each call sees the tempo now. Register the operations once per `Project`.

```ts
import { builtinRegistry } from "@audiorective/score";
import {
  midiClipsOf,
  proposeKeyAndMeterOperation,
  readOperation,
  setKeyOperation,
  setMarkOperation,
  setRepeatOperation,
  setTempoOperation,
  setTimeSignatureOperation,
  writeRangeOperation,
  type ScoreEnv,
} from "@audiorective/daw/score";

const env = (): ScoreEnv => ({ registry: builtinRegistry(), beatsPerSecond: project.tempoMap.initialBpm / 60 });

project.operations.register(readOperation(env));
project.operations.register(setMarkOperation(midiClipsOf, env));
project.operations.register(writeRangeOperation(env));
project.operations.register(setTempoOperation(env));
project.operations.register(setTimeSignatureOperation());
project.operations.register(setKeyOperation());
project.operations.register(setRepeatOperation());
project.operations.register(proposeKeyAndMeterOperation());
```

Register these operations as they are rather than wrapping them in operations of your own. An agent finds them by these names (`score.setKey`, `score.setTempo`, `score.setMark` and the rest) through `run_operation`, and each one already checks its arguments, writes its data and lays the sound in one undo step under the caller's author. Data of your own app that an agent may change goes the same way: define an operation for it with `defineOperation` and register it beside these. An agent never writes `project.extension` directly.

A track becomes a part when `partsExt` says which instrument it is. A track with no entry is a piano.

```ts
import { partsExt, readParts } from "@audiorective/daw/score";

project.extension(partsExt).set({ [trackId]: "violin" });
console.log(readParts(project)); // [{ trackId, clipId, instrument: "violin" }]
```

## What the song stores

The entry defines seven extensions, saved in the song file as `extensions/<id>/data.json`. Other programs ignore them; a file saved once through Bitwig loses them.

| Extension     | Id               | Holds                                                                                  |
| ------------- | ---------------- | -------------------------------------------------------------------------------------- |
| `partsExt`    | `score.parts`    | The instrument of each MIDI track                                                      |
| `spellingExt` | `score.spelling` | How a note is written (`"sharp"`, `"flat"` or a name like `"Cb"`) where a person chose |
| `fretsExt`    | `score.frets`    | String and fret for the notes where a person chose                                     |
| `marksExt`    | `score.marks`    | Marks on notes and between notes, and the song's mark settings                         |
| `layersExt`   | `score.layers`   | What score wrote onto each note (curve and velocity), so it can give it back           |
| `keyExt`      | `score.key`      | The key signature                                                                      |
| `repeatsExt`  | `score.repeats`  | Repeat marks by measure                                                                |

Notes are never stored twice. A mark names a note by its id and the note stays in the clip.

## Marks and sound in one edit

A mark that makes sound has to change the notes' curves and velocities, and that change has to be part of the same undo step as the mark. Call `syncScore` inside the same `project.edit` or operation that changes the marks. It sweeps marks of notes that no longer exist, then lays the curves and velocities for the clips you name (every clip when none).

```ts
import { marksExt, syncScore } from "@audiorective/daw/score";
import { builtinRegistry, emptyMarks, withNoteMark } from "@audiorective/score";

const env = { registry: builtinRegistry(), beatsPerSecond: project.tempoMap.initialBpm / 60 };
project.edit("Accent", () => {
  project.extension(marksExt).set(withNoteMark(emptyMarks(), ["note-1"], "accent", {}));
  syncScore(project, env);
});
```

A curve or velocity someone else changed after score wrote it is theirs: `syncScore` leaves that note alone and returns its id in `detached`. Anything that can shorten a note goes through `editNotes(project, clip, env, change)`, which hands score's curves back before the edit and lays them again after, so no curve outlasts its note. `writeRange` rewrites the notes of a beat range in place, so the marks of notes that stay keep their notes.

## Agents write through operations

An agent edits a song through `apply_edits`, which offers the `Project` methods. It does not offer `Project.extension`: app data owned by an extension is not writable that way. **Agent-writable app data goes through `defineOperation`.** The operation checks the arguments, writes the extension and calls `syncScore` inside one undo step under the caller's author. This is why every setter has an operation factory. Agents call them with `run_operation`; an app calls them with `project.operations.call`.

| Operation                  | Does                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| `score.read`               | Reads the score as text with note ids (read-only)                                                 |
| `score.setMark`            | Sets or clears a note mark or a range mark                                                        |
| `score.writeRange`         | Replaces the notes of a beat range (one voice with `voice`), keeping the marks of notes that stay |
| `score.writeDrumPattern`   | Writes a drum part from a one-line pattern                                                        |
| `score.setTempo`           | Sets the tempo: the start, from a measure on, or the whole list of changes                        |
| `score.setTimeSignature`   | Sets the meter from a measure on and resizes the parts                                            |
| `score.setMeasureCount`    | Grows or shrinks every part to a number of measures                                               |
| `score.setKey`             | Sets the key signature                                                                            |
| `score.setSpelling`        | Chooses how notes are written (`"Cb"`, `"B#"`, `"sharp"`), or clears it                           |
| `score.setVoice`           | Chooses the voice (1 stems up, 2 stems down) of notes, or clears it                               |
| `score.setRepeat`          | Sets or clears the repeat marks of one measure                                                    |
| `score.proposeKeyAndMeter` | Turns analysis results into a proposal (read-only; nothing is written)                            |
| `score.exportMusicXml`     | Reads the score as MusicXML text (read-only)                                                      |

Analysis results are proposals. `score.proposeKeyAndMeter` returns the `score.setKey` and `score.setTimeSignature` calls that would write them; a person or an agent applies them.

## Words for people

The entry holds no words of its own language. Every operation factory takes `{ label }` for its undo step (default an English name such as "Tempo"), and `ScoreEnv.instrumentName` names instruments in `score.read` and in the tracks a MusicXML import creates.

```ts
import { setTempoOperation } from "@audiorective/daw/score";
import { builtinRegistry } from "@audiorective/score";

const env = () => ({ registry: builtinRegistry(), beatsPerSecond: project.tempoMap.initialBpm / 60 });
project.operations.register(setTempoOperation(env, { label: "速度" }));
```

## Marks that shape the playback

A mark's `playback` function answers with events for the playback copy only: the sustain pedal (`pedal`, a range) becomes a CC64 controller lane on the part's track, a `fermata` dips the tempo over its note (1.8 times as long by default, for every part), `rit.` and `accel.` ramp the tempo in a straight line to their `target` and hold it, and `atempo` brings the written tempo back. A written tempo change also brings the written tempo back and ends a ramp it falls in. Pass the registry to turn them on, and the written Project is never changed:

```typescript fragment: the playback copy
const playback = createPlayback(project, { registry });
```

## Repeats play through a second project

A transport has no jumps, so a piece with repeats plays from a project that holds it unrolled: the same tracks, samplers, mixer, buses and sends, the signatures along the played order, and each part's notes in the order they sound. `createPlayback(written)` builds it; `refresh()` brings it in step after every edit and changes only what differs. Hand `mirror.project` to a `Workspace` for playing and keep editing the written one. Nothing is written back.

```ts
import { createPlayback } from "@audiorective/daw/score";

const mirror = createPlayback(project);
project.edit("Add a repeat", () => {
  /* edit the written project */
});
const plan = mirror.refresh();
console.log(plan.straight, plan.totalBeats);
```

## MusicXML in a project

`exportScore(project)` returns the MusicXML text and what the file could not hold. `importScore(project, text, options)` replaces the song's parts, key, meters, tempo and tempo changes, marks, spelling, frets and repeats with a file's, as one undo step, and returns what the model could not hold. Use `importMusicXml` from `@audiorective/score/musicxml` and `applyScoreDoc` when you want to show a report before applying.

An import removes every track. If the app keeps something beside the score (a shared reverb bus and the sends to it, for example), put it back in `restore`, which runs inside the same edit. Pass `zones` to give each new track a sampler, `label` for the undo step and `author` to record who did it.

```ts
import { importScore } from "@audiorective/daw/score";
import { builtinRegistry } from "@audiorective/score";

declare const xml: string;
const dropped = importScore(project, xml, {
  env: { registry: builtinRegistry(), beatsPerSecond: 2 },
  author: "you",
  restore: (p) => {
    p.addTrack("Room", "bus", { id: "room", busRole: "effect" });
  },
});
console.log(dropped);
```

## Reference

### Extensions and readers

<!-- api: daw/score partsExt spellingExt fretsExt marksExt layersExt keyExt repeatsExt ScoreEnv ScoreOperationOptions Part MidiProjectClip readParts midiClip midiClipsOf measureMapOf measureCount readKey readMeter readTempo readRepeats -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/daw. Edit the JSDoc in packages/daw/src, not this block. -->

Which instrument each MIDI track is, saved in the song so undo and reopen keep it.

```typescript fragment: generated from the declarations
partsExt: ExtensionDefinition<Record<string, InstrumentId>>;
```

Enharmonic choices by note ID (only where a note differs from the default spelling).

```typescript fragment: generated from the declarations
spellingExt: ExtensionDefinition<Record<string, Spelling>>;
```

String (1 = highest) and fret by note ID, where a player chose them; other notes are fingered automatically.

```typescript fragment: generated from the declarations
fretsExt: ExtensionDefinition<
  Record<
    string,
    Readonly<{
      string: number;
      fret: number;
    }>
  >
>;
```

Marks on the score (articulations, dynamics, slurs, guitar techniques, an app's own) and the song's mark settings.

```typescript fragment: generated from the declarations
marksExt: ExtensionDefinition<
  Readonly<{
    notes: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, unknown>>>>>>;
    ranges: readonly RangeMark[];
    settings: ScoreSettings;
  }>
>;
```

What score manages on notes: the curve and velocity it found and what it wrote, by note ID. Each record names its clip.

```typescript fragment: generated from the declarations
layersExt: ExtensionDefinition<
  Record<
    string,
    Readonly<{
      clipId: string;
      curve?: Readonly<{
        manual: Expression | null;
        wrote: string;
      }>;
      velocity?: Readonly<{
        base: number;
        wrote: number;
      }>;
    }>
  >
>;
```

The piece's key signature: how many sharps (positive) or flats (negative), and major or minor. Score data: it does not change how the piece sounds.

```typescript fragment: generated from the declarations
keyExt: ExtensionDefinition<
  Readonly<{
    fifths: number;
    mode?: KeyMode;
  }>
>;
```

Repeat bars, endings, Segno, Coda, Fine and D.C./D.S. by measure (counting from 0). The score keeps them; playback unrolls them into a second Project.

```typescript fragment: generated from the declarations
repeatsExt: ExtensionDefinition<Readonly<Record<string | number, MeasureMarks>>>;
```

What score needs to turn marks into sound: the marks a song may use and the tempo. `instrumentName` is the name an app shows for an instrument (the part names a MusicXML import creates and the `Part` lines of `score.read`); without it the English names of `INSTRUMENTS` are used.

```typescript fragment: generated from the declarations
type ScoreEnv = Readonly<{
  registry: MarkRegistry;
  beatsPerSecond: number;
  instrumentName?: (id: InstrumentId) => string;
}>;
```

| Member           | What it does                                                                    |
| ---------------- | ------------------------------------------------------------------------------- |
| `registry`       | The marks the song may use.                                                     |
| `beatsPerSecond` | The tempo in beats per second (`bpm / 60`), for marks that sound in time.       |
| `instrumentName` | The name to show for an instrument; default: its English name in `INSTRUMENTS`. |

What every score operation factory (`setTempoOperation`, `writeRangeOperation` and the others) accepts.

```typescript fragment: generated from the declarations
type ScoreOperationOptions = Readonly<{
  label?: string;
}>;
```

| Member  | What it does                                                                                                                          |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `label` | The label of the operation's Undo step; default: an English name such as "Tempo". An app that speaks another language passes its own. |

One part of the piece: a MIDI track, its first clip and the instrument the song says it is.

```typescript fragment: generated from the declarations
type Part = Readonly<{
  trackId: string;
  clipId: string;
  instrument: InstrumentId;
}>;
```

| Member       | What it does                                                               |
| ------------ | -------------------------------------------------------------------------- |
| `trackId`    | The ID of the track.                                                       |
| `clipId`     | The ID of the track's first clip, which holds the part's notes.            |
| `instrument` | The instrument saved for the track (`partsExt`); piano when none is saved. |

```typescript fragment: generated from the declarations
type MidiProjectClip = Extract<
  ProjectClip,
  {
    kind: "midi";
  }
>;
```

| Member           | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | The clip's unique ID within its Project (for example `"clip-3"`); never reused after the clip is removed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `kind`           | Always `"midi"`; tells a MIDI clip from an audio clip (`"audio"`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `midi`           | The note model: `clip.midi.notes.value`, `clip.midi.edit(draft => ...)`, `clip.midi.setNotes(notes)`. Note selection belongs to the app, not the project.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `timeBase`       | The unit of `time`, `duration`, `sourceOffset` and the note and event times: `"beats"` follow the tempo, `"seconds"` stay where they are when it changes (and have no loop).                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `duration`       | The clip length in its time base (beats by default).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `sourceOffset`   | The content beat where the clip's start sits: the clip plays content `[sourceOffset, sourceOffset + duration)`. 0 for a new clip; may be negative.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `loop`           | The part of the content that repeats until `duration`, in content beats. Set with `Project.setClipLoop`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `sourceEvents`   | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `released`       | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `time`           | The position in project beats, or project seconds for a seconds clip. Tracked.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `events`         | Copies preserve the clip's event owner when a caller edits returned bytes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `playbackEvents` | The clip's MIDI messages in order, `beat` in the clip's time base (beats, or seconds for a seconds clip) from the clip's start: the window `[sourceOffset, sourceOffset + duration)` of the content (or its loop passes). A note crossing a window edge is shortened, the latest controller, bend, pressure and program values before the window are carried to its start and to each loop pass start (bank select, program change, controllers, then bend and pressure), and a sustain pedal still down at a pass end is released there, whether or not the content goes on. The stored notes are not changed. |
| `dispose`        | Release the Project's MIDI clips and history. Safe to call twice; the Project is unusable afterwards.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

The parts in track order, with the instrument the song says each one is.

```typescript fragment: generated from the declarations
function readParts(project: Project): Part[];
```

The MIDI clip with this ID, in any track.

```typescript fragment: generated from the declarations
function midiClip(project: Project, clipId: string): MidiProjectClip | undefined;
```

Every MIDI clip of the Project, in track order.

```typescript fragment: generated from the declarations
midiClipsOf: (project: Project) => MidiProjectClip[]
```

The piece's measures: the Project's meter map laid over the length of the first part's clip (8 measures without one).

```typescript fragment: generated from the declarations
function measureMapOf(project: Project, parts?: readonly Part[]): MeasureMap;
```

The number of measures in the piece.

```typescript fragment: generated from the declarations
function measureCount(project: Project, parts?: readonly Part[]): number;
```

The piece's key; C major when none was set.

```typescript fragment: generated from the declarations
readKey: (project: Project) => KeyData;
```

The signature the piece starts in and where it changes, as the Project holds them.

```typescript fragment: generated from the declarations
function readMeter(project: Project): {
  initial: readonly [number, number];
  changes: SignatureChange[];
  text: string;
};
```

The tempo the piece starts at, in quarter notes per minute.

```typescript fragment: generated from the declarations
readTempo: (project: Project) => number;
```

The marks, the order the measures play in (written measure numbers from 0) and what is wrong with the structure.

```typescript fragment: generated from the declarations
function readRepeats(project: Project): {
  marks: RepeatMarks;
} & PlaybackResult;
```

<!-- /api -->

### Edits and operations

<!-- api: daw/score syncScore editNotes writeRange setMark setLyric lyricOf setDynamicsMode setNaturalVibrato setTempo readTempoChanges setTimeSignature setKey setSpelling setMeasureCount setRepeat trimRepeatMarks readOperation setMarkOperation writeRangeOperation writeDrumPatternOperation setTempoOperation setTimeSignatureOperation setKeyOperation setSpellingOperation setMeasureCountOperation setRepeatOperation proposeKeyAndMeterOperation exportMusicXmlOperation -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/daw. Edit the JSDoc in packages/daw/src, not this block. -->

Bring the song's derived data in step with its marks: sweep orphan records, then layer the curves and velocities of the given clips (every clip when none are given). Returns the notes score left alone because someone else changed them.

```typescript fragment: generated from the declarations
function syncScore(
  project: Project,
  env: ScoreEnv,
  clips?: readonly MidiProjectClip[],
): {
  detached: string[];
};
```

Change a clip's notes (`change` edits the draft) so that no curve outlasts its note, and bring the sound in step. A curve may not run past its note, so before `change` the curves score wrote are handed back (what is left is a curve someone drew, if any); afterwards what the change shortened is cut and score lays its curves over the notes as they now are. Use it for every edit that can shorten a note; call inside `project.edit`.

```typescript fragment: generated from the declarations
function editNotes(
  project: Project,
  clip: MidiProjectClip,
  env: ScoreEnv,
  change: (draft: Parameters<Parameters<MidiProjectClip["midi"]["edit"]>[0]>[0]) => void,
): void;
```

Call inside `project.edit` or an operation. Notes that stay are changed where they are; only notes that are really gone leave, and their marks and curve records go in the same sweep. Curves are layered again afterwards. With `scope.voice` only the notes of that voice (and `scope.staff`) are replaced and the other voice stays; without it every voice of the range is replaced.

```typescript fragment: generated from the declarations
function writeRange(
  project: Project,
  clip: MidiProjectClip,
  from: number,
  to: number,
  asked: readonly WrittenNote[],
  env: ScoreEnv,
  scope?: WriteScope,
): WriteRangeResult;
```

Set or clear a mark, and lay its sound (velocity steps, gain curves) with `syncScore` in the same step, so no separate `syncScore` call is needed. Call inside `project.edit` or an operation, and the mark and its sound are one undo step. Throws a RangeError for anything it cannot place.

```typescript fragment: generated from the declarations
function setMark(
  project: Project,
  clips: readonly MidiProjectClip[],
  env: ScoreEnv,
  args: SetMarkArgs,
): {
  marked: number;
};
```

Set (or, with a null line, clear) one verse of a note's lyric and leave the other verses as they are. Call inside `project.edit` or an operation. The mark goes when no verse is left.

```typescript fragment: generated from the declarations
function setLyric(
  project: Project,
  clips: readonly MidiProjectClip[],
  env: ScoreEnv,
  args: {
    noteId: string;
    verse: number;
    line: LyricLine;
  },
): void;
```

A note's lyric as stored, or undefined.

```typescript fragment: generated from the declarations
lyricOf: (project: Project, noteId: string) => LyricData | undefined;
```

Choose how dynamics sound for the whole song (see `DynamicsMode`); `undefined` goes back to the default. Call inside an edit.

```typescript fragment: generated from the declarations
function setDynamicsMode(project: Project, env: ScoreEnv, mode: DynamicsMode | undefined): void;
```

Turn natural vibrato (what instruments play by themselves on long notes) on or off for the whole song. On is the default and is stored as no setting. Call inside an edit.

```typescript fragment: generated from the declarations
function setNaturalVibrato(project: Project, env: ScoreEnv, on: boolean): void;
```

Set the tempo: the starting tempo, a tempo from a place on, or the whole list of changes (see `SetTempoArgs`). Tempos are 30 to 240 quarter notes per minute. Marks that sound in time (a vibrato's speed) follow the starting tempo in the same step. Call inside `project.edit` or an operation, so the tempo and the sound are one Undo step. Throws a RangeError, naming what is accepted, for a tempo outside the range, a place the piece does not have, or arguments that mix the forms.

```typescript fragment: generated from the declarations
function setTempo(project: Project, env: ScoreEnv, args: SetTempoArgs): SetTempoResult;
```

The tempo changes after the start, as the measure (from 1) and offset they sit at; empty when the tempo never changes.

```typescript fragment: generated from the declarations
function readTempoChanges(project: Project): SetTempoResult["changes"];
```

Set the time signature from measure `fromMeasure` (counting from 1; the whole piece when absent) to the end of the piece. Later changes are replaced, and a change equal to the signature already in force is not stored. The parts' clips are resized to a whole number of measures that still holds every note, and notes stay at their beats. Call inside `project.edit` or an operation, so the meter and the new length are one Undo step. Throws a RangeError for a signature the score cannot lay out or a measure the piece does not have.

```typescript fragment: generated from the declarations
function setTimeSignature(project: Project, args: SetTimeSignatureArgs): SetTimeSignatureResult;
```

Set the key of the whole piece. Call inside `project.edit` or an operation. Throws a RangeError for a signature outside -7 (seven flats) to 7 (seven sharps) or an unknown mode.

```typescript fragment: generated from the declarations
function setKey(
  project: Project,
  args: SetKeyArgs,
): {
  key: string;
};
```

Choose how notes are written. Call inside `project.edit` or an operation. A name is checked against the note's written pitch (the sounding pitch plus the part's transposition); a RangeError lists the accepted names. Nothing is changed when any entry is refused.

```typescript fragment: generated from the declarations
function setSpelling(project: Project, args: SetSpellingArgs): SetSpellingResult;
```

Grow or shrink every part to `count` measures. New measures repeat the last measure's time signature and are empty; a shorter piece loses its last measures, their time signature changes and the repeat marks that point past the end. Call inside `project.edit` or an operation, so the length and the trimmed marks are one Undo step. Throws a RangeError for a count that is not a whole number from 1 to 512, or for a song with no part.

```typescript fragment: generated from the declarations
function setMeasureCount(project: Project, args: SetMeasureCountArgs): SetMeasureCountResult;
```

Set the repeat marks of a measure (counting from 1), or clear them. The marks replace what the measure had. Call inside `project.edit` or an operation. A structure that cannot play (a D.S. with no Segno) is stored and shows in `problems`; it does not stop the edit. Throws a RangeError for a measure the piece lacks or marks that are not marks.

```typescript fragment: generated from the declarations
function setRepeat(project: Project, args: SetRepeatArgs): SetRepeatResult;
```

Drop repeat marks that point past the end of the piece, and cut a volta that runs past it. Call inside the edit that changed the length.

```typescript fragment: generated from the declarations
function trimRepeatMarks(project: Project): void;
```

The read-only operation agents call to read the score as text: one line per measure per part.

```typescript fragment: generated from the declarations
function readOperation(env: () => ScoreEnv): ProjectOperation<
  {
    clipId?: string;
  },
  string
>;
```

The operation agents call (MCP `run_operation` or `project.operations.call`) to set or clear a mark. One Undo step under the caller's author; its sound is layered in the same step.

```typescript fragment: generated from the declarations
function setMarkOperation(
  clipsOf: (project: Project) => MidiProjectClip[],
  env: () => ScoreEnv,
  options?: ScoreOperationOptions,
): ProjectOperation<
  SetMarkArgs,
  {
    marked: number;
  }
>;
```

The operation agents call (MCP `run_operation` or `project.operations.call`) to rewrite a range of a part. One Undo step under the caller's author.

```typescript fragment: generated from the declarations
function writeRangeOperation(
  env: () => ScoreEnv,
  options?: ScoreOperationOptions,
): ProjectOperation<
  {
    clipId: string;
    from: number;
    to: number;
    notes: WrittenNote[];
    voice?: Voice;
    staff?: 0 | 1;
  },
  WriteRangeResult
>;
```

`score.writeDrumPattern`: replace the hits of a drum part in some measures with a pattern. The pattern syntax is the one of `parseDrumPattern` (`hh: xxxxxxxx | sd: ..x...x. | bd: x...x...`: lanes of pieces, `x` a hit and `.` a rest, one cell per eighth by default). The hits that stay keep their marks, as with `score.writeRange`. One Undo step under the caller's author.

```typescript fragment: generated from the declarations
function writeDrumPatternOperation(
  env: () => ScoreEnv,
  options?: ScoreOperationOptions,
): ProjectOperation<
  {
    clipId: string;
    fromMeasure: number;
    pattern: string;
    cell?: NonNullable<PatternOptions["cell"]>;
    repeat?: number;
  },
  WriteDrumPatternResult
>;
```

The operation agents call (MCP `run_operation` or `project.operations.call`) to set the tempo. One Undo step under the caller's author.

```typescript fragment: generated from the declarations
function setTempoOperation(env: () => ScoreEnv, options?: ScoreOperationOptions): ProjectOperation<SetTempoArgs, SetTempoResult>;
```

The operation agents call (MCP `run_operation` or `project.operations.call`) to change the time signature. One Undo step under the caller's author.

```typescript fragment: generated from the declarations
function setTimeSignatureOperation(options?: ScoreOperationOptions): ProjectOperation<SetTimeSignatureArgs, SetTimeSignatureResult>;
```

The operation agents call (MCP `run_operation` or `project.operations.call`) to set the key. One Undo step under the caller's author.

```typescript fragment: generated from the declarations
function setKeyOperation(options?: ScoreOperationOptions): ProjectOperation<
  SetKeyArgs,
  {
    key: string;
  }
>;
```

The operation agents call (MCP `run_operation` or `project.operations.call`) to choose how notes are written. One Undo step under the caller's author.

```typescript fragment: generated from the declarations
function setSpellingOperation(options?: ScoreOperationOptions): ProjectOperation<SetSpellingArgs, SetSpellingResult>;
```

The operation agents call (MCP `run_operation` or `project.operations.call`) to set the number of measures. One Undo step under the caller's author.

```typescript fragment: generated from the declarations
function setMeasureCountOperation(options?: ScoreOperationOptions): ProjectOperation<SetMeasureCountArgs, SetMeasureCountResult>;
```

The operation agents call (MCP `run_operation` or `project.operations.call`) to set or clear the repeat marks of a measure. One Undo step under the caller's author.

```typescript fragment: generated from the declarations
function setRepeatOperation(options?: ScoreOperationOptions): ProjectOperation<SetRepeatArgs, SetRepeatResult>;
```

The operation agents call (MCP `run_operation` or `project.operations.call`) to turn analysis results into a key and a meter proposal. It reads only and makes no Undo step; the caller applies what it likes with the `apply` calls it returns.

```typescript fragment: generated from the declarations
function proposeKeyAndMeterOperation(): ProjectOperation<
  ProposeKeyAndMeterArgs,
  Readonly<{
    key?:
      | Readonly<{
          ok: true;
          fifths: number;
          mode: KeyMode;
          name: string;
          confidence: number;
          note: string;
          codes: readonly string[];
          runnerUp?: string;
        }>
      | Readonly<{
          ok: false;
          code: "low-confidence" | "unknown-tonic" | "few-beats" | "not-increasing" | "uneven" | "bars-disagree" | "bar-length" | "unreadable";
          reason: string;
          detail?: Readonly<Record<string, number>>;
        }>;
    meter?:
      | Readonly<{
          ok: true;
          numerator: number;
          denominator: number;
          bpm: number;
          beatsPerBar: number;
          bars: number;
          confidence: number;
          note: string;
          codes: readonly string[];
          drift?: Readonly<{
            from: number;
            to: number;
          }>;
        }>
      | Readonly<{
          ok: false;
          code: "low-confidence" | "unknown-tonic" | "few-beats" | "not-increasing" | "uneven" | "bars-disagree" | "bar-length" | "unreadable";
          reason: string;
          detail?: Readonly<Record<string, number>>;
        }>;
    apply: readonly Readonly<{
      operation: "score.setKey" | "score.setTimeSignature" | "score.setTempo";
      args: Readonly<Record<string, unknown>>;
    }>[];
    error?: string;
  }>
>;
```

The operation agents call to read the score as MusicXML. A query: it changes nothing.

```typescript fragment: generated from the declarations
function exportMusicXmlOperation(options?: { metadata?: ScoreMetadataWriter }): ProjectOperation<Record<string, never>, string>;
```

<!-- /api -->

### Playback and MusicXML

<!-- api: daw/score createPlayback PlaybackMirror readScoreDoc exportScore importScore applyScoreDoc ApplyScoreOptions instrumentsOf -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/daw. Edit the JSDoc in packages/daw/src, not this block. -->

Build the playback mirror of a written Project and fill it. Call `refresh()` after edits and `dispose()` when done. `options.registry` turns on the marks that shape the playback.

```typescript fragment: generated from the declarations
function createPlayback(written: Project, options?: PlaybackOptions): PlaybackMirror;
```

```typescript fragment: generated from the declarations
type PlaybackMirror = Readonly<{
  project: Project;
  plan(): UnrollPlan;
  refresh(): UnrollPlan;
  dispose(): void;
}>;
```

| Member    | What it does                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------- |
| `project` | The Project to hand to a `Workspace` for playing. Same track and clip IDs as the written Project. |
| `plan`    | The plan of the last refresh.                                                                     |
| `refresh` | Bring the mirror in step with the written Project; returns the new plan.                          |
| `dispose` | —                                                                                                 |

The song as a `ScoreDoc`: parts with sounding notes (the note IDs are the note keys), key, meters, tempo, marks, spelling, frets and repeats; `metadata` adds the app's own fields.

```typescript fragment: generated from the declarations
function readScoreDoc(project: Project, metadata?: ScoreMetadataWriter): ScoreDoc;
```

The song as MusicXML text, and what the file format could not hold.

```typescript fragment: generated from the declarations
function exportScore(
  project: Project,
  options?: ExportOptions & {
    metadata?: ScoreMetadataWriter;
  },
): {
  xml: string;
  skipped: Dropped[];
};
```

Read MusicXML text and replace the score with it. Returns what the model could not hold. Throws `MusicXmlError` for text that is not MusicXML this importer reads.

```typescript fragment: generated from the declarations
function importScore(project: Project, text: string, options: ApplyScoreOptions): Dropped[];
```

Replace the score with `doc`: every part and its clip, the key, the time signatures, the tempo and its changes, the marks, spelling, frets, lyrics and repeats, and the title. One undoable edit; nothing is changed if it throws. Throws a RangeError for a doc with no part or a time signature, key or tempo the score cannot hold.

```typescript fragment: generated from the declarations
function applyScoreDoc(project: Project, doc: ScoreDoc, options: ApplyScoreOptions): void;
```

What `applyScoreDoc` and `importScore` take.

```typescript fragment: generated from the declarations
type ApplyScoreOptions = {
  env: ScoreEnv;
  zones?: ReadonlyMap<InstrumentId, readonly SamplerZoneInput[]>;
  author?: string;
  label?: string;
  restore?: (project: Project) => void;
  readMetadata?: (project: Project, file: ScoreFileMetadata) => void;
};
```

| Member         | What it does                                                                                                                                                                                                                                                                                                                                        |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env`          | The marks the song may use, the tempo, and the instrument names for the tracks it creates.                                                                                                                                                                                                                                                          |
| `zones`        | The sampler zones of each instrument. An instrument without an entry gets a track without a sampler (tests).                                                                                                                                                                                                                                        |
| `author`       | Who makes the edit, recorded in the history entry. Default: no author.                                                                                                                                                                                                                                                                              |
| `label`        | The label of the Undo step. Default: "Import MusicXML".                                                                                                                                                                                                                                                                                             |
| `restore`      | Called inside the edit once the parts and their data are written, before the marks are laid out. The import removes every track of the Project, so this is where an app puts back what it keeps beside the score (a shared reverb bus and the sends to it, for example).                                                                            |
| `readMetadata` | Called inside the edit, after the tracks and the score's own data are written, with the file's metadata (`{}` when it had none) and the tracks made for its parts in file order (`parts[i].id` is the MusicXML part id the metadata names). An app reads its own fields here, and clears what it kept for the old tracks, which the import removed. |

Every instrument a doc plays, so the caller can load their samplers before the edit.

```typescript fragment: generated from the declarations
instrumentsOf: (doc: ScoreDoc) => InstrumentId[]
```

<!-- /api -->

## Common errors

| Message                                                                                                                                 | Cause                                                                                                                                                                       | Fix                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `No part with clip "…".`                                                                                                                | `score.read` or `score.writeDrumPattern` got an id that is no part                                                                                                          | Use a `clipId` from `readParts` or `score.read`.                                            |
| `No note "…".`                                                                                                                          | `score.setSpelling` got a note ID that is in no part                                                                                                                        | Use an ID from `score.read` (after `@`).                                                    |
| `Voice for "…" must be 1, 2 or null, …`                                                                                                 | `score.setVoice` got a voice other than 1, 2 or null                                                                                                                        | Pass 1, 2 or null.                                                                          |
| `Note "…" is a drum hit; a drum staff has its own voices …`                                                                             | `score.setVoice` named a note of a drum part                                                                                                                                | Leave drum notes out.                                                                       |
| `The range is written in voice N, so a note's "voice" must be N or left out, …`                                                         | `score.writeRange` got a `voice` for the range and a note whose own `voice` differs                                                                                         | Leave the note's `voice` out, or write the other voice in its own call.                     |
| `Note pitch N is not on staff S (…); write each staff in its own call.`                                                                 | `score.writeRange` got `staff` and a note on the other staff of a piano                                                                                                     | Write each staff in its own call.                                                           |
| `Note "…" is a drum hit; a drum has no spelling.`                                                                                       | `score.setSpelling` named a note of a drum part                                                                                                                             | Leave drum notes out.                                                                       |
| `"…" is not a written note name. …`                                                                                                     | a `name` in `score.writeRange` has no letter, accidental and octave                                                                                                         | Write a name such as `"Cb6"`.                                                               |
| `Note "…" is MIDI pitch …, but pitch … was also given; …`                                                                               | a note gave both `name` and a `pitch` that differ                                                                                                                           | Give `name` alone.                                                                          |
| `The measure count must be a whole number from 1 to 512, not ….`                                                                        | `score.setMeasureCount` got 0, a fraction or too many                                                                                                                       | Pass a whole number from 1 to 512.                                                          |
| `The song has no part to resize.`                                                                                                       | `score.setMeasureCount` on a song with no MIDI track                                                                                                                        | Add a part first.                                                                           |
| `Give "changes" alone, or "bpm" with "measure" and "beat"; not both. …`                                                                 | `score.setTempo` got `changes` together with `bpm`                                                                                                                          | Send the list alone, or one `bpm` with its place.                                           |
| `Two changes start at the same place; give each place once. …`                                                                          | two entries of `changes` share a measure and beat                                                                                                                           | Merge them into one.                                                                        |
| `The title must be some text; example: …`                                                                                               | `score.setTitle` got an empty title                                                                                                                                         | Pass some text.                                                                             |
| `No MIDI clip "…".`                                                                                                                     | `score.writeRange` got an unknown clip id                                                                                                                                   | Use a `clipId` from `score.read`.                                                           |
| `The range is empty: to must be after from.`                                                                                            | an empty or backwards beat range                                                                                                                                            | Pass `to` greater than `from`.                                                              |
| `Every note needs a duration above 0 and a start inside [from, to).`                                                                    | a wanted note with no length or outside the range                                                                                                                           | Fix the note; write meters apart, one call each.                                            |
| `Mark "…" is a guitar technique and only parts with a tab staff (guitars and bass guitar) take it; … has no tab staff. …`               | `score.setMark` (or `setMark`) set `guitar.bend`, `guitar.slide`, `guitar.legato`, `guitar.pm` or `guitar.vibrato` on a note of a part without a tab staff, such as a piano | Mark a note of one of the parts the message lists (clearing such a mark is always allowed). |
| `Mark "…" needs noteIds.` / `Mark "…" needs a range { from, to }.`                                                                      | a note mark with no notes, or a range mark with no range                                                                                                                    | Give `noteIds` for a note mark and `range` for a range mark.                                |
| `The piece has measures 1 to …; … is outside it.`                                                                                       | a measure number the piece does not have                                                                                                                                    | Count measures from 1 up to the number in the message.                                      |
| `Key signature … is outside … (seven flats) to … (seven sharps).`                                                                       | `score.setKey` got `fifths` outside -7 to 7                                                                                                                                 | Use -7 to 7.                                                                                |
| `Mode must be "major" or "minor".`                                                                                                      | an unknown mode                                                                                                                                                             | Pass `major`, `minor` or nothing.                                                           |
| `The tempo must be a number from … to … quarter notes per minute, not ….`                                                               | a tempo outside 30 to 240                                                                                                                                                   | Pass a tempo in range.                                                                      |
| `repeat must be a whole number from 1.`                                                                                                 | `score.writeDrumPattern` got a bad `repeat`                                                                                                                                 | Pass a whole number from 1.                                                                 |
| `The pattern needs … measure… from measure … but the score ends at measure …. Shorten the pattern, repeat less, or add measures first.` | a drum pattern that runs past the last measure                                                                                                                              | Shorten it, repeat less, or add measures with `score.setTimeSignature`.                     |
| `The file has no part to import.`                                                                                                       | `applyScoreDoc` got a doc with no parts                                                                                                                                     | Import a file with at least one part.                                                       |
| `Time signature …/… is not supported (measure …).`                                                                                      | a file with a meter the score cannot lay out                                                                                                                                | Change the meter in the source program; the supported ones are in `score.setTimeSignature`. |
| `Key signature … is outside -7 to 7.`                                                                                                   | a file with a key beyond seven accidentals                                                                                                                                  | Change the key in the source program.                                                       |
