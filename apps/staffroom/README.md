# Staffroom

Write music on a staff with an AI agent beside you. Pick a template, click a note or press **N** to enter notes from the keyboard, and press **Space** to hear the score. The agent in the side panel is a script, not a language model: it writes through the same named operations a real agent would call, in the same undo history.

Run it locally to try it (see the end of this page). Staffroom is an experiment and is not listed in the showroom or the app catalog.

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages | Role in Staffroom                                                                                                                                                |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `daw`    | Hold the score as a `Project` (notes, tempo, meter, edit history, several writers), play it through a `Workspace`, and offer the score's operations to an agent. |
| `core`   | Keep the screen in step with the Project through `effect`, and run the audio context.                                                                            |

The staff is drawn with VexFlow. Instrument sounds are sampled notes rendered from FluidR3 and played through the Project's sampler.

## What you can do

- **Write.** Click a note or rest, or press **N** for input mode. Letters set the pitch, digits set the length, arrow keys change it by a semitone or an octave. Guitar parts show a tab staff, where digits are frets. A drum part (鼓組) is a percussion staff where each letter is a kit piece.
- **Mark up.** Articulations, slurs, crescendo and diminuendo, dynamics, chord symbols, lyrics under the notes (several verses), guitar bends, slides, hammer-ons, palm mutes and vibrato. Marks that change sound do change it: a crescendo makes the notes louder, a bend raises the pitch.
- **Shape the piece.** Change the time signature for the whole piece or from a measure, the key signature, the tempo, and add repeat bars, endings, Segno, Coda, Fine, D.C. and D.S. Playback follows the repeats and the playhead jumps back with them.
- **Exchange files.** The 新樂譜 menu imports and exports MusicXML (`.musicxml`, `.xml` and compressed `.mxl`). You can also drop a file on the score. An import replaces the score as one step you can undo, and a dialog counts what the file held that Staffroom does not keep. Export writes `<title>.musicxml`.
- **Work with the agent.** Choose "直接寫入" and the agent writes into the score as you watch, or "先提議" and it shows a draft you accept or reject measure by measure. It never overwrites a measure you are editing, and you can undo its last batch without touching your own edits.

## Keyboard

| Keys                                        | What they do                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `N`, `Esc`                                  | Start and leave input mode; `Esc` also clears the selection.                                                                                                                                                                                                                                                                                                                              |
| `A`–`G`                                     | Input mode: enter that note. With notes selected: move them to that letter.                                                                                                                                                                                                                                                                                                               |
| Drum staff: `A` `B` `C` `D` `E` `F` …       | Input mode: enter a kit piece (A bass drum, B snare, C closed hi-hat, D open hi-hat, E crash, F ride, G high-mid tom, H high floor tom; X side stick, P pedal hi-hat, T high tom, Y clap, K cowbell, Z tambourine, W ride bell, L U M low toms). A second piece on the same beat makes a chord; `↑` `↓` move the selected hit to the next piece up or down. The 鼓件 menu lists them all. |
| `3` `4` `5` `6` `7`                         | Sixteenth, eighth, quarter, half and whole note. `.` adds a dot, `0` enters a rest.                                                                                                                                                                                                                                                                                                       |
| `Ctrl 3` or `Alt 3`                         | Triplet: turn the selected value, or the next entry, into three notes of the next shorter unit.                                                                                                                                                                                                                                                                                           |
| `↑` `↓`, `Ctrl ↑` `Ctrl ↓`                  | Raise or lower by a semitone, or by an octave. `J` swaps ♯ and ♭ spelling.                                                                                                                                                                                                                                                                                                                |
| `←` `→`, `Shift` + click                    | Move the selection or input cursor; select a range of notes.                                                                                                                                                                                                                                                                                                                              |
| Tab staff: digits, `↑` `↓`, `Alt ↑` `Alt ↓` | Enter a fret; choose the string in input mode; move a selected note to the next string. `-` and `+` make the entry shorter or longer.                                                                                                                                                                                                                                                     |
| `S`, `<`, `>`                               | Slur, crescendo and diminuendo over the selected range.                                                                                                                                                                                                                                                                                                                                   |
| `Shift S`, `Shift N`, `Shift V`             | Staccato, tenuto, accent.                                                                                                                                                                                                                                                                                                                                                                 |
| `Shift B` `H` `L` `P` `W`                   | Guitar bend, hammer-on or pull-off, slide, palm mute, vibrato.                                                                                                                                                                                                                                                                                                                            |
| `Ctrl Alt 1`, `Ctrl Alt 2`, `Ctrl Alt 0`    | Write the selected notes in voice 1 (stems up), voice 2 (stems down) or the automatic voice. The 聲部 menu does the same and shows the voice of the selection.                                                                                                                                                                                                                            |
| `Ctrl K`                                    | Chord symbol on the selected note (empty text removes it).                                                                                                                                                                                                                                                                                                                                |
| `Ctrl L`                                    | Lyrics: type a syllable, `Space` for the next note, `-` to continue the word, `Enter` for the next verse, `Esc` to stop.                                                                                                                                                                                                                                                                  |
| `Delete`                                    | Remove the selected notes.                                                                                                                                                                                                                                                                                                                                                                |
| `Ctrl Z`, `Ctrl Shift Z`                    | Undo and redo your own edits. The agent's edits have their own undo button.                                                                                                                                                                                                                                                                                                               |
| `Space`                                     | Play and pause.                                                                                                                                                                                                                                                                                                                                                                           |

## What an agent can do

Every edit an agent makes is a named operation on the Project, so it appears in the history under the agent's name and is one undo step. The operations are registered in [app/model.ts](./src/app/model.ts) and defined in [`@audiorective/daw/score`](../../packages/daw/src/score/):

| Operation                  | What it does                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| `score.read`               | Read the score as text: one line per measure per part, with note IDs and marks. A query.          |
| `score.exportMusicXml`     | Read the whole score as a MusicXML text. A query.                                                 |
| `score.writeRange`         | Replace the notes of a part in a range of beats, keeping the marks of notes that stay.            |
| `score.writeDrumPattern`   | Write a drum part from a one-line pattern such as `hh: xxxxxxxx \| sd: ..x...x. \| bd: x...x...`. |
| `score.setMark`            | Set or clear a mark on notes, or a range mark such as a slur or hairpin between two notes.        |
| `score.setTimeSignature`   | Change the time signature for the whole piece or from a measure.                                  |
| `score.setKey`             | Set the key signature.                                                                            |
| `score.setTempo`           | Set the starting tempo.                                                                           |
| `score.setRepeat`          | Set or clear the repeat marks of one measure; the answer lists problems in the structure.         |
| `score.proposeKeyAndMeter` | Turn a key and beats analysis into a proposed key, meter and tempo. A query: it changes nothing.  |

The built-in agent calls them with `project.operations.call`. An outside agent reaches the same list through the DAW's MCP tools (`run_operation`); see [MCP tools for the DAW](../../docs/mcp-daw.md) and [Extensions](../../docs/daw-editing.md#extensions). The page keeps its Project in `window.__score` for inspection.

## How it works

**Project with score data → pure rules → drawn staff and playback**

The notes are an ordinary MIDI clip per part. What a score needs beyond notes (instruments, spelling, marks, lyrics, frets, key, repeats) lives in Project extensions, and each part's sound is derived from its marks. The rules that decide what a score looks like and what the marks mean are pure functions in [`@audiorective/score`](../../packages/score/src/); [`@audiorective/daw/score`](../../packages/daw/src/score/) applies them to the Project inside one edit; the files in [src/](./src/) are the screen. [DEVELOPMENT.md](./DEVELOPMENT.md) explains the boundary.

A score with repeats sounds in a different order than it is written, and the transport has no jumps. Staffroom keeps a second, playback-only Project with the repeats unrolled and plays that one, mapping the playhead back to the written measure. Nothing is ever written back to the written Project.

## Patterns to Explore

### Give an agent a safe way to edit a measure

`score.writeRange` compares the notes you ask for with the notes that are there, and keeps a note (and its marks) when its start and pitch match or only its length changes. An agent can rewrite a bar without deleting the guitar bend you placed.

[Extensions and operations](../../docs/daw-editing.md#extensions) · [`writeRange()`](../../packages/daw/src/score/range.ts)

### Let two writers share one score

The person's edits and the agent's carry different authors. Undo for one writer leaves the other's later edits alone, and says so when the two touched the same note.

[Several writers on one song](../../docs/daw-editing.md#several-writers-on-one-song) · [`undoAgentBatch()`](./src/ui/history.ts)

### Play a score that jumps

Unroll the written score into a second Project for playback, keep note IDs stable across passes, and map the playhead back to the written measure.

[`createPlayback()`](../../packages/daw/src/score/playback.ts) · [`unrollPlan()`](../../packages/score/src/unroll.ts)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/staffroom dev
```

[Open locally](http://127.0.0.1:5431/) · [Development and testing](./DEVELOPMENT.md)
