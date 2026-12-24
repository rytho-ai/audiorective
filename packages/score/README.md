# @audiorective/score

Music notation rules as pure functions: lay out a staff from MIDI notes, spell and measure them like a score, put marks on notes, play repeats, and read and write MusicXML. Use it to build a score editor or reader. It never touches the audio graph or a project file.

## Install

The 3.0 line is a prerelease on npm. Install every `@audiorective/*` package with the `next` tag, so they all have the same version:

```sh
npm install @audiorective/score@next
```

## Example

```ts
import { layoutStaff, uniformMap } from "@audiorective/score";

const notes = [
  { id: "a", pitch: 72, start: 0, duration: 1.5 },
  { id: "b", pitch: 74, start: 1.5, duration: 0.5 },
  { id: "c", pitch: 76, start: 2, duration: 2 },
];
// One list of written events per measure: values, dots, ties, rests and triplets.
const measures = layoutStaff(notes, uniformMap([4, 4], 1), {});
console.log(measures[0].map((event) => `${event.keys[0].key}:${event.duration}`));
```

## What's inside

- `layoutStaff`, `layoutDrumStaff`, `uniformMap`, `buildMeasureMap`, `INSTRUMENTS`: notes to written events, measures and the notation data of each instrument. Names are English and keyed by id.
- `defineMark`, `builtinRegistry`, `soundOf`, `layerClip`: marks, the socket for your own, and how marks change the sound of a note.
- `playbackOrder`, `unrollNotes`, `planRange`, `readScore`: repeats and jumps, rewriting a range without losing marks, and the score as text for an agent.
- `/musicxml`: `importMusicXml` and `exportMusicXml` for a plain `ScoreDoc`.

To keep the data in a song with undo and agent operations, add `@audiorective/daw/score`.

## Docs

- [Score guide](https://audiorective.rytho.ai/docs/score/)
- [Score in a song](https://audiorective.rytho.ai/docs/daw-score/)

Part of [audiorective](https://github.com/rytho-ai/audiorective).
