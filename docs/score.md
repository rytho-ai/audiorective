---
title: Score
---

Music notation rules as pure functions, from `@audiorective/score`. Use it to draw a staff from MIDI notes, spell and measure them like a score, put marks (staccato, dynamics, slurs, your own) on notes, play repeats, and read and write MusicXML. It never touches a project file or the audio graph, and imports no other `@audiorective/*` package. To keep the marks, key and parts inside a song with undo and agent tools, add [`@audiorective/daw/score`](./daw-score.md).

The package has two entries. `@audiorective/score` holds the rules. `@audiorective/score/musicxml` reads and writes MusicXML 4.0 (score-partwise).

Names shown to people are English and keyed by id (`INSTRUMENTS.piano.name`, `GM_DRUMS` pieces, `keyLabel`). An app that speaks another language keeps its own table by id.

## From notes to notation

A note is a MIDI pitch with a start and a length in beats. `layoutStaff` turns the notes of one staff into written events, one list per measure: the note values, dots, ties across beats and bar lines, rests and triplets. `uniformMap` or `buildMeasureMap` says where the measures are.

```ts
import { layoutStaff, uniformMap, type SourceNote } from "@audiorective/score";

const notes: SourceNote[] = [
  { id: "a", pitch: 72, start: 0, duration: 1.5 },
  { id: "b", pitch: 74, start: 1.5, duration: 0.5 },
  { id: "c", pitch: 76, start: 2, duration: 2 },
];
const measures = layoutStaff(notes, uniformMap([4, 4], 1), {});
// measures[0]: a dotted quarter, an eighth and a half note, each with its VexFlow key and duration code
console.log(measures[0].map((event) => `${event.keys[0].key}:${event.duration}`));
```

A pitch can be spelled more than one way (C♯ or D♭, and B or C♭). The default follows the key signature; the third argument holds the choices a person made, by note id. A choice is `"sharp"` or `"flat"` for a black key, or a written name such as `"Cb"`, `"B#"` or `"F##"` for any pitch (the octave follows from the pitch). `spellingsOf(pitch)` lists the names a pitch has, `resolveSpelling(written, text)` checks a caller's text against a pitch, and `pitchName(pitch, choice, key)` writes a pitch as text.

A staff holds up to two voices, 1 (stems up) and 2 (stems down). A note held while others move over or under it is one long note in voice 2, not a chain of tied pieces. A note's `voice` (1 or 2) in `SourceNote` is its own choice; without it `assignVoices(notes)` decides: notes that start together and last the same time are a chord and share a voice, a chord that sounds with another one that does not start and end with it goes to the other voice, and a chord below the notes moving over it goes to voice 2. A measure with notes in only one voice is written exactly as before; a measure with notes in voice 2 gives every event (rests included, each voice has its own) a `voice`, listed voice 1 first. `layoutStaff(..., false)` as the last argument writes everything in one voice.

Positions in the score are ticks, 48 to a quarter note, so a sixteenth, a 32nd and a 32nd triplet are all whole ticks. `toTicks` and `toBeats` convert. An instrument's notation data (clefs, transposition, tablature tuning, the vibrato it plays by itself) is the `INSTRUMENTS` table; an app can read it or pass its own `StaffSpec`.

A tab staff needs a string and a fret for every note. `fingerNotes(notes, tuning, { fixed, marks })` chooses them for a whole part, so a run stays in one hand position. Pass the positions a person chose as `fixed`: they are kept, and the notes around them follow. Pass the part's marks as `marks`, so a slide stays on its string. Finger the whole part at once, not measure by measure, or the hand jumps at every bar line.

```ts
import { fingerNotes, INSTRUMENTS, isTab } from "@audiorective/score";

const tuning = INSTRUMENTS.guitar.staves.find(isTab)!.tab;
const run = [72, 69, 67, 64, 62, 60].map((pitch, i) => ({ id: `n${i}`, pitch, start: i / 2, duration: 0.5 }));
const places = fingerNotes(run, tuning);
console.log(run.map(({ id }) => places.get(id))); // { string, fret } for each note, string 1 is the highest
```

A drum part uses a drum map instead of pitches: `layoutDrumStaff(notes, map)` writes the hands as one voice and the feet as another, and `parseDrumPattern("hh: xxxxxxxx | sd: ..x...x. | bd: x...x...")` turns a one-line pattern into notes. `GM_DRUMS` is the default map; pass your own `DrumMap` to any drum function.

## Numbered notation (jianpu)

`layoutJianpu` writes the same notes as numbered notation: the staff as scale degrees of the key, for a renderer to draw. It builds on `layoutStaff`, so measures, ties, triplets, rests and voices are the staff's own. It only computes; nothing is drawn.

```ts
import { layoutJianpu, uniformMap, type SourceNote } from "@audiorective/score";

// E flat major, 3/4: E flat is 1, so the first bar reads 1 2 3 and the second a dotted quarter 5, an eighth 1 and a quarter 2 (octave above).
const notes: SourceNote[] = [
  { id: "a", pitch: 63, start: 0, duration: 1 },
  { id: "b", pitch: 65, start: 1, duration: 1 },
  { id: "c", pitch: 67, start: 2, duration: 1 },
  { id: "d", pitch: 70, start: 3, duration: 1.5 },
  { id: "e", pitch: 75, start: 4.5, duration: 0.5 },
  { id: "f", pitch: 77, start: 5, duration: 1 },
];
const jianpu = layoutJianpu(notes, uniformMap([3, 4], 2), { fifths: -3 });
console.log(jianpu!.header.text); // "1=E♭ 3/4"
console.log(jianpu!.measures[1].voices[0].elements.map((e) => `${e.pitches[0].degree}${".".repeat(e.dots)}${"_".repeat(e.underlines)}`));
```

Conventions:

- **Degree.** 1 to 7 counted from the key's tonic by written letter (movable do); 0 is a rest. `alter` is how far the note is from its degree's scale note, and `accidental` (`"sharp"`, `"flat"`, `"natural"`, `"double-sharp"`, `"double-flat"`) says what to print: it follows the note's spelling, repeats on every altered note, and `"natural"` appears only when it cancels an altered note of the same degree and register earlier in the bar. A tied continuation has none.
- **Octave.** `octave` is a count of dots, positive above the number and negative below. The unmarked register starts at the tonic nearest `reference` (a MIDI pitch, default 60; the lower tonic wins a tie): in C major middle C is a bare 1, in E flat major the E flat above it is. Pass `{ reference }` to move it.
- **Value.** A quarter is the bare number; `underlines` is 1 for an eighth, 2 for a sixteenth, up to 4. A half is one `dashes`, a dotted half two, a whole three. `dots` is the augmentation dot after the number.
- **Rests.** A rest is a 0 and never has `dashes` (a dash only extends a sounding note). A rest longer than one beat comes as one element per beat, cut where the meter's beats fall (a 4/4 bar rest is four 0s, a half rest two, a 6/8 bar rest two 0s with a dot each); the pieces carry `piece: { of, index }`, and the first keeps the written event's ID. A rest shorter than a beat keeps its `underlines` and `dots`.
- **Groups.** Elements with underlines that follow each other inside one beat (a dotted quarter in 6/8) share a `group` ID, so one line can run under the beat; the second and further lines run under the elements that have that many `underlines`. Rests with underlines belong to the group.
- **Tuplets.** Members carry `tuplet`; each voice's `tuplets` lists the bracket with its `actual` number and the first and last element.
- **Chords.** `pitches` stacks the degrees, highest pitch first; a note or rest has one entry.
- **Minor keys.** Written in the relative major's numbering: A minor reads `1=C` and its tonic is 6; C minor reads `1=E♭`. `jianpuHeader(key, meter)` builds the header, `{ key: "1=E♭", tonic: "E", tonicAccidental: "♭", meter: "3/4", text: "1=E♭ 3/4" }`.
- **Voices.** A measure lists voice 1, then voice 2 when it is written in two voices.
- **Drums.** A drum staff has no degrees: pass `{ instrument: "drums" }` and `layoutJianpu` returns `null`.

## Marks

A mark is something written on the score that is not a note: an articulation, a dynamic, a slur, a guitar technique, a chord symbol. `defineMark` describes one: what it attaches to, what data it takes, how it changes the sound and how to say it in words. Built-in marks and your own go through the same socket, and a `MarkRegistry` value (not a global) says which marks a song may use.

```ts
import { builtinRegistry, defineMark, emptyMarks, instancesIn, soundOf, withNoteMark } from "@audiorective/score";

const chord = defineMark<{ symbol: string }>({
  id: "app.chord",
  attachTo: "note",
  data: { type: "object", properties: { symbol: { type: "string", maxLength: 12 } }, required: ["symbol"] },
  describe: (data) => `chord ${data.symbol}`,
});
const registry = builtinRegistry().with(chord);

const notes = [{ id: "a", pitch: 60, start: 0, duration: 1 }];
let marks = withNoteMark(emptyMarks(), ["a"], "staccato", {});
marks = withNoteMark(marks, ["a"], "app.chord", { symbol: "Am7" });

// What the marks do to the sound of each note: a curve, a velocity, or neither.
const sound = soundOf(registry, notes, instancesIn(marks, new Set(["a"])), 2);
console.log(sound.get("a"));
```

A mark's `sound` is a pure function over one part. The contributions of all marks on a note combine: pitch curves add, gain curves multiply, velocity multipliers multiply. A mark without `sound` is only read and drawn.

Dynamics choose how they sound for the whole song: velocity, a gain curve, or both (`ScoreSettings.dynamicsMode`). Instruments in `INSTRUMENTS` that have a `vibrato` play it by themselves on notes longer than 0.6 s; `naturalVibrato: false` turns it off.

### Layers

The sound of a mark is written onto the note as a pitch or gain curve and a velocity, on top of what a person already drew. `layerClip` computes what to write and what to hand back. Hand-drawn curves are the base layer; marks add above them (pitch adds, gain multiplies), and removing a mark gives the base back untouched. When someone edits a curve after score wrote it, score lets go of that note and reports it as detached. The records live in a `Layer` per note; `daw/score` stores them for you.

## Repeats

A piece keeps its repeat marks as written: start and end repeats, endings, Segno, Coda, Fine and the D.C. and D.S. jumps, by measure. `playbackOrder(measureCount, marks)` returns the order the measures play in, and the problems of the structure (a D.S. with no Segno) as codes with English messages. `unrollNotes` lays notes out in that order, and `unrollPlan` also gives the time signatures along the played order. Apps whose transport has no jumps play the unrolled piece; `@audiorective/daw/score` builds that as a second project.

```ts
import { playbackOrder } from "@audiorective/score";

const { order, problems } = playbackOrder(8, {
  0: { startRepeat: true },
  3: { endRepeat: { times: 2 } },
});
console.log(
  order.map((measure) => measure + 1),
  problems,
);
// 1 2 3 4 1 2 3 4 5 6 7 8
```

## Rewriting a range in place

A note's marks hang on its id, and a new note cannot choose its id. So a rewrite must not delete and re-add notes. `planRange(notes, from, to, wanted)` compares the notes in a beat range with the notes you want and says which stay (a note at the same start and pitch, or the same start with another pitch), which are added and which are removed. Only the removed notes lose their marks.

## Read the score as text

`readScore` prints a score for an agent: one line per measure per part (two lines, `m9 v1:` and `m9 v2:`, for a measure written in two voices), with note names, values, the marks in braces and the note ids after `@`. The tokens are listed in its output.

## MusicXML

`@audiorective/score/musicxml` converts a plain `ScoreDoc` (parts, notes, key, meters, tempo, marks, spelling, frets, lyrics, repeats) to and from MusicXML text. It reads uncompressed files; unzip `.mxl` yourself.

```ts
import { exportMusicXml, importMusicXml, type ScoreDoc } from "@audiorective/score/musicxml";

declare const text: string;
const { doc, dropped } = importMusicXml(text);
// `dropped` lists what the model cannot hold, such as grace notes, with a count.
const again: ScoreDoc = importMusicXml(exportMusicXml(doc)).doc;
```

`exportMusicXmlReport(doc)` also returns what the file format could not take (`skipped`). Notes are written from the whole note to the 64th, with dots down to the 32nd, and as triplets from the quarter to the 32nd. A start or length off that grid is kept at its place on import and listed as `approximated note`; the export writes the nearest value and lists it. Drum parts are written as unpitched notes with a percussion clef.

## Reference

### Notes and staves

<!-- api: score layoutStaff layoutJianpu jianpuHeader uniformMap buildMeasureMap buildMeasureMapFor toTicks toBeats pitchName spell spellingsOf resolveSpelling INSTRUMENTS layoutDrumStaff parseDrumPattern GM_DRUMS -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/score. Edit the JSDoc in packages/score/src, not this block. -->

Lay out one staff. Notes are quantized to 64th notes, or to a triplet grid where a beat calls for one (see `findGroups`: eighth triplets in a beat, quarter triplets in a half note, sixteenth triplets in an eighth, 32nd triplets in a sixteenth); notes sharing a start form a chord with the shortest of their lengths; a note is cut at the next onset and at the edges of a triplet group, and split at bar lines with ties. A staff holds up to two voices (see `assignVoices`): notes that sound together without starting and ending together are written in two voices, each laid out on its own with its own rests, so a held note keeps its length. A measure in which only voice 1 has notes is written exactly as a one-voice staff is; a measure with notes in voice 2 marks every event with its `voice`. `voices: false` writes everything in one voice (drum staves, which have voices of their own).

```typescript fragment: generated from the declarations
function layoutStaff(
  notes: readonly SourceNote[],
  map: MeasureMap,
  spelling: Readonly<Record<string, Spelling>>,
  key?: number,
  transpose?: number,
  voices?: boolean,
): WrittenEvent[][];
```

Lay out one staff as jianpu. Takes the notes `layoutStaff` takes, and a key (its `fifths` and `mode`); the mode only matters to the header, since a minor key is numbered like its relative major. The measures come from `layoutStaff`, so rounding to the grid, ties across bar lines, triplets, rests and the two voices are the staff's own. Returns `null` when `options.instrument` is a drum kit: a drum staff has no scale degrees (use `layoutDrumStaff`).

```typescript fragment: generated from the declarations
function layoutJianpu(notes: readonly SourceNote[], map: MeasureMap, key: KeyData, options?: JianpuOptions): Jianpu | null;
```

The header for a key and a meter: "1=E♭" and "3/4". A minor key is written as its relative major (A minor, no sharps or flats, reads "1=C").

```typescript fragment: generated from the declarations
function jianpuHeader(key: KeyData, meter: string): JianpuHeader;
```

`count` measures of one signature.

```typescript fragment: generated from the declarations
uniformMap: (initial: Signature, count: number) => MeasureMap;
```

A map of exactly `count` measures (at least one).

```typescript fragment: generated from the declarations
function buildMeasureMap(initial: Signature, changes: readonly SignatureChange[], count: number): MeasureMap;
```

A map of the measures that begin before `totalBeats`; the last one may run past it. At least one measure.

```typescript fragment: generated from the declarations
function buildMeasureMapFor(initial: Signature, changes: readonly SignatureChange[], totalBeats: number): MeasureMap;
```

Beats as whole ticks (48 to a quarter note); a fraction of a tick rounds.

```typescript fragment: generated from the declarations
toTicks: (beats: number) => number;
```

Ticks as beats (the inverse of `toTicks`).

```typescript fragment: generated from the declarations
toBeats: (ticks: number) => number;
```

The pitch as text, spelled like the score (`F♯4`, `B♭3`): `choice` picks the spelling of a black key, `key` is the key signature in fifths.

```typescript fragment: generated from the declarations
function pitchName(pitch: number, choice?: Spelling, key?: number): string;
```

Spell a pitch the way the key signature and the person's choices say: 1. A `choice` that names a note (`"Cb"`) takes that name when it fits the pitch. 2. A black key with an enharmonic `choice` takes it. 3. A note of the key's scale takes the scale's spelling, so F♯ major writes E♯ for F and G♭ major writes C♭ for B. 4. Another white key stays natural (and prints a natural sign against the signature). 5. Another black key takes sharps in a sharp key, flats in a flat key and, in C, the usual C♯ E♭ F♯ G♯ B♭.

```typescript fragment: generated from the declarations
function spell(pitch: number, choice?: Spelling, key?: number): Spelled;
```

Every written name of a pitch with at most `maxAlter` accidentals (default 1), flats first: the choices a person cycles through. A black key lists its sharp and flat name; a white key lists itself and the neighbour's name (`B` is also `C♭`).

```typescript fragment: generated from the declarations
function spellingsOf(pitch: number, maxAlter?: number): Spelled[];
```

The `Spelling` a caller's text means for a note whose written pitch is `written`: `"sharp"` or `"flat"` (black keys only), a name such as `"Cb"`, or a name with the octave the note is written in (`"Cb5"` for MIDI 71). Throws a RangeError that lists the names the pitch has when the text is not one of them.

```typescript fragment: generated from the declarations
function resolveSpelling(written: number, text: string): Spelling;
```

Every instrument the score offers, by ID: its staves, transposition, default vibrato and English name.

```typescript fragment: generated from the declarations
INSTRUMENTS: Record<InstrumentId, Instrument>;
```

Lay out the part's notes on a drum staff, two voices per measure. Written length (drums do not sustain, so the stored MIDI duration is ignored): a struck note is written up to the next onset in its own voice, but never past the end of its beat (the dotted-quarter beat in 6/8) or, inside a triplet group, past the end of that group; the rest of the gap is written as rests. So a bass drum on beats 1 and 3 of 4/4 reads quarter, quarter rest, quarter, quarter rest, and no note is tied across a beat or a bar line. This is what a drummer reads: a hit and the silence after it, not a held note. Chords share the voice's next onset. Voices: a piece's default voice from the map, moved by `voices[noteId]`. A voice with no note in a measure writes nothing when the other voice has notes, and one whole-measure rest (in `up`) when both are empty. Unknown keys go to `problems` and are written on `UNKNOWN_POSITION` in the up voice (or the override voice).

```typescript fragment: generated from the declarations
function layoutDrumStaff(
  notes: readonly SourceNote[],
  map: MeasureMap,
  options?: {
    drums?: DrumMap;
    voices?: Readonly<Record<string, DrumVoice>>;
  },
): DrumLayout;
```

Notes for a compact pattern. Syntax: lanes separated by `|`; a lane is `<piece id>: <cells>`; each cell is `x` (a hit) or `.` (no hit); spaces inside the cells are ignored. A bar holds (beats in the bar / cell length) cells; cells run on across bars, so a lane of 16 eighth cells is two bars of 4/4. Lanes shorter than the longest are padded with `.`. A repeated lane id adds hits. Note ids are `<piece id><cell index>` (`hh0`, `sd2`); the key is the piece's first MIDI key. Throws RangeError for an unknown piece id, a cell character other than `x` and `.`, or a cell that does not divide the bar.

```typescript fragment: generated from the declarations
function parseDrumPattern(
  text: string,
  options?: PatternOptions,
): {
  notes: SourceNote[];
  bars: number;
};
```

The default map, in staff order from the lowest position up (the up and down arrow keys step through it in this order). Sources, checked 2026-12-19: - MuseScore's standard drumset, `share/instruments/instruments.xml` (instrument id `drumset`) and the General MIDI table in `src/engraving/dom/drumset.cpp`, https://github.com/musescore/MuseScore (handbook page: https://handbook.musescore.org/idiomatic-notation/percussion/inputting-percussion-notation). Positions (MuseScore line n is step 8 - n here): bass drum 36 line 7 voice 2 stem down; snare 38 line 3; side stick 37 line 3 (slashed head); closed hi-hat 42 line -1 (cross); pedal hi-hat 44 line 9 voice 2 stem down (cross); open hi-hat 46 line -1 (cross in a circle); low floor tom 41 line 6; high floor tom 43 line 5; low tom 45 line 4; low-mid tom 47 line 2; high-mid tom 48 line 1; high tom 50 line 0; crash 49 line -2 (cross); ride 51 line 0 (cross); ride bell 53 line 0 (diamond); tambourine 54 line 1 (diamond); cowbell 56 triangle (line 1 in the standard drumset, line 0 in the GM table); hand clap 39 line -2 (plus head, GM table only). Everything but the pedal hi-hat and the bass drum is voice 1, stems up. - Percussive Arts Society, "Guide to Standardized Drumset Notation" (Norman Weinberg; a printed book, not read here), as summarised by https://en.wikipedia.org/wiki/Percussion_notation : x heads for cymbals and hi-hats, a small "o" above the x for an open hi-hat, an x on the snare line for a cross stick. The open hi-hat is drawn as that "o" over the hi-hat's x (MuseScore uses a circled x). Where this map differs from MuseScore on purpose: the notehead set is small (`normal`, `x`, `diamond`, `triangle`), so the side stick is an x (PAS cross stick) rather than a slashed head, the hand clap a triangle rather than a plus, and the cowbell an up triangle at the tambourine's space (e/5, as in the standard drumset) because the set has one triangle. The crash piece also sounds key 57. Shortcuts: A bass drum, B snare, C closed hi-hat, D open hi-hat, E crash, F ride, G high-mid tom and H high floor tom are the letters MuseScore's drumset assigns (instruments.xml `<shortcut>`; the five-piece set there uses G for its one tom and H for the floor tom). Every other letter is chosen here and avoids the keys the app already uses (N input, S slur, J respell, R, V, Q, O): X side stick, Y hand clap, P pedal hi-hat, L low floor tom, U low tom, M low-mid tom, T high tom, W ride bell, Z tambourine, K cowbell.

```typescript fragment: generated from the declarations
GM_DRUMS: DrumMap;
```

<!-- /api -->

### Marks and layers

<!-- api: score defineMark MarkRegistry builtinRegistry emptyMarks withNoteMark withRangeMark instancesIn soundOf layerClip -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/score. Edit the JSDoc in packages/score/src, not this block. -->

Describe a mark for a registry: where it attaches, what data it takes, how it sounds and how to say it in words. Returns the definition unchanged, typed.

```typescript fragment: generated from the declarations
function defineMark<D = any>(definition: MarkDefinition<D>): MarkDefinition<D>;
```

The marks a song may use. A value, so an app adds its own without touching module state.

```typescript fragment: generated from the declarations
type MarkRegistry = Readonly<{
  get(id: string): MarkDefinition | undefined;
  list(): readonly MarkDefinition[];
  with(...definitions: readonly MarkDefinition[]): MarkRegistry;
}>;
```

| Member | What it does                                         |
| ------ | ---------------------------------------------------- |
| `get`  | The definition with this ID, if the registry has it. |
| `list` | Every definition, in the order they were added.      |
| `with` | A new registry that also holds these marks.          |

A registry of the built-in marks; `.with(...)` adds an app's own.

```typescript fragment: generated from the declarations
builtinRegistry: () => MarkRegistry;
```

A song's marks with nothing on it.

```typescript fragment: generated from the declarations
emptyMarks: () => MarksData;
```

Set (`data`) or clear (`null`) a note mark on several notes.

```typescript fragment: generated from the declarations
function withNoteMark(marks: MarksData, noteIds: readonly string[], mark: string, data: Readonly<Record<string, unknown>> | null): MarksData;
```

Set or clear a range mark from one note to another. The same mark on the same two notes is replaced.

```typescript fragment: generated from the declarations
function withRangeMark(marks: MarksData, mark: string, from: string, to: string, data: Readonly<Record<string, unknown>> | null): MarksData;
```

Every mark instance whose note (both ends, for a range) is among `ids`.

```typescript fragment: generated from the declarations
function instancesIn(marks: MarksData, ids: ReadonlySet<string>): MarkInstance[];
```

What the marks of one part say each note should sound like: every mark's contributions, combined (pitch adds, gain multiplies, velocity multiplies). Only notes some mark touches are in the result.

```typescript fragment: generated from the declarations
function soundOf(
  registry: MarkRegistry,
  notes: readonly NoteLike[],
  instances: readonly MarkInstance[],
  beatsPerSecond: number,
  settings?: ScoreSettings,
): Map<string, Sound>;
```

Work out the curve and velocity each note of one clip should carry. Pure: nothing is written here.

```typescript fragment: generated from the declarations
function layerClip(input: LayerInput): LayerResult;
```

<!-- /api -->

### Repeats and ranges

<!-- api: score playbackOrder unrollNotes unrollPlan planRange readScore -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/score. Edit the JSDoc in packages/score/src, not this block. -->

Which written measures play, in order, for these marks. Never throws; see the module notes for the rules.

```typescript fragment: generated from the declarations
function playbackOrder(measureCount: number, marks: RepeatMarks, options?: PlaybackOptions): PlaybackResult;
```

Lay a part's notes out in playback order. A note belongs to the measure it starts in. Notes in measures that never play are dropped, a measure played twice gives its notes twice, and the rest of each note is kept as it was. A note that would run on across a jump is cut at the end of its measure; a note that runs into a measure that plays next in the written order keeps its length. The result is in playback order. `start` and `duration` are in beats.

```typescript fragment: generated from the declarations
function unrollNotes<
  N extends {
    start: number;
    duration: number;
  },
>(notes: readonly N[], order: readonly number[], beatsPerMeasure: number, measureStarts?: readonly number[]): N[];
```

Plan how a piece with repeats plays: the order of its measures, where each starts when played, and the time signatures along that order.

```typescript fragment: generated from the declarations
function unrollPlan(map: MeasureMap, order: readonly number[], problems?: readonly Problem[]): UnrollPlan;
```

Match the notes starting in `[from, to)` to the wanted notes. The same start and pitch is the same note; the same start with another pitch is the same note re-pitched (lowest to lowest); the rest is added or removed.

```typescript fragment: generated from the declarations
function planRange(notes: readonly RangeNote[], from: number, to: number, wanted: readonly WantedNote[]): RangePlan;
```

The score as text for an agent: one line per measure per part, with the marks on each note and the note IDs `score.setMark` takes. See the module comment for the tokens.

```typescript fragment: generated from the declarations
function readScore(input: {
  parts: readonly ReadPart[];
  map: MeasureMap;
  key?: KeyData;
  marks: MarksData;
  registry: MarkRegistry;
  spelling: Readonly<Record<string, Spelling>>;
  tempo?: readonly TempoPoint[];
  repeats?: RepeatMarks;
  instrumentName?: (id: InstrumentId) => string;
  clipId?: string;
}): string;
```

<!-- /api -->

### MusicXML

<!-- api: score/musicxml importMusicXml exportMusicXml exportMusicXmlReport ScoreDoc MusicXmlError -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/score. Edit the JSDoc in packages/score/src, not this block. -->

Read MusicXML (score-partwise, uncompressed) into a `ScoreDoc`. What the model cannot hold is counted in `dropped`. Throws a `MusicXmlError` for text that is not MusicXML this reader accepts.

```typescript fragment: generated from the declarations
function importMusicXml(text: string): ImportResult;
```

A `ScoreDoc` as MusicXML 4.0 (score-partwise) text. What the format cannot hold is left out; `exportMusicXmlReport` lists it.

```typescript fragment: generated from the declarations
function exportMusicXml(doc: ScoreDoc, options?: ExportOptions): string;
```

Like {@link exportMusicXml}, and says what it could not write.

```typescript fragment: generated from the declarations
function exportMusicXmlReport(doc: ScoreDoc, options?: ExportOptions): ExportResult;
```

```typescript fragment: generated from the declarations
type ScoreDoc = {
  title: string;
  tempo: number;
  tempoChanges?: {
    measure: number;
    offset: number;
    bpm: number;
  }[];
  key: {
    fifths: number;
    mode?: string;
  };
  timeSignatures: {
    measure: number;
    numerator: number;
    denominator: number;
  }[];
  measureCount: number;
  parts: ScorePart[];
  marks: MarksData;
  spelling: Record<string, Spelling>;
  voices?: Record<string, Voice>;
  frets: Record<string, Fret>;
  repeats: RepeatMarks;
  metadata?: Record<string, string>;
};
```

| Member           | What it does                                                                                                                                                                                                                                                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`          | —                                                                                                                                                                                                                                                                                                                                                                   |
| `tempo`          | Beats per minute in quarter notes. The first tempo of the piece, 120 when there is none.                                                                                                                                                                                                                                                                            |
| `tempoChanges`   | The tempo changes after the first tempo, in time order: the 0-based `measure`, the quarter-note `offset` from that measure's start, and the new `bpm`. Each is written as a metronome mark with `<sound tempo>`; absent or empty when the tempo never changes.                                                                                                      |
| `key`            | The first key signature, in concert pitch. `fifths` is -7..7 (negative = flats).                                                                                                                                                                                                                                                                                    |
| `timeSignatures` | Time signature changes; the first entry is at measure 0 (4/4 when the file has none). `measure` is 0-based.                                                                                                                                                                                                                                                         |
| `measureCount`   | —                                                                                                                                                                                                                                                                                                                                                                   |
| `parts`          | —                                                                                                                                                                                                                                                                                                                                                                   |
| `marks`          | Note marks by note key then mark id, range marks (slurs, hairpins), and settings: the shape of the `score.marks` extension. Lyrics are the note mark `lyric` with data `{ lines }`: every verse of the note, index 0 = verse 1, `null` for a verse the note has no syllable in.                                                                                     |
| `spelling`       | Enharmonic choices by note key, only where the written note differs from the default spelling.                                                                                                                                                                                                                                                                      |
| `voices`         | The voice (1 stems up, 2 stems down) of notes on a staff the file writes in two voices, by note key; notes of other staves are left to the automatic rule. Optional: a doc without it has no explicit voices.                                                                                                                                                       |
| `frets`          | String and fret by note key, from tablature staves.                                                                                                                                                                                                                                                                                                                 |
| `repeats`        | Repeat marks by 0-based measure index.                                                                                                                                                                                                                                                                                                                              |
| `metadata`       | App metadata as name/value text pairs, carried in the file as `<identification><miscellaneous><miscellaneous-field name="...">` (MusicXML 4.0's place for metadata the format has no element for; readers that do not know a name ignore it). The names belong to whoever writes them: this module only carries them, so keep a prefix of your own ("myapp:thing"). |

The file is not MusicXML this importer reads (not XML, not partwise, or empty).

```typescript fragment: generated from the declarations
class MusicXmlError extends Error {
  constructor(message: string);
}
```

<!-- /api -->

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/score`

```text
values: ACCEL_TARGET, DRUM_CELLS, DRUM_PATTERNS, DRUM_RING_SECONDS, DURATIONS, FERMATA_HOLD, GM_DRUMS, GUITAR_MARK_IDS,
  INSTRUMENTS, KEY_NAMES, LEVELS, LEVEL_FACTOR, LYRIC_MARK, MAJOR_KEYS, MAX_BPM, MAX_FIFTHS, MAX_FRET, MIN_BPM,
  MIN_FIFTHS, OVERLAP, PEDAL_LIFT_BEATS, RAMP_STEP_BEATS, RIT_TARGET, SUSTAIN_CONTROLLER, TICKS_PER_BEAT,
  acceptsGuitarMarks, alterText, asciiName, assignVoices, beatOfPosition, beatsOf, bpmText, buildMeasureMap,
  buildMeasureMapFor, builtinRegistry, checkBpm, checkMeasureMarks, clampBpm, clearSpan, clearVoiceSpan, commandApplies,
  controllerPoints, curveHash, defineMark, describeMarkData, describeMeter, describeTempo, drawDrumEvent, drumForKey,
  emptyMarks, evalAt, finger, fingerNotes, firstPlayedBeat, fitToDuration, instancesIn, isGuitarMark, isKit, isTab,
  isThroughout, jianpuHeader, jumpText, keyForShortcut, keyLabel, keyName, layerClip, layoutDrumStaff, layoutJianpu,
  layoutStaff, lineOf, locate, lyricStep, lyricTargets, marksAt, measureAtBeat, measureAtTick, measureSpan, meterText,
  neighbourKey, onStaff, parseDrumPattern, parseSpelledName, pitchForLetter, pitchName, pitchOfName, planDrumEntry,
  planRange, playbackOf, playbackOrder, playedTempo, positionOfBeat, proposeKeyAndMeter, readScore, resolveSpelling,
  signatureName, signatureText, soundOf, spell, spellingFits, spellingOf, spellingsOf, staffMiddle, supportedSignature,
  sweepMarks, sweepRecords, syllablesOf, toBeats, toTicks, tonicName, trimRepeats, uniformMap, unrollNotes, unrollPlan,
  validFifths, validateData, verseCount, voicesOnStaff, withLine, withMeasureMarks, withNoteMark, withRangeMark,
  withoutStrayGuitarMarks, writtenAt, writtenKey
types: BeatsAnalysis, ControllerEvent, ControllerPoint, DrumEvent, DrumMap, DrumPiece, DynamicsMode, Expression,
  FingerNote, FingerOptions, Fret, Instrument, InstrumentId, Jianpu, JianpuAccidental, JianpuElement, JianpuHeader,
  JianpuMeasure, JianpuOptions, JianpuPitch, JianpuTuplet, JianpuVoice, JumpKind, KeyAndMeterProposal, KeyData, KeyMode,
  Layer, LayerInput, LayerNote, LayerResult, Layers, LyricCursor, LyricData, LyricKey, LyricLine, MarkInstance,
  MarkRegistry, MarksData, Measure, MeasureMap, MeasureMarks, MeasurePosition, NoteLike, PatternOptions,
  PlaybackContext, PlaybackEvent, PlaybackResult, Point, Problem, ProblemCode, RangeMark, RangeNote, RangePlan,
  ReadPart, RepeatMarks, ScoreSettings, Signature, SignatureChange, Sound, SourceNote, Spelled, SpelledName, Spelling,
  StaffCommand, StaffSpec, TempoDipEvent, TempoPoint, TempoRampEvent, TempoResetEvent, UnrollPlan, Voice, VoiceNote,
  WantedNote, WrittenEvent
```

### `@audiorective/score/musicxml`

```text
values: DIVISIONS, MusicXmlError, XmlError, exportMusicXml, exportMusicXmlReport, importMusicXml, parseChordSymbol,
  parseXml
types: Dropped, ExportOptions, ExportResult, ImportResult, ScoreDoc, ScoreNote, ScorePart, XmlElement
```

## Common errors

| Message                                                                        | Cause                                                                         | Fix                                                                            |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `Empty input: expected a MusicXML document.`                                   | `importMusicXml` got an empty or non-string value                             | Pass the text of the file.                                                     |
| `This looks like a compressed .mxl archive; unzip it and pass the XML inside.` | the text is a zip (`.mxl`)                                                    | Unzip the archive and pass the XML file named in its `META-INF/container.xml`. |
| `Not valid XML: …`                                                             | the text is not well-formed XML                                               | Fix the file; the message names the line and column.                           |
| `score-timewise MusicXML is not supported; only score-partwise is read.`       | the root element is `score-timewise`                                          | Export the score as score-partwise from the notation program.                  |
| `Not MusicXML: the root element is <…>, expected <score-partwise>.`            | the XML is another format                                                     | Pass a MusicXML file.                                                          |
| `The document has no <part>.`                                                  | a score-partwise file with no parts                                           | Export a score with at least one staff.                                        |
| `A MusicXML score needs at least one part.`                                    | `exportMusicXml` got a `ScoreDoc` with no parts                               | Give the doc a part.                                                           |
| `"…" names octave …, but MIDI pitch … is written in octave ….`                 | `resolveSpelling` got a name whose octave does not match the pitch            | Use the octave the message gives, or leave the octave out.                     |
| `Cannot write the key "…".`                                                    | the doc's key is outside seven flats to seven sharps                          | Use `fifths` from -7 to 7.                                                     |
| `The score does not lay out …/….`                                              | a time signature with a numerator under 1 or a denominator not 1, 2, 4, 8, 16 | Check with `supportedSignature(numerator, denominator)` first.                 |
| `No measure ….`                                                                | `measureSpan` was asked for a measure the map does not have                   | Use an index from 0 to `map.measures.length - 1`.                              |
| `Mark id "…" must be a word such as "staccato" or "app.chord".`                | `defineMark` got an id with spaces or symbols                                 | Use letters, digits and dots.                                                  |
| `Mark "…" attaches to "note" or "range".`                                      | `attachTo` is neither                                                         | Pass `"note"` or `"range"`.                                                    |
| `Mark "…" needs a data schema of type "object".`                               | `data` is missing or not an object schema                                     | Pass `{ type: "object", properties: { … } }`.                                  |
| `Mark "…" needs a describe function.`                                          | `describe` is missing                                                         | Pass `describe: (data) => "text"`.                                             |
| `Mark "…" is defined twice.`                                                   | a registry got two definitions with one id                                    | Give every mark its own id.                                                    |
| `Verse … is outside 1 to ….`                                                   | a lyric cursor names a verse the piece does not have                          | Use a verse from 1 to `verseCount(…)`.                                         |
| `A … cell does not divide a …/… bar.`                                          | `parseDrumPattern` got a `cell` that does not fit the bar                     | Use `"8"` or `"16"`, or a triplet cell in a bar of three or six beats.         |
| `Unknown drum piece "…".`                                                      | a pattern lane names a piece the drum map does not have                       | Use a piece id of the map (`GM_DRUMS`), such as `hh`, `sd` or `bd`.            |
