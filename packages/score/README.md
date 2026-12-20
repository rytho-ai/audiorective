# @audiorective/score

Music notation rules as pure functions: lay out a staff from MIDI notes, spell and measure them like a score, put marks on notes, play repeats, and read and write MusicXML. Use it to build a score editor or reader. It never touches the audio graph or a project file.

## Install

Not on npm yet (`npm view @audiorective/score` is a 404; only `core`, `clock`, `effects`, `react`, `threejs`, `playcanvas` and `devtools` are published). Use it from a checkout of the repository, where `pnpm install && pnpm --filter @audiorective/score... build` builds it with the packages it needs. Once published, install it with:

```sh
npm install @audiorective/score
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

- [Score guide](https://audiorective-showroom.vercel.app/docs/score/)
- [Score in a song](https://audiorective-showroom.vercel.app/docs/daw-score/)

Part of [audiorective](https://github.com/audiorective/audiorective).
